# Arquitectura

Qué hace el sistema, de qué partes se compone y qué garantías sostiene.

## El problema

Hoy el cumplimiento se revisa a mano, tarde en el ciclo y con la evidencia
repartida. Esta plataforma mueve el control a la izquierda —las políticas se
evalúan sobre el plan de Terraform, antes de aplicar— y lo extiende a la
derecha, vigilando el estado real de la nube después.

## Las tres capas

**Entrega.** El repositorio de Git con los módulos y las políticas, el pipeline
de GitHub Actions y el proyecto de GCP donde viven los recursos.

**Control.** El motor de políticas (OPA/Rego con Conftest), el agente de IA y
los sensores que observan la nube.

**Salida.** El registro de evidencia, la aprobación humana y los tickets.

El agente es el único componente que ve las tres capas y coordina el flujo
entre ellas.

## La garantía que lo sostiene todo

> **Las políticas deciden el bloqueo. La IA interpreta y orquesta.**

El veredicto lo emite Conftest de forma determinista: la misma entrada produce
siempre la misma salida, y esa salida se audita sin preguntarle a un modelo por
qué opinó lo que opinó. El agente clasifica hallazgos, los explica y propone
remediaciones como pull requests, pero no puede anular un veredicto ni aplicar
nada en producción.

De ahí se derivan tres reglas:

1. **Falla segura.** Si el evaluador no puede emitir un juicio, se bloquea.
2. **Producción siempre pasa por una persona.** Los revisores viven en el
   environment de GitHub, donde un commit no los puede quitar.
3. **Toda remediación es un cambio de Terraform.** Nunca un cambio en consola.

## El flujo de un cambio

```
pull request
    │
    ├─ validate.yml ──── terraform fmt y validate
    ├─ policies.yml ──── el catálogo se prueba a sí mismo
    │                    y se ejerce contra los planes de ejemplo
    └─ plan.yml ───────── terraform plan real
                              │
                              ├─ conftest sobre el plan
                              ├─ veredicto.json
                              └─ comentario en el pull request
                                      │
                                   ¿conforme?
                                   no → check en rojo (*)
                                   sí → check en verde
                                           │
                                      apply.yml (a mano)
                                           │
                        plan ─ compuerta ─ APROBACIÓN HUMANA ─ apply
                                                                 │
                                                        verificación posterior
```

(*) El check en rojo solo impide mezclar si `Plan y veredicto del ambiente dev` es un check
obligatorio en la protección de `main`; esa regla se está configurando ahora
(ver [compuerta.md](compuerta.md), «Protección de la rama `main`»). Sin ella,
el workflow informa pero no bloquea.

El apply no vuelve a planear: aplica el archivo de plan que pasó la compuerta,
y comprueba su huella SHA-256 antes de hacerlo.

## Lo que hay construido

| Componente | Estado |
| --- | --- |
| Módulos de Terraform (11) | Listos y aplicados en `dev` |
| Catálogo de políticas (8 controles) | Listo, más de 100 pruebas |
| Pipeline de validación y compuerta | Listo |
| Despliegue con aprobación humana | Listo |
| Ambiente `dev` integrado | Desplegado en GCP |
| Frontend | En Cloud Run. 10 pantallas: acceso más las 9 rutas de `apps/web/src/app/routes/routes.tsx`. Con datos de la API: acceso, visión general (hallazgos abiertos, corridas del pipeline, decisiones del agente, eventos de evidencia, cambios fuera de Terraform, cumplimiento por marco y hallazgos detectados por día), pipeline (las corridas que registra `plan.yml`, con enlace a GitHub), hallazgos, excepciones, aprobaciones, agente y evidencia (registro, resumen calculado de sus eventos y excepciones vigentes). Sin API, visión general, pipeline y agente lo dicen y no muestran cifras de ejemplo. Inventario: los recursos son la foto del estado de Terraform que mandan `drift.yml` y `apply.yml`, con la corrida y el commit de los que salió; la topología y los 12 módulos salen del código de `infra/`. Rendimiento muestra los resultados medidos del 29 nov 2026 como datos fijos. Se quitaron los controles que no hacían nada (buscador, notificaciones, selector de ambiente, centro de ayuda, exportaciones y descargas sin acción) y las cifras fijas sin respaldo (postura global, cobertura de evidencia, tendencia) |
| API REST | En Cloud Run con Identity Platform; hallazgos, excepciones, decisiones, evidencia en bucket |
| Persistencia en PostgreSQL | Hallazgos, excepciones y decisiones en Cloud SQL, por IP privada; la base arranca sin datos de ejemplo (`apps/api/README.md`, «Base de datos») |
| Historial del pipeline | La API recibe y guarda cada corrida (`/ejecuciones`), con el pipeline identificado por su cuenta de servicio. La registran `plan.yml`, `drift.yml`, `apply.yml` y `desplegar.yml` (`scripts/hallazgos/registrar_corrida.py`); apply y despliegue llevan quién aprobó en el environment, según la API de GitHub |
| Inventario | La foto de los recursos que declara el estado de Terraform (`PUT /inventario/:ambiente`, tabla `inventarios`). La mandan `drift.yml` y `apply.yml` con `scripts/hallazgos/cargar_inventario.py`, que solo copia una lista de permitidos: dirección, tipo, nombre, módulo, proveedor, ubicación y etiquetas. `GET /recursos` la sirve y deriva el estado de cada recurso de sus etiquetas y de los hallazgos abiertos |
| Agente de IA | Núcleo en `apps/agent`. Corrió en local con Gemini (llave de AI Studio) sobre los planes de ejemplo el 29 nov 2026. En `plan.yml` corre cuando la compuerta bloquea y comenta en el PR, con la llave de AI Studio del secret `GOOGLE_API_KEY` (Vertex pide cuenta de pago); sin el secret no corre y la corrida lo avisa. No puede cambiar el veredicto: cuando corre, el job ya falló |
| PR de remediación del agente | Implementado en la CLI del agente (`--proponer-pr`): plantillas deterministas para CO-NET-01 y CO-TAG-01. Se corre en local; no corre en CI |
| Reportes exportables | Listo: `GET /api/v1/reportes/cumplimiento` (JSON o CSV) y la descarga en la pantalla de evidencia |
| Análisis estático con Checkov | En `validate.yml`, sobre el HCL de `infra/`; complementa a la compuerta Rego, no la sustituye |
| Detección de drift programada | `drift.yml` cada hora, lanzado por Cloud Scheduler a través de la API (el cron de GitHub queda de respaldo); registra cada corrida en la API. Ver [compuerta.md](compuerta.md) |
| Cambios a mano en tiempo casi real | Audit log → Pub/Sub → API: hallazgo con quién, qué y cuándo, aviso en `#cmp-drift` y drift para confirmar (`infra/modules/eventos`) |
| Notificación a Slack de hallazgos | En `plan.yml` con `.github/actions/notificar-slack`: avisa a `#cmp-hallazgos` cuando la compuerta bloquea o el evaluador falla. Requiere el secret `SLACK_WEBHOOK_HALLAZGOS` |
| Notificación a Slack del análisis del agente | En `plan.yml` (`scripts/hallazgos/avisar_agente.py`): tras un bloqueo, manda a `#cmp-hallazgos` el resumen del agente y cada violación con su prioridad y acción sugerida. Mismo secret `SLACK_WEBHOOK_HALLAZGOS` |
| Notificación a Slack de drift | En `drift.yml`: avisa a `#cmp-drift` cuando hay drift o no se pudo comparar, una vez al día mientras sea el mismo problema. Requiere el secret `SLACK_WEBHOOK_DRIFT` |
| Notificación a Slack de aprobaciones | Descartada: la pantalla de aprobaciones ya la cubre, y el environment de GitHub avisa por su cuenta. Ver la decisión 22 en [decisiones.md](decisiones.md) |
| Aprobación desde Slack | Fuera de alcance: exige endpoint público con verificación de firma, y duplicaría la fuente de verdad del environment de GitHub |
| Escalamiento a tickets de Jira | En `plan.yml`: el agente corre con `--escalar-jira` y abre o comenta un ticket por cada violación sin remediación segura en un PR (secretos expuestos, permisos amplios), sin duplicar tickets abiertos; el ticket se cita en el comentario del PR. Requiere los secrets `JIRA_EMAIL` y `JIRA_TOKEN`; sin ellos no escala y lo dice en el log |

Con API, la pantalla de aprobaciones muestra las excepciones pendientes y las
decide de verdad. Sin API (prototipo) muestra «Enviada por Slack» porque dibuja
el flujo que se pretende. La integración con Slack avisa de **hallazgos y drift**: `plan.yml` escribe en
`#cmp-hallazgos` cuando la compuerta bloquea o el evaluador falla, y `drift.yml` en
`#cmp-drift` cuando la nube deja de coincidir con `main` (ver
[compuerta.md](compuerta.md)). **Nada de Slack aprueba nada**: no hay botones
interactivos, y el aviso de las excepciones sigue pendiente, así que esa pantalla
todavía dibuja un flujo que no ocurre. Jira solo se usa desde la CLI del agente
(`--escalar-jira`), fuera del pipeline. La aprobación que de verdad bloquea un
despliegue vive en el environment de GitHub.

El reto admite Slack o Teams; el equipo eligió **solo Slack**, para no sostener
dos canales de aviso que haya que mantener sincronizados.

## El mini data center

Lo que `environments/dev` despliega en GCP:

```
Internet
   │
   └── Cloud NAT ──── (solo salida)
            │
   ┌────────┴──────────────── VPC mdc-dev ───────────────────┐
   │                                                          │
   │   subred privada 10.10.1.0/24                            │
   │      ├── vm-mdc-dev-01   sin IP pública, acceso por IAP  │
   │      └── vm-mdc-dev-02   sin IP pública, acceso por IAP  │
   │                                                          │
   │   peering de servicios privados                          │
   │      └── Cloud SQL PostgreSQL   IP privada, CMEK         │
   │                                                          │
   └──────────────────────────────────────────────────────────┘

   KMS: 3 llaves (sql, discos, secretos), rotación de 90 días
   Secret Manager: contenedores replicados solo en la región
   Bucket de evidencia: retención, versionado, sin acceso público
```

Son dos instancias porque las pruebas de red con iperf3 necesitan dos extremos.

## Operación

Qué hacer ante drift, una compuerta en error, una falla del agente o un
break-glass: [runbook.md](runbook.md).

## Decisiones

Las que no son obvias están explicadas en [decisiones.md](decisiones.md).
