# Cambios hechos en GCP fuera del pipeline, entregados a la API en minutos
# (DEV-45). Y el reloj que pide el drift cada hora, puntual.
#
#   audit log (Admin Activity) ─ sink ─► Pub/Sub ─ push ─► API /eventos-gcp
#   Cloud Scheduler (cada hora) ───────────────────────► API /drift/lanzar
#
# La API registra el cambio como hallazgo, avisa a Slack y lanza drift.yml.
# Nada se corrige solo: la corrección entra por PR o por Aplicar cambios.

# Solo los cambios que hizo una persona. El pipeline (ci-apply) y los agentes
# de GCP son cuentas de servicio: lo que hacen ya pasó por revisión o es
# interno de Google. Admin Activity registra solo escrituras: leer no aparece.
locals {
  filtro = join(" AND ", [
    "logName=\"projects/${var.project_id}/logs/cloudaudit.googleapis.com%2Factivity\"",
    "protoPayload.authenticationInfo.principalEmail:\"@\"",
    "NOT protoPayload.authenticationInfo.principalEmail:\"gserviceaccount.com\"",
  ])
}

resource "google_pubsub_topic" "cambios" {
  project      = var.project_id
  name         = "${var.nombre}-cambios-gcp"
  labels       = var.etiquetas
  kms_key_name = var.llave_kms

  # Un día: si la API está caída, los cambios esperan aquí y no se pierden.
  message_retention_duration = "86400s"
}

resource "google_logging_project_sink" "cambios" {
  project                = var.project_id
  name                   = "${var.nombre}-cambios-gcp"
  destination            = "pubsub.googleapis.com/${google_pubsub_topic.cambios.id}"
  filter                 = local.filtro
  unique_writer_identity = true
}

# La identidad propia del sink es la única que puede publicar en el tópico.
resource "google_pubsub_topic_iam_member" "sink_publica" {
  project = var.project_id
  topic   = google_pubsub_topic.cambios.name
  role    = "roles/pubsub.publisher"
  member  = google_logging_project_sink.cambios.writer_identity
}

# Push y no pull: la API corre en Cloud Run y escala a cero; Pub/Sub la
# despierta cuando hay algo. El ID token lo firma Google con la cuenta
# invocadora, y la API solo acepta esa cuenta y esa audiencia.
resource "google_pubsub_subscription" "api" {
  project = var.project_id
  name    = "${var.nombre}-cambios-gcp-api"
  topic   = google_pubsub_topic.cambios.id
  labels  = var.etiquetas

  ack_deadline_seconds       = 30
  message_retention_duration = "86400s"

  push_config {
    push_endpoint = "${var.url_api}/api/v1/eventos-gcp"
    oidc_token {
      service_account_email = var.cuenta_invocadora
      audience              = var.audiencia
    }
  }

  retry_policy {
    minimum_backoff = "10s"
    maximum_backoff = "600s"
  }

  # Sin vencimiento por inactividad: un mes sin cambios a mano es lo deseable,
  # no un motivo para borrar la suscripción.
  expiration_policy {
    ttl = ""
  }
}

# Para firmar el ID token de la suscripción, el agente de Pub/Sub necesita
# crear tokens de la cuenta invocadora. Solo de esa cuenta.
resource "google_service_account_iam_member" "pubsub_firma" {
  service_account_id = "projects/${var.project_id}/serviceAccounts/${var.cuenta_invocadora}"
  role               = "roles/iam.serviceAccountTokenCreator"
  member             = "serviceAccount:service-${var.numero_proyecto}@gcp-sa-pubsub.iam.gserviceaccount.com"
}

# El drift cada hora, puntual. El cron de GitHub se retrasa horas; Scheduler
# no. Solo se crea cuando la API ya puede lanzar el drift (tiene el token de
# GitHub): sin él, cada llamada fallaría.
resource "google_cloud_scheduler_job" "drift" {
  count = var.programar_drift ? 1 : 0

  project     = var.project_id
  region      = var.region
  name        = "${var.nombre}-drift-cada-hora"
  description = "Pide a la API que lance drift.yml (RF-03)."
  schedule    = var.horario_drift
  time_zone   = var.zona_horaria

  http_target {
    uri         = "${var.url_api}/api/v1/drift/lanzar"
    http_method = "POST"
    oidc_token {
      service_account_email = var.cuenta_invocadora
      audience              = var.audiencia
    }
  }

  retry_config {
    retry_count          = 2
    min_backoff_duration = "30s"
  }
}
