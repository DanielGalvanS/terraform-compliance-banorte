# Módulo `eventos`

Cambios hechos en GCP fuera del pipeline, entregados a la API en minutos, y el
reloj que pide el drift cada hora (DEV-45, RF-03).

```
cambio a mano ─► audit log ─ sink ─► Pub/Sub ─ push ─► API /eventos-gcp ─► hallazgo + Slack + drift.yml
Cloud Scheduler (cada hora) ───────────────────────► API /drift/lanzar ─► drift.yml
```

## Por qué

El drift compara la nube con el código, pero tarda (el cron de GitHub se
retrasa horas), no dice quién hizo el cambio y no ve los recursos que
Terraform no conoce. El audit log sí: cada cambio de administración queda
anotado con su autor. Juntos cubren las dos preguntas: **quién tocó qué**, en
minutos, y **qué quedó distinto del código**, cada hora.

## Decisiones

- **Solo cambios de personas.** El filtro del sink deja pasar Admin Activity
  cuyo autor no es una cuenta de servicio. El pipeline (`ci-apply`) y los
  agentes de GCP quedan fuera: lo que hacen ya pasó por revisión o es interno
  de Google. La API repite el filtro por si este cambia.
- **Push con ID token, sin llaves.** Pub/Sub y Scheduler firman la llamada con
  la cuenta `cuenta_invocadora`, que no tiene ningún rol en el proyecto. La API
  la acepta en `AUTH_SERVICIOS` con rol Pipeline, y solo con la audiencia
  `audiencia`.
- **Tópico con CMEK.** Los mensajes dicen quién cambió qué. El agente de
  Pub/Sub necesita la llave (`modules/kms`); si no existe todavía, el
  bootstrap lo crea.
- **Un día de retención.** Si la API está caída, los cambios esperan en el
  tópico y se entregan después, con reintentos de 10 s a 10 min.
- **Scheduler solo con `programar_drift`.** Sin el token de GitHub en la API,
  cada llamada fallaría; se crea cuando la API ya puede lanzar el drift.
- **Nada se corrige solo.** La API registra, avisa y pide el drift. La
  corrección entra por PR o por Aplicar cambios, con aprobación.

## Uso

```hcl
module "eventos" {
  source = "../../modules/eventos"

  project_id        = var.project_id
  numero_proyecto   = data.google_project.este.number
  region            = var.region
  nombre            = "mdc-dev"
  url_api           = module.api.url
  cuenta_invocadora = module.iam.cuentas["app-eventos"]
  llave_kms         = module.kms.llaves["eventos"]
  etiquetas         = local.etiquetas
  programar_drift   = true
}
```

## Pruebas

```bash
terraform -chdir=infra/modules/eventos init -backend=false
terraform -chdir=infra/modules/eventos test
```
