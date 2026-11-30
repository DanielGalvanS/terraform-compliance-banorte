# Pruebas del módulo eventos sin tocar GCP: el proveedor va simulado.
#
#   terraform -chdir=infra/modules/eventos init -backend=false
#   terraform -chdir=infra/modules/eventos test

mock_provider "google" {}

variables {
  project_id        = "mdc-dev"
  numero_proyecto   = "123456789012"
  region            = "us-central1"
  nombre            = "mdc-dev"
  url_api           = "https://api-mdc-dev.example.run.app"
  cuenta_invocadora = "app-eventos@mdc-dev.iam.gserviceaccount.com"
  llave_kms         = "projects/mdc-dev/locations/us-central1/keyRings/mdc-dev/cryptoKeys/eventos"
  etiquetas = {
    duenio              = "plataforma"
    ambiente            = "dev"
    clasificacion_datos = "interno"
    centro_costos       = "cc-0001"
    marco_aplicable     = "cis-gcp"
  }
}

run "solo_cambios_de_personas_en_admin_activity" {
  command = plan

  assert {
    condition     = strcontains(google_logging_project_sink.cambios.filter, "cloudaudit.googleapis.com%2Factivity")
    error_message = "Solo el audit log de administración: ahí están las escrituras."
  }

  assert {
    condition     = strcontains(google_logging_project_sink.cambios.filter, "NOT protoPayload.authenticationInfo.principalEmail:\"gserviceaccount.com\"")
    error_message = "Las cuentas de servicio (el pipeline, los agentes de GCP) no son cambios a mano."
  }
}

run "el_topico_usa_la_llave_del_cliente" {
  command = plan

  assert {
    condition     = google_pubsub_topic.cambios.kms_key_name == var.llave_kms
    error_message = "Los mensajes dicen quién cambió qué: van cifrados con la llave propia."
  }
}

run "push_a_la_api_con_id_token" {
  command = plan

  assert {
    condition     = google_pubsub_subscription.api.push_config[0].push_endpoint == "https://api-mdc-dev.example.run.app/api/v1/eventos-gcp"
    error_message = "La suscripción entrega a /api/v1/eventos-gcp."
  }

  assert {
    condition     = google_pubsub_subscription.api.push_config[0].oidc_token[0].audience == "compliance-ops-api"
    error_message = "El ID token lleva la audiencia que acepta la API."
  }

  assert {
    condition     = google_service_account_iam_member.pubsub_firma.member == "serviceAccount:service-123456789012@gcp-sa-pubsub.iam.gserviceaccount.com"
    error_message = "Solo el agente de Pub/Sub puede firmar tokens de la cuenta invocadora."
  }
}

run "sin_token_de_github_no_hay_scheduler" {
  command = plan

  assert {
    condition     = length(google_cloud_scheduler_job.drift) == 0
    error_message = "Sin programar_drift, Scheduler llamaría cada hora a una API que no puede lanzarlo."
  }
}

run "con_token_el_drift_es_cada_hora" {
  command = plan

  variables {
    programar_drift = true
  }

  assert {
    condition     = google_cloud_scheduler_job.drift[0].schedule == "7 * * * *"
    error_message = "Cada hora."
  }

  assert {
    condition     = google_cloud_scheduler_job.drift[0].http_target[0].uri == "https://api-mdc-dev.example.run.app/api/v1/drift/lanzar"
    error_message = "Scheduler llama a /api/v1/drift/lanzar."
  }
}

run "rechaza_una_api_sin_https" {
  command = plan

  variables {
    url_api = "http://api-mdc-dev.example.run.app"
  }

  expect_failures = [var.url_api]
}
