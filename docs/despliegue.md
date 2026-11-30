# Despliegue

Cómo levantar el ambiente desde cero, y cómo destruirlo.

> **Nada de esto se ha ejecutado todavía contra GCP.** No hay proyecto, así que
> los módulos están validados sintácticamente pero su compatibilidad real con
> la API de Google está sin comprobar. Espera fricción la primera vez.

## Antes de empezar

| Requisito | Por qué |
| --- | --- |
| Proyecto de GCP con facturación activa | Cloud SQL y Cloud NAT no tienen capa gratuita |
| Permisos de administrador en el proyecto | Hay que habilitar APIs y crear cuentas de servicio |
| `terraform` ≥ 1.9 | Versión fijada en los módulos |
| `conftest` 0.71.1 | Para correr la compuerta en local |
| `gcloud` autenticado | `gcloud auth application-default login` |
| Rol `roles/billing.costsManager` en la cuenta de facturación | El módulo `costos` crea el presupuesto en la cuenta, no en el proyecto. Opcional: sin `cuenta_facturacion` el presupuesto no se crea |

## Paso 1: el bucket del estado

Es el huevo y la gallina del estado remoto: Terraform necesita un bucket que
Terraform todavía no puede crear. **Lo crea el script de arranque**, junto con
las identidades del pipeline:

```bash
PROJECT_ID=TU-PROYECTO scripts/bootstrap/gcp_pipeline.sh
```

Crea `gs://TU-PROYECTO-tfstate` con versionado, acceso uniforme y sin acceso
público. Se corre una vez; el detalle está en
[compuerta.md](compuerta.md#workload-identity-federation).

## Paso 2: configurar el ambiente

```bash
cd infra/environments/dev
cp terraform.tfvars.example terraform.tfvars
cp backend.tfbackend.example backend.tfbackend
```

Rellena ambos con los valores reales. **Ninguno de los dos se versiona**: están
en `.gitignore` y deben seguir ahí.

## Paso 3: desplegar

```bash
terraform init -backend-config=backend.tfbackend
terraform plan -out=plan.bin

# La misma compuerta que corre en el pipeline, antes de aplicar nada.
terraform show -json plan.bin > plan.json
../../pipelines/scripts/policy_check.sh plan.json

terraform apply plan.bin
```

Si `policy_check.sh` devuelve algo distinto de `conforme`, **no apliques**:
corrige lo que señale el veredicto.

La primera ejecución tarda varios minutos. Cloud SQL es lo más lento, entre 5 y
10 minutos.

## Paso 4: desplegar las aplicaciones

Terraform crea los servicios de Cloud Run con una imagen de ejemplo de Google.
La API y el frontend reales los sube el workflow **Desplegar aplicaciones**
(`.github/workflows/desplegar.yml`):

1. Actions → **Desplegar aplicaciones** → **Run workflow** sobre `main`.
2. El workflow construye las dos imágenes y se pausa en el environment `dev`.
   Al aprobar, las sube a Artifact Registry con la etiqueta `<commit>-<corrida>`
   y despliega primero la API y después el frontend. La corrida va en la
   etiqueta porque el frontend compila variables de GitHub (`IDP_API_KEY`, URL
   de la API): si cambian, basta con volver a correr el workflow, sin commit.
3. Al final comprueba que la API responde en `/salud`, que el frontend sirve
   la aplicación y que la API acepta al frontend como origen (CORS). Las URLs
   quedan en el resumen del run.

Antes hay que haber corrido **Aplicar cambios** al menos una vez: sin los
servicios, el workflow se detiene y lo dice.

El despliegue cambia **solo la imagen**. Las variables de entorno, la cuenta
de servicio y el escalado siguen en Terraform; si hace falta cambiarlos, se
cambian en `infra/environments/dev/main.tf`. Volver a una versión anterior es
correr el workflow sobre ese commit, o desde la consola: Cloud Run → el
servicio → Revisiones → mandar el tráfico a la revisión anterior.

**Aplicar cambios** y **Desplegar aplicaciones** comparten un grupo de
concurrencia y nunca corren a la vez. Si corrieran juntos, un plan hecho antes
de un despliegue regresaría la imagen vieja al aplicarse. Terraform no vigila
la imagen (`ignore_changes`), pero al cambiar cualquier otra cosa del servicio
reenvía la que tenía al planear.

## Paso 5: activar el login real

Mientras `login_real` sea `false`, la API desplegada acepta a los usuarios de
demostración con la contraseña pública `demo`. **Cualquiera en internet puede
entrar**, así que este paso no es opcional fuera de una demo.

El orden importa: si la API pasa a Identity Platform antes de que existan los
usuarios y la llave del navegador, nadie puede entrar.

En dev ya está hecho y `login_real` vale `true` por defecto. Al recrear el
ambiente desde cero, pon `login_real = false` en `terraform.tfvars` durante los
pasos 1 a 3 y quítalo en el 4, en vez de abrir otro pull request.

1. **Aplicar cambios** (con `login_real` todavía en `false`). Habilita Identity
   Platform y la API sigue con la demo.
2. Crear los usuarios y la llave del navegador. Lo corre alguien con permisos
   de administrador sobre el proyecto; pide una contraseña por usuario nuevo y
   nunca la escribe en disco:

   ```bash
   cd infra/environments/dev
   PROJECT_ID=TU-PROYECTO WEB_URL="$(terraform output -raw urls_web)" \
     ../../../scripts/identidad/crear_usuarios.sh
   ```

   Crea `compliance@`, `aprobador@`, `desarrollador@` y `auditor@banorte.mx`,
   cada uno con su rol, y la llave `web-login`.
3. Copiar el valor de la llave en la variable de GitHub **`IDP_API_KEY`**
   (Settings → Secrets and variables → Actions → Variables). El script dice
   cómo verlo. Es una variable y no un secreto: termina en el JavaScript
   público, restringida a Identity Platform y a la URL del frontend.
4. Un pull request que cambie `login_real` a `true` en
   `infra/environments/dev/variables.tf`, y **Aplicar cambios**. Desde ese
   momento la API solo acepta tokens de Identity Platform y `/sesion` responde
   404.
5. **Desplegar aplicaciones**, para que el frontend se compile con la llave.
   Entre el paso 4 y este, el frontend desplegado todavía muestra la pantalla
   de demostración y no puede entrar: conviene correrlos seguidos.

Para comprobarlo: entrar con `aprobador@banorte.mx` y ver que `demo` ya no
funciona. Un usuario sin rol puede autenticarse en Identity Platform, pero la
API no le da ningún permiso.

## Paso 6: base de datos de la API

Sin `DATABASE_URL` la API guarda en memoria. En `dev` ya está conectada a
Cloud SQL (`sql-mdc-dev-01`, solo IP privada) desde DEV-43; este paso es el que
hay que repetir al recrear el ambiente.

Cómo llega la API a la base:

- **Red.** Cloud SQL no tiene IP pública (CO-DB-01). La API entra a la VPC con
  *Direct VPC egress* (`salida_vpc` en `modules/cloud_run`); solo el tráfico a
  rangos privados pasa por la VPC.
- **Credencial.** La cadena de conexión completa vive en el secreto
  `conexion-base-api`, cifrado con la llave `secretos` y legible solo por
  `app-api`. Cloud Run la pasa como `DATABASE_URL` al arrancar. No está en el
  código, ni en el estado de Terraform, ni en la definición del servicio.
- **Cifrado.** La instancia rechaza conexiones sin TLS (`ENCRYPTED_ONLY`) y la
  cadena lleva `sslmode=require`.

El orden importa: Cloud Run no arranca una revisión que lee un secreto sin
versiones. En dev ya está hecho y `base_api` vale `true`. Al recrear el
ambiente desde cero, pon `base_api = false` en `terraform.tfvars` y sigue estos
pasos:

1. **Aplicar cambios** con `base_api = false`. Crea el secreto vacío y la
   salida a la VPC; la API sigue en memoria.
2. Crear la base, el usuario y la conexión. Lo corre alguien con
   `roles/cloudsql.admin`, `roles/secretmanager.viewer` y
   `roles/secretmanager.secretVersionAdder`, desde Cloud Shell. Genera la
   contraseña, la pone en Cloud SQL y en el secreto, y no la imprime:

   ```bash
   scripts/base/preparar_base_api.sh
   ```

3. Quitar `base_api = false` de `terraform.tfvars` y **Aplicar cambios**. La
   revisión nueva de la API arranca con `DATABASE_URL`.

`base_api = true` exige `login_real = true`: la API se niega a arrancar con
base de datos real y usuarios de demostración (`apps/api/src/config.ts`).

En dev, `base_api` ya vale `true`. Después del **Aplicar cambios**, correr
**Desplegar aplicaciones**: la API nueva crea sus tablas al arrancar
(migraciones) y desde ahí guarda en Cloud SQL. Si la base no respondiera o una
migración fallara, la revisión nueva no arranca y Cloud Run sigue con la
anterior. Para comprobarlo: `GET /salud` responde `persistencia: true`, y lo
que se registre sigue ahí después de un despliegue.

La base arranca vacía, sin datos de ejemplo. Para registrar los hallazgos de
un veredicto real de la compuerta (el artefacto `veredicto-<PR>` de un PR
bloqueado):

```bash
python3 scripts/hallazgos/cargar_veredicto.py veredicto.json --api URL_API --pr 47 --seco
API_TOKEN=... python3 scripts/hallazgos/cargar_veredicto.py veredicto.json --api URL_API --pr 47
```

`API_TOKEN` es el token de la sesión de alguien con rol Compliance Lead: en el
frontend, con la sesión iniciada, herramientas del navegador → Red → cualquier
petición a la API → cabecera `Authorization`, sin `Bearer `. Vence en una hora
y no se guarda en ningún archivo. Correrlo dos veces no duplica hallazgos.

### Historial del pipeline

La API guarda cada corrida del pipeline (plan con su veredicto, apply con
quién lo aprobó, despliegue y drift) en la tabla `ejecuciones`, con
`POST /api/v1/ejecuciones`. Es lo que un auditor consulta sin ir a GitHub.

El pipeline se identifica con un ID token de Google de `ci-plan` o `ci-apply`
(`AUTH_SERVICIOS` en Terraform). En un proyecto donde el bootstrap ya corrió,
falta un permiso por cuenta. Lo da alguien con administración de IAM, una vez:

```bash
NUMERO=$(gcloud projects describe TU-PROYECTO --format='value(projectNumber)')
BASE="principalSet://iam.googleapis.com/projects/${NUMERO}/locations/global/workloadIdentityPools/github"
gcloud iam service-accounts add-iam-policy-binding ci-plan@TU-PROYECTO.iam.gserviceaccount.com \
  --role=roles/iam.serviceAccountOpenIdTokenCreator --member="${BASE}/attribute.repository/DUENIO/REPO"
gcloud iam service-accounts add-iam-policy-binding ci-apply@TU-PROYECTO.iam.gserviceaccount.com \
  --role=roles/iam.serviceAccountOpenIdTokenCreator --member="${BASE}/attribute.environment/dev"
```

Son los mismos miembros que ya pueden usar cada cuenta. El permiso solo deja
pedir un token que identifica a la cuenta; no da acceso nuevo en GCP.

**Pendiente:** el paso de los workflows que manda cada corrida. Toca
`plan.yml`, `drift.yml`, `apply.yml` y `desplegar.yml`, y se agrega después de
los avisos a Slack para no editar los mismos archivos a la vez.

**Cambiar la contraseña:** `scripts/base/preparar_base_api.sh --rotar` y luego
**Desplegar aplicaciones**, para que la API tome la versión nueva. Entre los
dos pasos, las conexiones nuevas de la revisión vieja fallan.

Mientras la API use el usuario que crea `gcloud sql users create`, ese usuario
pertenece a `cloudsqlsuperuser`. Para producción conviene un usuario dueño solo
de su base, sin ese rol.

## Paso 7: cambios a mano y drift cada hora

`modules/eventos` manda a la API cada cambio que una persona hace en GCP
(audit log → Pub/Sub) y crea el Cloud Scheduler que pide el drift cada hora.
La API registra el cambio como hallazgo; con los dos secretos de abajo,
además avisa en Slack y lanza `drift.yml`.

1. **Aplicar cambios** con `avisos_slack` y `lanzar_drift` en `false` (así
   vienen). Crea el tópico, el sink, la suscripción, la llave `eventos`, la
   cuenta `app-eventos` y los secretos vacíos. Desde aquí los cambios a mano
   ya llegan a la API como hallazgos.

   Si falla con *«pubsub.topics.getIamPolicy»* (403), a `ci-apply` le falta
   `roles/pubsub.admin`: el bootstrap ya lo da, pero en un proyecto creado
   antes hay que darlo una vez y volver a aplicar:

   ```bash
   gcloud projects add-iam-policy-binding TU-PROYECTO \
     --member="serviceAccount:ci-apply@TU-PROYECTO.iam.gserviceaccount.com" \
     --role="roles/pubsub.admin" --condition=None
   ```

   Si falla con *«service-NUMERO@gcp-sa-pubsub… does not exist»*, falta el
   agente de Pub/Sub. Lo crea el bootstrap; en un proyecto ya existente, una
   vez:

   ```bash
   gcloud beta services identity create --service=pubsub.googleapis.com --project=TU-PROYECTO
   ```

2. **Cargar los secretos** (alguien con permiso de agregar versiones). Nunca
   se pegan en el chat ni en el código; se pasan por la entrada estándar:

   ```bash
   # Webhook de #cmp-drift (Slack → Apps → Incoming Webhooks).
   read -rs W && printf '%s' "$W" | gcloud secrets versions add slack-webhook-drift --data-file=- --project=TU-PROYECTO; unset W

   # Token de GitHub de grano fino: solo este repositorio y solo
   # «Actions: Read and write». GitHub → Settings → Developer settings →
   # Fine-grained tokens. Que venza: 90 días.
   read -rs T && printf '%s' "$T" | gcloud secrets versions add token-github-drift --data-file=- --project=TU-PROYECTO; unset T
   ```

3. Un pull request que ponga `avisos_slack` y `lanzar_drift` en `true` (en
   `infra/environments/dev/variables.tf`), y **Aplicar cambios**. La API recibe
   los dos secretos y se crea el Scheduler.

Para probarlo: cambiar a mano la etiqueta `ambiente` de `vm-mdc-dev-01`. En
uno o dos minutos aparece el hallazgo «Cambio fuera de Terraform: setLabels»
con el nombre de quien lo hizo, llega el aviso a `#cmp-drift` y arranca una
corrida de Drift, que sale ⛔. Al regresar la etiqueta, la siguiente corrida
sale ✅.

Cuando venza el token de GitHub, se carga uno nuevo con el mismo comando y se
corre **Desplegar aplicaciones**. Mientras tanto, la API registra los cambios
pero no lanza el drift, y el Scheduler marca sus llamadas como fallidas.

## Lo que cuesta

No pongo cifras porque los precios cambian y prefiero no inventarlas. Usa la
[calculadora de Google](https://cloud.google.com/products/calculator) con estos
datos, que son los que mueven la factura:

| Recurso | Impacto |
| --- | --- |
| Cloud SQL `db-g1-small` | El gasto continuo principal. Sin capa gratuita |
| Cloud NAT | Cobra por hora activa y por datos procesados |
| 2 × `e2-micro` | En `us-central1` una entra en la capa gratuita; la segunda no |
| KMS | Por llave activa y por operación. Marginal |
| Bucket de evidencia | Por almacenamiento. Marginal al principio |
| Cloud Run (API y frontend) | Por petición: sin tráfico quedan en cero instancias y no cobran CPU ni memoria |
| Artifact Registry | Por almacenamiento de imágenes. Se conservan las de los últimos 30 días y siempre las 5 más recientes por aplicación |

**Apaga lo que no uses.** El ambiente de dev no necesita estar encendido entre
sesiones de trabajo. Las reglas del equipo para cuidar el crédito están en
[costos.md](costos.md).

### Presupuesto y avisos

El módulo [`costos`](../infra/modules/costos/README.md) crea un presupuesto
mensual del proyecto (50 USD por defecto en dev, variable
`presupuesto_mensual`) que manda correo a `correos_alertas_costo`:

| Aviso | Cuándo llega | Qué hacer |
| --- | --- | --- |
| 50 % del gasto real | A mitad del presupuesto | Revisar que no haya quedado nada encendido |
| 80 % del gasto real | Cerca del límite | Destruir dev en cuanto termine la sesión |
| 100 % del gasto real | Presupuesto agotado | Destruir dev ya y avisar al equipo |
| Pronóstico ≥ 100 % | GCP prevé que el mes cerrará por encima | Igual que el 80 % |

**El presupuesto no apaga nada.** GCP solo avisa; el gasto sigue corriendo hasta
que alguien destruye los recursos. La regla del equipo es la de abajo: cada
sesión termina con `terraform destroy`.

## Destruir el ambiente

`terraform destroy` **solo, falla**: el llavero, las llaves de KMS y el bucket de
evidencia tienen `prevent_destroy`, y Terraform aborta el plan completo en vez
de saltárselos (comprobado el 29 nov con `terraform plan -destroy`). Primero se
sacan del estado, para que sigan existiendo sin que Terraform intente
borrarlos, y luego se destruye lo demás:

```bash
cd infra/environments/dev
# 1. Ver qué se va a destruir, sin tocar nada.
terraform state rm -dry-run \
  module.kms.google_kms_key_ring.este \
  module.kms.google_kms_crypto_key.estas \
  module.logging.google_storage_bucket.evidencia
# 2. Sacarlos del estado y destruir el resto.
terraform state rm \
  module.kms.google_kms_key_ring.este \
  module.kms.google_kms_crypto_key.estas \
  module.logging.google_storage_bucket.evidencia
terraform plan -destroy    # debe terminar sin «Instance cannot be destroyed»
terraform destroy
```

Si el destroy se detiene en `google_service_networking_connection` («producer
services still using»), es que Cloud SQL tarda unos minutos en liberar la red
privada: espera y corre `terraform destroy` otra vez.

Para **recrear** el ambiente, los tres recursos ya existen en GCP y el `apply`
fallaría con 409. Se vuelven a meter al estado antes del apply (sustituye
`TU-PROYECTO`, región y nombres por los de tu ambiente):

```bash
terraform import module.kms.google_kms_key_ring.este \
  projects/TU-PROYECTO/locations/us-central1/keyRings/mdc-dev
for llave in discos secretos sql; do
  terraform import "module.kms.google_kms_crypto_key.estas[\"${llave}\"]" \
    "projects/TU-PROYECTO/locations/us-central1/keyRings/mdc-dev/cryptoKeys/${llave}"
done
terraform import module.logging.google_storage_bucket.evidencia TU-BUCKET-EVIDENCIA
terraform apply
```

Tres cosas **no** se borran, y es a propósito:

| Recurso | Por qué sobrevive |
| --- | --- |
| Llavero de KMS | GCP no permite borrarlo. `prevent_destroy` evita el engaño de sacarlo del estado mientras sigue existiendo |
| Bucket de evidencia | `prevent_destroy`. La evidencia debe sobrevivir al ambiente que la produjo |
| APIs habilitadas | `disable_on_destroy = false`: apagarlas afectaría a otros recursos del proyecto |

La instancia de Cloud SQL **sí** se borra en `dev`, porque
`proteger_contra_borrado = false`. Es lo que necesita la prueba de destruir y
recrear. En producción una precondición impide desactivarlo.

Para quitar de verdad el llavero o el bucket hay que editar el módulo y quitar
el `prevent_destroy`. Es intencional: así nadie los borra por accidente.

## Configurar el pipeline

Lo que falta en GitHub —protección de rama, Workload Identity Federation y los
environments con revisores— está en [compuerta.md](compuerta.md).
