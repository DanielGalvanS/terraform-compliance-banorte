output "topico" {
  description = "Tópico de Pub/Sub donde llegan los cambios hechos por personas."
  value       = google_pubsub_topic.cambios.id
}

output "filtro" {
  description = "Filtro del audit log: qué cuenta como cambio a mano."
  value       = google_logging_project_sink.cambios.filter
}

output "programado" {
  description = "Si el drift se pide cada hora desde Cloud Scheduler."
  value       = var.programar_drift
}
