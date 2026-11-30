variable "project_id" {
  description = "Proyecto de GCP donde vive el servicio."
  type        = string
}

variable "region" {
  description = "Región del servicio."
  type        = string
}

variable "nombre" {
  description = "Nombre del servicio. También forma su URL."
  type        = string

  validation {
    condition     = can(regex("^[a-z]([-a-z0-9]{0,47}[a-z0-9])?$", var.nombre))
    error_message = "El nombre lleva minúsculas, números y guiones, empieza con letra y no pasa de 49 caracteres."
  }
}

variable "cuenta_servicio" {
  description = <<-DESC
    Correo de la cuenta con la que corre el servicio. Es obligatoria: sin ella
    Cloud Run usa la cuenta por defecto de Compute Engine, que trae el rol de
    editor sobre el proyecto entero.
  DESC
  type        = string

  validation {
    condition     = !endswith(var.cuenta_servicio, "-compute@developer.gserviceaccount.com")
    error_message = "No se permite la cuenta por defecto de Compute Engine: tiene roles/editor. Usa una cuenta de module.iam."
  }
}

variable "imagen_inicial" {
  description = <<-DESC
    Imagen con la que se crea el servicio. Después la cambia el despliegue
    (gcloud run deploy) y Terraform no la vuelve a tocar: ver
    `lifecycle.ignore_changes` en main.tf.
  DESC
  type        = string
  default     = "us-docker.pkg.dev/cloudrun/container/hello"
}

variable "variables_entorno" {
  description = "Variables de entorno del contenedor. Nunca secretos: esos van en Secret Manager."
  type        = map(string)
  default     = {}
}

variable "variables_secretas" {
  description = <<-DESC
    Variables de entorno cuyo valor se lee de Secret Manager, indexadas por
    nombre de la variable. `secreto` es el id o el nombre del secreto. La
    cuenta del servicio necesita roles/secretmanager.secretAccessor sobre él
    (en module.secrets, `lectores`). El secreto debe tener al menos una
    versión antes de usarse: sin ella, la revisión nueva no arranca.
  DESC
  type = map(object({
    secreto = string
    version = optional(string, "latest")
  }))
  default = {}

  validation {
    condition     = length(setintersection(keys(var.variables_secretas), keys(var.variables_entorno))) == 0
    error_message = "Una variable no puede estar en variables_entorno y en variables_secretas a la vez."
  }
}

variable "salida_vpc" {
  description = <<-DESC
    Red y subred para la salida a la VPC (Direct VPC egress). Hace falta para
    llegar a servicios con IP privada, como Cloud SQL. Con null, el servicio
    no entra a la VPC.
  DESC
  type = object({
    red    = string
    subred = string
  })
  default = null
}

variable "max_instancias" {
  description = <<-DESC
    Tope de instancias. La API guarda sus datos en memoria mientras no tenga
    base de datos: con más de una instancia, cada una vería datos distintos.
  DESC
  type        = number
  default     = 1

  validation {
    condition     = var.max_instancias >= 1 && var.max_instancias <= 10
    error_message = "Entre 1 y 10 instancias: más que eso no hace falta en este reto y cuesta."
  }
}

variable "min_instancias" {
  description = <<-DESC
    Instancias siempre encendidas. Con 0 el servicio escala a cero y no cobra
    sin tráfico, pero una API que guarda datos en memoria los pierde cada vez
    que se apaga. Con 1 la instancia sigue viva (con cpu_idle solo cobra CPU
    mientras atiende) y se evita también el arranque en frío.
  DESC
  type        = number
  default     = 0

  validation {
    condition     = var.min_instancias >= 0 && var.min_instancias <= var.max_instancias
    error_message = "Entre 0 y max_instancias."
  }
}

variable "cpu" {
  description = "CPU por instancia."
  type        = string
  default     = "1"
}

variable "memoria" {
  description = "Memoria por instancia."
  type        = string
  default     = "512Mi"
}

variable "publico" {
  description = <<-DESC
    Si es true, cualquiera en internet puede llamar al servicio (allUsers con
    roles/run.invoker). El acceso lo controla la propia aplicación. Ver la
    decisión 20 de docs/decisiones.md.
  DESC
  type        = bool
  default     = false
}

variable "proteger_contra_borrado" {
  description = "Impide que Terraform borre el servicio. En dev va en false para poder destruir el ambiente."
  type        = bool
  default     = true
}

variable "etiquetas" {
  description = "Etiquetas obligatorias del servicio."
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
