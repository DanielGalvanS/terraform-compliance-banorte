# La compuerta de cumplimiento

Cómo se bloquea un cambio de infraestructura que viola un control, y por qué
está diseñada así.

## Quién decide

El bloqueo lo decide **`conftest` evaluando las políticas Rego**, de forma
determinista, dentro del runner. El agente de IA clasifica, explica y propone
remediaciones, pero no puede anular un veredicto.

Esto no es purismo: es lo que hace reproducible la decisión. La misma entrada
produce siempre la misma salida, y esa salida se puede auditar sin preguntarle
a un modelo por qué opinó lo que opinó.

## Por qué corre dentro del runner

La evaluación no llama a ningún servicio externo. Si lo hiciera, un servicio
caído tendría dos salidas posibles, y ambas son malas: dejar pasar los cambios,
o bloquear todo hasta que alguien lo levante.

Corriendo en el runner, la única dependencia es el binario de `conftest`, que se
descarga con versión fija y verificación de integridad. Además mantiene la
validación por debajo de los 5 minutos que exige el reto.

## Los workflows

| Workflow | Cuándo | Qué hace | Necesita GCP |
| --- | --- | --- | --- |
| `validate.yml` | Todo PR | `terraform fmt`, `validate`, `terraform test` y análisis estático con Checkov | No |
| `policies.yml` | Todo PR | Prueba el catálogo, lo ejerce contra los planes de ejemplo y comprueba que las pantallas concuerdan con él | No |
| `aplicaciones.yml` | Todo PR | Tipos, pruebas y build del frontend y la API | No |
| `secretos.yml` | Todo PR | Escaneo de secretos con gitleaks | No |
| `plan.yml` | Todo PR; planea solo si toca `infra/` o el propio workflow | `terraform plan` real, veredicto con las políticas del PR y las de `main`, comentario en el PR y aviso a Slack | Sí |
| `apply.yml` | A mano, por ambiente | Plan, aprobación humana y despliegue | Sí |
| `drift.yml` | Cada hora y a mano | Compara la nube con `main`, falla si no coinciden (drift) y avisa a Slack | Sí |

`plan.yml` corre en todo PR para poder ser check obligatorio. Su primer job,
**Detectar cambios de infraestructura**, compara el PR contra la base
(`git diff --name-only origin/<base>...HEAD`). Si no hay cambios en `infra/`
(incluye `infra/policies/` e `infra/pipelines/`), en
`.github/workflows/plan.yml` ni en `.github/actions/instalar-conftest/`, el
job **Plan y veredicto del ambiente dev** se salta y el resumen dice «No
aplica: el PR no cambia infraestructura ni políticas». GitHub cuenta un job
saltado como aprobado. Solo un «no aplica» explícito salta el plan: si la
detección falla, el plan corre.

También se salta mientras no exista la variable
`GCP_WORKLOAD_IDENTITY_PROVIDER`.

## Análisis estático con Checkov

El job **Análisis estático (Checkov)** de `validate.yml` lee el HCL de
`infra/` con [Checkov](https://www.checkov.io/), sin credenciales y sin plan.
La versión está fija (`CHECKOV_VERSION` en el workflow): una regla nueva de
Checkov no debe poner un PR en rojo sin que nadie haya cambiado nada.

### Qué agrega a la compuerta Rego

No la sustituye ni la relaja: el bloqueo sigue siendo de `conftest`.

| | Compuerta Rego | Checkov |
| --- | --- | --- |
| Qué lee | El `terraform plan` en JSON, con los valores reales | El código HCL, antes de planear |
| Qué reglas | El catálogo propio (`CO-XX-NN`), atado a los marcos en alcance | Cientos de reglas genéricas de buenas prácticas de GCP |
| Necesita GCP | Sí para el plan real; no para los planes de ejemplo | No |
| Cuándo avisa | Cuando el cambio ya se planeó | En cuanto se abre el PR |

Checkov cubre lo que el catálogo no menciona —por ejemplo, la rotación de
llaves o las banderas de registro de PostgreSQL— y lo hace sin esperar al
plan. A cambio no ve los valores calculados: por eso tiene falsos positivos
que la compuerta no tiene.

### Dónde ver los resultados

- En el log del job, en formato de consola.
- En el artefacto `checkov-<número de PR>` de la ejecución, con
  `checkov.json` y `checkov.sarif` (este último se puede abrir en cualquier
  visor SARIF, por ejemplo la extensión *SARIF Viewer* de VS Code).

En local, desde la raíz del repositorio:

```bash
pip install checkov==3.4.3
checkov --directory infra --config-file .checkov.yaml --compact
```

### Las reglas omitidas

Están en `.checkov.yaml`, cada una con su motivo. Al agregarlo, Checkov
reportaba 16 hallazgos en 72 + 16 comprobaciones; con las omisiones quedan
72 aprobadas y 0 fallidas. No se cambió ningún recurso desplegado.

| Regla | Qué pide | Por qué se omite |
| --- | --- | --- |
| `CKV_GCP_43` | Rotar llaves KMS cada 90 días o menos | Falso positivo: la rotación se calcula con `each.value.rotacion_dias` y Checkov no la evalúa. dev declara 90 días |
| `CKV2_GCP_18` | La VPC define un firewall | Falso positivo: las reglas viven en el módulo `firewall`, que recibe la red como variable |
| `CKV2_GCP_4` | Bucket Lock en el bucket de evidencia | Irreversible; apagado en dev y encendido en producción (decisión 6 en `decisiones.md`) |
| `CKV_GCP_62` | Logs de acceso del bucket | Los accesos ya quedan en los registros de auditoría de acceso a datos |
| `CKV_GCP_84` | Artifact Registry con llave del cliente | Guarda imágenes de un repositorio público, no datos del cliente; CMEK obliga a recrearlo |
| `CKV_GCP_6` | SSL con certificado de cliente | Ya se rechaza el tráfico sin cifrar (`ENCRYPTED_ONLY`) y la base solo tiene IP privada; los certificados de cliente se deciden con la conexión de la API |
| `CKV_GCP_79` | Última versión mayor de PostgreSQL | Subir de versión mayor es una migración aparte |
| `CKV_GCP_51`, `54`, `108`, `109`, `110`, `111`, `CKV2_GCP_13` | Banderas de registro de PostgreSQL y pgAudit | Cambian la instancia desplegada (pgAudit con reinicio) y algunas registran datos de las consultas. Pendientes de un cambio propio |

Si un motivo deja de ser cierto, la regla se quita de la lista en el mismo PR
que lo corrige. Una omisión nueva necesita su comentario en `.checkov.yaml` y
su fila aquí.

La API y el frontend de Cloud Run dan `run.invoker` a `allUsers` por diseño
(decisión 20); Checkov 3.4.3 no lo marca, así que no hay omisión para eso.

## Falla segura

`policy_check.sh` escribe `veredicto.json` con uno de tres resultados:

- `conforme` — ninguna violación. Código de salida 0.
- `bloqueado` — al menos una violación. Código 1.
- `error` — el evaluador no pudo emitir un juicio. Código 1 o 2.

**El tercero es el importante.** Si `conftest` no está instalado, el plan no se
puede leer o el proceso muere a mitad, el resultado es `error` y el despliegue
se bloquea igual que con una violación. Un evaluador que no puede opinar nunca
autoriza. Es el caso de prueba CP-15, y `policies.yml` lo ejercita en cada
ejecución.

### La entrada tiene que ser un plan

Las políticas buscan recursos en `resource_changes`. Con `{}`, o con
cualquier JSON que no sea un plan, no encontraban nada que objetar y el
veredicto salía `conforme`. Ahora, antes de llamar a `conftest`, el script
exige:

- JSON válido y que sea un objeto;
- `format_version` y `terraform_version`, que `terraform show -json` siempre
  escribe;
- si viene `resource_changes`, que sea una lista;
- que el plan no esté marcado `errored: true`.

Si algo falta, el resultado es `error` (código 2). Un plan sin cambios es
válido: Terraform omite `resource_changes` cuando no hay nada que cambiar, y
en ese caso se toma como lista vacía. `policies.yml` prueba siete entradas
inválidas (todas deben dar `error`) y el plan sin cambios (debe dar
`conforme`).

### Un PR no puede relajar las políticas que lo juzgan

En un `pull_request`, las políticas y `policy_check.sh` salen de la rama del
PR. Sin más, un PR podría borrar un control y pasar la compuerta con el
mismo cambio.

Por eso `plan.yml` evalúa el mismo `plan.json` **dos veces**: con las
políticas y el script del PR, y con los de la rama base, que se sacan con
`git worktree` en un directorio temporal fuera del workspace. El job falla si
**cualquiera** de los dos veredictos no es `conforme`; si no se pueden obtener
las políticas base, también falla.

- **Relajar no sirve:** la copia de `main` sigue aplicando el control
  borrado o aflojado.
- **Endurecer sí funciona:** las políticas del PR, más estrictas, también
  corren.
- **Relajar a propósito** se hace en un PR que no cambia infraestructura:
  el plan de `dev` es el de `main`, así que pasa con las políticas viejas;
  entra con la aprobación de los dueños de `infra/policies/` y rige a partir
  del siguiente PR.

El comentario del PR muestra un solo veredicto si los dos coinciden y los dos
si difieren. El artefacto guarda `veredicto.json` (políticas del PR) y
`veredicto_base.json` (políticas de la base).

Lo que esto no cubre: el workflow `plan.yml` también sale de la rama del PR,
así que un PR podría editarlo para no evaluar con la base. Eso lo cierra la
revisión obligatoria de los dueños de `/.github/` (`CODEOWNERS`), no el
workflow.

## Qué se publica como artefacto

El repositorio es público: cualquiera puede descargar los artefactos de una
ejecución. `plan.json`, `plan.bin` y `drift.json` traen el estado previo en
claro (la llave de API de Identity Platform, el certificado de la CA de Cloud
SQL, IPs privadas), así que **no se publican**.

| Workflow | Artefacto | Contenido | Retención |
| --- | --- | --- | --- |
| `plan.yml` | `veredicto-<PR>` | `veredicto.json`, `veredicto_base.json`, `cambios.json` | 90 días |
| `apply.yml` | `veredicto-<ambiente>-<ejecución>` | `veredicto.json`, `huella.txt`, `cambios.json` | 90 días |
| `apply.yml` | `plan-<ambiente>-<ejecución>` | Solo `plan.bin`, para el trabajo que aplica | 1 día, y se borra al terminar |
| `apply.yml` | `evidencia-<ambiente>-<ejecución>` | `evidencia.json` | 90 días |
| `drift.yml` | `drift-<ambiente>-<ejecución>` | `drift-reporte.json` | 90 días |

`cambios.json` es el resumen sin valores: dirección, tipo y acciones de cada
recurso (`jq '[.resource_changes[]? | {address, type, actions: .change.actions}]'`).

`plan.bin` sí tiene que viajar del trabajo que planea al que aplica, porque se
aplica ese archivo y no uno nuevo. Por eso va en su propio artefacto, con un
día de retención, y el trabajo **Borrar el plan** lo elimina por la API al
final de la ejecución, haya salido bien, mal o se haya rechazado. Consecuencia:
el despliegue se tiene que aprobar en menos de 24 horas; si no, se vuelve a
lanzar. La huella SHA-256 se sigue comprobando igual.

Los artefactos que ya se publicaron antes de este cambio siguen ahí hasta que
caduquen; se borran a mano en **Actions → la ejecución → Artifacts**.

## Lo que falta configurar en GitHub

### Protección de la rama `main`

Sin esto los workflows informan pero no bloquean nada. En
**Settings → Branches → Add branch protection rule** (o **Rules → Rulesets**)
sobre `main`:

- Require a pull request before merging, con **1 aprobación**.
  - Dismiss stale pull request approvals when new commits are pushed.
  - *Require review from Code Owners* **encendido**. Así un cambio a
    `infra/policies/`, `infra/pipelines/` o `.github/` necesita la aprobación
    de sus dueños (`@DanielGalvanS` o `@Fer2545`), y un PR no puede debilitar
    la compuerta que lo juzga sin que uno de ellos lo vea.
- Require status checks to pass before merging.
  - Require branches to be up to date before merging.
- Require conversation resolution before merging.
- Do not allow bypassing the above settings: el dueño del repo también pasa
  por PR.
- Force pushes y borrado de la rama, apagados.

**Checks obligatorios.** Son los `name:` de los jobs y se escriben
exactamente así:

| Check | Workflow |
| --- | --- |
| `Formato` | `validate.yml` |
| `Sintaxis` | `validate.yml` |
| `Análisis estático (Checkov)` | `validate.yml` |
| `Plan y veredicto del ambiente dev` | `plan.yml` |
| `Pruebas del catálogo` | `policies.yml` |
| `Compuerta sobre los planes de ejemplo` | `policies.yml` |
| `El frontend concuerda con el catálogo` | `policies.yml` |
| `Tipos, pruebas y build` | `aplicaciones.yml` |
| `Escaneo del repositorio` | `secretos.yml` |

`Plan y veredicto del ambiente dev` es el único que evalúa el plan real de
`dev`. Sin él obligatorio, un PR con el plan bloqueado se podía fusionar en
cuanto tuviera la aprobación (pasó con el PR #35). En PR que no tocan
infraestructura se salta y cuenta como aprobado (ver «Los workflows»).

#### Por qué los checks corren en todo PR

Un check obligatorio cuyo workflow no corre se queda en *Expected — Waiting
for status to be reported* para siempre, y el PR no se puede fusionar. Si
`validate.yml` solo corriera en PR que tocan `infra/`, un PR que solo cambie
`apps/` quedaría bloqueado.

Por eso los workflows obligatorios no tienen filtro de rutas en
`pull_request`. Los filtros de `push` a `main` se conservan. El costo es que
cada PR los corre todos, unos 2–4 minutos en paralelo. `plan.yml` no filtra
rutas en el disparador: decide dentro del workflow si hace falta planear.

Si se agrega un check obligatorio nuevo, su workflow tampoco debe filtrar
rutas en `pull_request`.

#### Quién cambia la regla

Los cambios a la regla los hace **solo el dueño del repo** (`DanielGalvanS`).
Cualquier cambio —agregar o quitar un check, cambiar el número de
aprobaciones— se acuerda con el equipo y se documenta aquí.

### Workload Identity Federation

`plan.yml` y `apply.yml` se autentican en GCP sin llaves: el runner cambia su
token OIDC de GitHub por credenciales temporales. Todo lo que eso necesita en
GCP lo crea un script de arranque. Mientras no se corra, `plan.yml` se salta
solo.

#### 1. Correr el script de arranque

Lo corre **una vez** quien tenga rol **Owner** en el proyecto, el día que el
proyecto exista, con `gcloud` autenticado como esa persona:

```bash
# Primero, ver qué haría sin tocar nada:
PROJECT_ID=mi-proyecto scripts/bootstrap/gcp_pipeline.sh --simular

# Después, de verdad:
PROJECT_ID=mi-proyecto scripts/bootstrap/gcp_pipeline.sh
```

`REGION` (por defecto `us-central1`) y `REPO` (por defecto este repositorio)
son opcionales. El script es idempotente: si algo ya existe lo dice y sigue,
así que se puede volver a correr para agregar un permiso.

Qué crea:

| Recurso | Para qué |
| --- | --- |
| APIs `iam`, `iamcredentials`, `sts`, `cloudresourcemanager`, `storage`, `serviceusage` | Las que necesita el arranque |
| Bucket `gs://<proyecto>-tfstate` | Estado de Terraform. Versionado, acceso uniforme y sin acceso público |
| Cuenta `ci-plan` | Solo lectura: `roles/viewer`, `roles/iam.securityReviewer` y escritura **solo** en el bucket del estado, para el lock |
| Cuenta `ci-apply` | Escritura. La lista de roles está en el script y se ajusta en el primer apply real. Nunca `roles/owner` |
| Pool `github` y proveedor OIDC `github` | Solo acepta tokens de **este** repositorio (`attribute-condition`) |

Quién puede usar cada cuenta:

- **`ci-plan`:** cualquier job del repositorio, incluidos los de pull request.
- **`ci-apply`:** **solo** jobs que corren dentro del environment `dev` de
  GitHub, es decir, los que pasaron por su aprobación. Un pull request
  cualquiera no puede obtener la cuenta de escritura, aunque alguien edite el
  workflow para pedirla.

El script **nunca** crea llaves JSON de cuenta de servicio. Tampoco se deben
crear a mano ni guardar como secret de GitHub.

#### 2. Pegar las variables en GitHub

Al terminar, el script imprime los valores. Van en **Settings → Secrets and
variables → Actions → Variables**:

| Variable | Ejemplo | Para qué | La imprime el script |
| --- | --- | --- | --- |
| `GCP_WORKLOAD_IDENTITY_PROVIDER` | `projects/123/locations/global/workloadIdentityPools/github/providers/github` | Proveedor OIDC. Si no existe, `plan.yml` se salta | Sí |
| `GCP_SERVICE_ACCOUNT_PLAN` | `ci-plan@mdc-dev-123.iam.gserviceaccount.com` | Cuenta del plan | Sí |
| `GCP_SERVICE_ACCOUNT_APPLY` | `ci-apply@mdc-dev-123.iam.gserviceaccount.com` | Cuenta del apply | Sí |
| `GCP_PROJECT_ID` | `mdc-dev-123` | `TF_VAR_project_id` | Sí |
| `TF_STATE_BUCKET` | `mdc-dev-123-tfstate` | Backend (`prefix=mdc/dev`, el mismo que en local) | Sí |
| `BUCKET_EVIDENCIA` | `mdc-dev-123-evidencia` | `TF_VAR_bucket_evidencia` | No |
| `CENTRO_COSTOS` | `cc-0001` | `TF_VAR_centro_costos` | No |
| `CUENTA_FACTURACION` | opcional | `TF_VAR_cuenta_facturacion` (presupuesto de DEV-16) | No |
| `CORREOS_ALERTAS_COSTO` | opcional, JSON: `["a@x.com"]` | `TF_VAR_correos_alertas_costo` | No |

Son *variables*, no *secrets*: ninguno de los valores es una credencial. La
credencial es el token OIDC que GitHub emite en cada ejecución y que caduca
sola.

Si falta una obligatoria, el primer paso de los jobs, **Comprobar
configuración**, falla y dice cuál. Las opcionales solo se pasan a Terraform
si tienen valor: una variable de GitHub que no existe vale cadena vacía, y
`""` no es lo mismo que `null` para Terraform.

#### 3. Crear el environment `dev`

En **Settings → Environments → New environment**, con el nombre `dev`
exacto. GCP solo entrega `ci-apply` a jobs de ese environment, así que sin él
`apply.yml` no puede aplicar.

#### 4. Qué esperar en el primer PR

El job **Plan y veredicto del ambiente dev** deja de saltarse en los PR que
tocan infraestructura: hace el `terraform plan` real, lo somete a la
compuerta (con las políticas del PR y las de `main`) y comenta el veredicto
en el PR. Es un check obligatorio de `main`.

Los planes de PR distintos van en fila (grupo de concurrencia
`terraform-estado-dev-plan`): dos a la vez se pelean por el bloqueo del estado
y el segundo falla con `Error acquiring the state lock ... 412`. El grupo no es
el de `apply.yml` ni el de `drift.yml`, para que un plan encolado nunca cancele
un apply pendiente; contra esos dos protege `-lock-timeout`.

Si algo da `403`, falta un rol: se agrega en el script, se vuelve a correr y se
anota aquí.

## Aviso a Slack

### Hallazgos (`#cmp-hallazgos`)

Cuando `plan.yml` termina de evaluar, el paso **Avisar a Slack** publica el
veredicto en `#cmp-hallazgos`. Solo cuando hay algo que leer:

| Veredicto | ¿Avisa? | Por qué |
| --- | --- | --- |
| `bloqueado` | Sí | Hay hallazgos que alguien tiene que corregir o excepcionar |
| `error` | Sí | El cambio se bloquea por falla segura; hay que revisar el pipeline, no el Terraform |
| `conforme` | No | Un mensaje verde por cada PR convierte el canal en ruido y deja de leerse |

#### Cuál de los dos veredictos se avisa

`plan.yml` evalúa el plan dos veces, con las políticas del PR y con las de la
base, y el PR solo pasa si las dos son conformes. El aviso es uno solo, así que
elige el veredicto que explica el bloqueo:

| Políticas del PR | Políticas de la base | Qué se avisa |
| --- | --- | --- |
| Bloquean o fallan | Cualquiera | El veredicto del PR: trae los hallazgos que hay que corregir |
| Conformes | Bloquean o fallan | El veredicto de la base, con una nota en rojo |
| Conformes | Conformes | Nada |

El segundo caso es justo el que la doble evaluación existe para atrapar: un PR
que debilita un control sale conforme con sus propias políticas. Avisar solo
del veredicto del PR dejaría el canal mudo precisamente ahí, así que el mensaje
lo dice en la primera línea.

El mensaje trae la severidad y los marcos de cada hallazgo, que el veredicto no
guarda: la acción los cruza con `infra/policies/mappings.yaml` usando `conftest
parse`. Los hallazgos salen ordenados por severidad y se listan los primeros 10;
el resto queda en el comentario del PR y en la evidencia de la ejecución.

### Drift (`#cmp-drift`)

`drift.yml` avisa cuando la comparación horaria encuentra diferencias, o cuando
no pudo compararlas. Nunca cuando la nube coincide con `main`.

El mensaje **distingue las dos causas del drift**, que exigen acciones
distintas:

| Señal en el reporte | Lectura | Qué hacer |
| --- | --- | --- |
| Hay recursos en `cambiados_fuera_de_terraform` | Alguien tocó la consola de GCP | Revertir con `Aplicar cambios`, o meter el cambio por PR si era correcto |
| Hay cambios, pero ninguno cambió fuera | El código va por delante de la nube: un PR de infra fusionado y sin aplicar | Correr `Aplicar cambios` |

Es una orientación, no un veredicto: `resource_drift` también recoge atributos
que se ignoran a propósito, como la imagen de Cloud Run que mueve el workflow
`Desplegar aplicaciones`.

#### Por qué no manda 24 mensajes al día

El workflow corre cada hora, así que un drift que nadie resuelve en un día
serían 24 mensajes idénticos; un canal así deja de leerse, y el aviso deja de
ser un control. Para evitarlo:

1. `payload.py` calcula una **huella** del problema: el conjunto de recursos y
   acciones, sin la fecha ni el número de ejecución. La misma avería a
   distinta hora da la misma huella.
2. La clave de caché de Actions es `aviso-drift-<ambiente>-<huella>-<día>`.
   Si la entrada ya existe, no se repite el aviso.

| Situación | Resultado |
| --- | --- |
| Mismo drift, mismo día | Silencio |
| Mismo drift, día nuevo | Un recordatorio |
| Drift distinto (otro recurso, u otra acción) | Avisa en el momento |
| Slack falló al enviar | No se guarda el marcador: la corrida siguiente reintenta |

Se usa la caché y no un artefacto porque no hay nada que conservar: es un
marcador, y perderlo solo provoca un aviso de más.

### Los secrets

Hacen falta **Incoming Webhooks** de Slack en **Settings → Secrets and
variables → Actions → Secrets**:

| Secret | Canal | Lo usa |
| --- | --- | --- |
| `SLACK_WEBHOOK_HALLAZGOS` | `#cmp-hallazgos` | `plan.yml` |
| `SLACK_WEBHOOK_DRIFT` | `#cmp-drift` | `drift.yml` |

Son dos webhooks porque un Incoming Webhook queda atado al canal donde se
creó: el campo `channel` del payload lo ignoran los webhooks modernos. Si
prefieres un solo canal, el mismo valor sirve para los dos secrets.

Es un *secret* y no una variable: la URL del webhook **es** la credencial, y
cualquiera que la tenga puede publicar en el canal.

Mientras el secret no exista, el paso deja un `::warning` en la ejecución y
sigue. Es a propósito: la compuerta ya decidió antes de llegar a este paso, y
un webhook caído no debe volver rojo un PR conforme ni tapar un bloqueo. El
aviso que no se pudo enviar queda en el resumen de la ejecución, porque un
mensaje perdido en silencio es un riesgo de cumplimiento por sí mismo.

### Lo que un Incoming Webhook no puede hacer

Un webhook publica mensajes nuevos y nada más. No devuelve el identificador del
mensaje, así que **no se puede editar un aviso ni responder en su hilo**: cada
evaluación publica un mensaje nuevo. Un PR que se corrige dos veces deja tres
mensajes en el canal.

Agrupar por PR en un hilo exige una app de Slack con `chat.postMessage`, un
token de bot y guardar el `ts` de cada mensaje entre ejecuciones. Queda fuera
del MVP.

Por el mismo motivo los botones del mensaje son **enlaces** al PR y a la
ejecución, no acciones de aprobar o rechazar. Los botones interactivos exigen un
endpoint público con verificación de firma, y aprobar desde Slack dejaría dos
fuentes de verdad sobre quién autorizó un cambio: la que cuenta es la del
environment de GitHub (ver [Los environments de GitHub](#los-environments-de-github)).

## El despliegue: por qué no se vuelve a planear

`apply.yml` tiene dos trabajos. El primero planea y pasa la compuerta; el
segundo aplica. Entre los dos se interpone el *environment* de GitHub, que es
donde esperan los revisores.

El segundo trabajo **no vuelve a planear**. Descarga el archivo de plan que ya
pasó la compuerta y lo aplica tal cual.

La razón es que el estado de la nube pudo cambiar entre la aprobación y el
despliegue. Si se replaneara, se aplicaría un plan que nadie revisó —puede
incluir recursos nuevos, o destruir algo que apareció en medio—. Aplicar el
archivo guardado es lo que hace que la aprobación signifique algo.

### La huella

El trabajo que planea calcula el SHA-256 del plan y lo publica como salida. El
que aplica lo recalcula sobre el archivo descargado y se niega a continuar si
no coincide. Si alguien sustituyera el artefacto entre la aprobación y el
despliegue, el apply se detiene.

### Verificación posterior

Después del apply se corre `terraform plan -detailed-exitcode`. Un plan vacío
significa que la nube quedó como dice el código. Cualquier diferencia es drift
inmediato y el despliegue se marca como fallido.

## Drift cada hora

`drift.yml` repite esa misma verificación cada hora sobre `dev`, con
`ci-plan`, de solo lectura. Cubre RF-03 del reto.

**Quién lo lanza.** El cron de GitHub se retrasa horas (en la práctica corría
cada 5 a 9 h), así que la hora la pone **Cloud Scheduler**: cada hora, en el
minuto 7, le pide a la API que lance `drift.yml` (`modules/eventos`,
`POST /api/v1/drift/lanzar`). El cron del workflow queda de respaldo. Al
terminar, la corrida se registra en la API (`/ejecuciones`), para que el
historial y el tablero sepan cuándo fue la última revisión y qué encontró.

**Cambios a mano, en minutos.** El drift dice qué quedó distinto del código,
pero no quién lo cambió, y no ve recursos que Terraform no conoce. Eso lo
cubre el audit log: cada cambio de administración que hace una persona llega
por Pub/Sub a la API en uno o dos minutos, que lo registra como hallazgo de
origen «Evento» (quién, qué, sobre qué y cuándo), avisa en `#cmp-drift` y
lanza el drift para confirmar. Ver `infra/modules/eventos`. Nunca corrige nada: si
la nube no coincide con `main`, la corrida falla, el resumen lista los recursos
y el reporte queda como artefacto (`drift-reporte.json`, 90 días).

| Resultado | Qué significa | Qué hacer |
| --- | --- | --- |
| ✅ Sin drift | La nube es lo que dice `main` | Nada |
| ⛔ Drift | Alguien cambió algo a mano, o hay un PR de infra fusionado sin aplicar | Revertir con **Aplicar cambios**, o llevar el cambio a un PR si es correcto |
| ⚠️ Error | El plan no corrió (por ejemplo, el estado bloqueado por un apply en curso) | Volver a correrlo; no dice nada sobre drift |

El ⛔ y el ⚠️ se avisan en `#cmp-drift`, una vez al día mientras el problema sea
el mismo; el ✅ no se avisa. Ver [Aviso a Slack](#aviso-a-slack).

Decisiones:

- **Plan normal, no `-refresh-only`.** El plan normal respeta los
  `ignore_changes` de los módulos. Con `-refresh-only`, cada despliegue de
  Cloud Run (que cambia la imagen fuera de Terraform) saldría como drift.
- **Un PR fusionado sin aplicar cuenta como drift.** `main` es la fuente de
  verdad; mientras la nube no la refleje, hay una diferencia que reportar.
- **No detecta recursos creados a mano que Terraform no administra.** Solo
  vigila lo que está en el estado. Por eso la regla del equipo es que nada se
  crea en la consola.
- **Una etiqueta nueva agregada a mano no es drift.** Desde la versión 5 del
  proveedor de Google, `labels` solo administra las etiquetas que están en el
  código; las demás aparecen en "Cambiados fuera de Terraform", pero el plan
  no las toca. Cambiar o borrar una etiqueta del código sí es drift.
- GitHub puede retrasar los `schedule` varios minutos y apaga los programados
  tras 60 días sin actividad en el repositorio.

### Probarlo

1. **Actions → Drift → Run workflow**: debe salir ✅ sin drift.
2. Cambiar a mano, en la consola, una etiqueta que esté en el código: en
   `vm-mdc-dev-01` (Compute Engine → la VM → Editar → Administrar etiquetas),
   `ambiente` de `dev` a `prod`. Agregar una etiqueta nueva no sirve (ver
   arriba). Hace falta `roles/compute.instanceAdmin.v1` en el proyecto.
3. **Run workflow** otra vez, o esperar a la siguiente hora: debe salir ⛔ y
   listar `module.compute.google_compute_instance.estas["vm-mdc-dev-01"]` con
   `update`.
4. Regresar `ambiente` a `dev` (a mano o con **Aplicar cambios**) y comprobar
   que la siguiente corrida vuelve a ✅.

Probado el 29 nov 2026 con estos pasos: ⛔ con la etiqueta cambiada y ✅ al
regresarla.

## El frontend también se comprueba

`policies.yml` incluye un trabajo que cruza las pantallas con el catálogo:

- Los marcos que muestra el frontend son exactamente los de `mappings.yaml`.
- Ningún dato de ejemplo cita un marco fuera de alcance.
- Todo control `CO-XX-NN` que aparece en pantalla existe en el catálogo.
- Las etiquetas obligatorias del inventario son las que exige CO-TAG-01.

Sin esto, el producto puede acabar enseñando una cobertura que las políticas no
respaldan —ocurrió: el tablero graficaba seis marcos cuando solo tres estaban
en alcance— y no se nota leyendo el código, porque cada archivo es coherente
consigo mismo.

Se ejecuta en local con:

```bash
python3 scripts/verificar_catalogo.py
```

## Los environments de GitHub

Los revisores obligatorios se configuran en **Settings → Environments**, no en
el archivo del workflow. Es deliberado: un revisor que se pudiera quitar con un
commit no sería un control.

| Environment | Revisores | Por qué |
| --- | --- | --- |
| `dev` | 1, distinto de quien lanza | Es el único ambiente desplegado; ver la lista de abajo |
| `qa` | 1 | Cambios revisados antes de la validación formal |
| `produccion` | 2 | Producción nunca se aplica sin aprobación humana |

Hoy `apply.yml` solo ofrece `dev`: `infra/environments/qa` y `prod` están
vacíos. `qa` y `produccion` se reactivan cuando tengan configuración y su
propia cuenta de apply.

En `dev` y en `produccion` se marca *Prevent self-review*, para que quien
lanza el despliegue no pueda aprobarse a sí mismo.

### Variables adicionales

| Variable | Contenido |
| --- | --- |
| `GCP_SERVICE_ACCOUNT_APPLY` | `ci-apply`, con permisos de escritura, usada solo por `apply.yml` |

La cuenta del plan es de solo lectura y la del apply es distinta: así un fallo
en el workflow de validación no puede modificar nada.

## Configuración que hace el dueño del repo

Nada de esto vive en el código: un commit no lo puede quitar, pero tampoco lo
pone. Lo hace `DanielGalvanS` en **Settings**.

- [ ] **Branches → `main`:** los checks obligatorios de la tabla de arriba,
      incluidos `Plan y veredicto del ambiente dev` y `Análisis estático
      (Checkov)`.
- [ ] **Branches → `main`:** *Require review from Code Owners* encendido.
- [ ] **Branches → `main`:** *Do not allow bypassing the above settings*.
- [ ] **Environments → `dev`:** *Required reviewers* con al menos dos personas
      del equipo, para que siempre haya un segundo revisor distinto de quien
      lanza.
- [ ] **Environments → `dev`:** *Prevent self-review* encendido.
- [ ] **Environments → `dev`:** *Allow administrators to bypass configured
      protection rules* apagado.
- [ ] **Environments → `dev`:** *Deployment branches* limitado a `main`, para
      que `apply.yml` no se pueda lanzar desde una rama con políticas
      relajadas.
