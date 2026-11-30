variable "project_id" {
  description = "Proyecto de GCP cuyo audit log se vigila."
  type        = string
}

variable "numero_proyecto" {
  description = "Número del proyecto: forma el correo del agente de Pub/Sub."
  type        = string
}

variable "region" {
  description = "Región del trabajo de Cloud Scheduler."
  type        = string
}

variable "nombre" {
  description = "Prefijo de los recursos."
  type        = string
}

variable "url_api" {
  description = "URL base de la API en Cloud Run, sin /api/v1."
  type        = string

  validation {
    condition     = startswith(var.url_api, "https://")
    error_message = "La API debe recibirse por HTTPS: el ID token viaja en la petición."
  }
}

variable "cuenta_invocadora" {
  description = <<-DESC
    Correo de la cuenta con la que Pub/Sub y Scheduler llaman a la API. La API
    debe aceptarla en AUTH_SERVICIOS con rol Pipeline. No necesita ningún rol
    en el proyecto: solo identifica la llamada.
  DESC
  type        = string

  validation {
    condition     = endswith(var.cuenta_invocadora, ".iam.gserviceaccount.com")
    error_message = "Debe ser una cuenta de servicio del proyecto."
  }
}

variable "audiencia" {
  description = "Audiencia del ID token; la misma que AUTH_SERVICIOS_AUDIENCIA de la API."
  type        = string
  default     = "compliance-ops-api"
}

variable "llave_kms" {
  description = "Llave CMEK del tópico. Los mensajes llevan quién cambió qué en el proyecto."
  type        = string
}

variable "programar_drift" {
  description = <<-DESC
    Crea el trabajo de Cloud Scheduler que pide el drift cada hora. Va en
    false hasta que la API tenga el token de GitHub para lanzarlo.
  DESC
  type        = bool
  default     = false
}

variable "horario_drift" {
  description = "Cuándo se pide el drift, en formato cron. Por omisión, cada hora."
  type        = string
  default     = "7 * * * *"
}

variable "zona_horaria" {
  description = "Zona horaria del horario."
  type        = string
  default     = "America/Mexico_City"
}

variable "etiquetas" {
  description = "Etiquetas obligatorias de los recursos."
  type        = map(string)

  validation {
    # Mismo conjunto que exige la política CO-TAG-01.
    condition = length(setsubtract(
      ["duenio", "ambiente", "clasificacion_datos", "centro_costos", "marco_aplicable"],
      keys(var.etiquetas)
    )) == 0
    error_message = "Faltan etiquetas obligatorias: duenio, ambiente, clasificacion_datos, centro_costos, marco_aplicable."
  }
}
