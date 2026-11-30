variable "project_id" {
  description = "Proyecto de GCP del ambiente de desarrollo."
  type        = string
}

variable "region" {
  description = "Región del ambiente."
  type        = string
  default     = "us-central1"
}

variable "zona" {
  description = "Zona de las instancias de prueba."
  type        = string
  default     = "us-central1-a"
}

variable "subred_cidr" {
  description = "Rango de la subred privada."
  type        = string
  default     = "10.10.1.0/24"
}

variable "bucket_evidencia" {
  description = "Nombre del bucket de evidencia. Debe ser único en todo GCP."
  type        = string
}

variable "duenio" {
  description = "Equipo responsable, para la etiqueta obligatoria."
  type        = string
  default     = "plataforma"
}

variable "centro_costos" {
  description = "Centro de costos, para la etiqueta obligatoria."
  type        = string
}

variable "cuenta_facturacion" {
  description = "Cuenta de facturación del proyecto, para el presupuesto (XXXXXX-XXXXXX-XXXXXX). Sin ella no se crea el presupuesto."
  type        = string
  default     = null
}

variable "presupuesto_mensual" {
  description = "Tope mensual de gasto de dev, en unidades enteras de la moneda."
  type        = number
  default     = 50
}

variable "moneda_facturacion" {
  description = "Moneda de la cuenta de facturación."
  type        = string
  default     = "USD"
}

variable "correos_alertas_costo" {
  description = "Correos del equipo que reciben los avisos de gasto. Sin ellos no se crea el presupuesto."
  type        = list(string)
  default     = []
}

variable "login_real" {
  description = <<-DESC
    La API verifica los tokens de Identity Platform (AUTH_MODO=jwks) en vez de
    aceptar los usuarios de demostración.

    Activo en dev. Al recrear el ambiente desde cero, fíjalo en false en
    terraform.tfvars hasta crear los usuarios y la llave del navegador con
    scripts/identidad/crear_usuarios.sh: si la API exige Identity Platform
    antes, nadie puede entrar. Ver docs/despliegue.md.
  DESC
  type        = bool
  default     = true
}

variable "base_api" {
  description = <<-DESC
    La API recibe DATABASE_URL desde el secreto conexion-base-api y guarda en
    Cloud SQL en vez de en memoria.

    El secreto necesita un valor antes de que Cloud Run lo lea. Al recrear el
    ambiente desde cero, fíjalo en false en terraform.tfvars hasta correr
    scripts/base/preparar_base_api.sh. Ver docs/despliegue.md, paso 6.
  DESC
  type        = bool
  default     = true

  validation {
    # La API se niega a arrancar con base real y usuarios de demostración
    # (apps/api/src/config.ts): sería una puerta abierta a datos reales.
    condition     = !var.base_api || var.login_real
    error_message = "base_api requiere login_real = true: la API no arranca con base de datos real y usuarios de demostración."
  }
}

variable "avisos_slack" {
  description = <<-DESC
    La API avisa en Slack (#cmp-drift) de cada cambio hecho a mano en GCP. El
    secreto slack-webhook-drift necesita un valor antes: Cloud Run no arranca
    una revisión que lee un secreto vacío. Ver docs/despliegue.md, paso 7.
  DESC
  type        = bool
  default     = false
}

variable "lanzar_drift" {
  description = <<-DESC
    La API lanza drift.yml (al detectar un cambio a mano y cada hora desde
    Cloud Scheduler). Necesita antes un valor en token-github-drift. Ver
    docs/despliegue.md, paso 7.
  DESC
  type        = bool
  default     = false
}

variable "repositorio_github" {
  description = "Repositorio (dueño/nombre) donde vive drift.yml."
  type        = string
  default     = "DanielGalvanS/terraform-compliance-banorte"
}
