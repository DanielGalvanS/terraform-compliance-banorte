locals {
  nombre = "mdc-dev"

  # Las cinco etiquetas que exige CO-TAG-01, en un solo sitio.
  etiquetas = {
    duenio              = var.duenio
    ambiente            = "dev"
    clasificacion_datos = "interno"
    centro_costos       = var.centro_costos
    marco_aplicable     = "cis-gcp"
  }

  # Agentes de servicio de GCP que necesitan usar las llaves CMEK. GCP los crea
  # al habilitar cada API; por eso los módulos que los usan dependen de
  # google_project_service.
  agente_sql      = "serviceAccount:service-${data.google_project.este.number}@gcp-sa-cloud-sql.iam.gserviceaccount.com"
  agente_compute  = "serviceAccount:service-${data.google_project.este.number}@compute-system.iam.gserviceaccount.com"
  agente_secretos = "serviceAccount:service-${data.google_project.este.number}@gcp-sa-secretmanager.iam.gserviceaccount.com"
  agente_pubsub   = "serviceAccount:service-${data.google_project.este.number}@gcp-sa-pubsub.iam.gserviceaccount.com"

  # Rol de module.iam con el único permiso que necesita el agente para llamar a
  # Gemini en Vertex AI. Ver docs/decisiones.md, decisión 19.
  rol_modelo_agente = "projects/${var.project_id}/roles/agenteLlamarModelo"
}

data "google_project" "este" {
  project_id = var.project_id
}

# Sin las APIs habilitadas no existen ni los recursos ni los agentes de
# servicio que usan las llaves. disable_on_destroy queda en false: apagar una
# API al destruir el ambiente afectaría a cualquier otro recurso del proyecto.
resource "google_project_service" "apis" {
  for_each = toset([
    "compute.googleapis.com",
    "servicenetworking.googleapis.com",
    "sqladmin.googleapis.com",
    "cloudkms.googleapis.com",
    "secretmanager.googleapis.com",
    "logging.googleapis.com",
    "storage.googleapis.com",
    "iap.googleapis.com",
    "monitoring.googleapis.com",
    "billingbudgets.googleapis.com",
    # Gemini para el agente, con la cuenta app-agente y sin llaves.
    "aiplatform.googleapis.com",
    # La API y el frontend en Cloud Run, con sus imágenes en Artifact Registry.
    "run.googleapis.com",
    "artifactregistry.googleapis.com",
    # Login real: Identity Platform emite los tokens que verifica la API, y la
    # llave de API del navegador se crea con gcloud (scripts/identidad).
    "identitytoolkit.googleapis.com",
    "apikeys.googleapis.com",
    # Cambios hechos a mano: el audit log los manda a Pub/Sub y de ahí a la
    # API; Scheduler pide el drift cada hora (DEV-45, modules/eventos).
    "pubsub.googleapis.com",
    "cloudscheduler.googleapis.com",
  ])

  project            = var.project_id
  service            = each.key
  disable_on_destroy = false
}

module "red" {
  source = "../../modules/network"

  project_id  = var.project_id
  region      = var.region
  nombre      = local.nombre
  subred_cidr = var.subred_cidr

  # Cloud SQL con IP privada lo necesita.
  acceso_privado_servicios = true

  depends_on = [google_project_service.apis]
}

module "firewall" {
  source = "../../modules/firewall"

  project_id  = var.project_id
  red         = module.red.red_nombre
  nombre      = local.nombre
  subred_cidr = module.red.subred_cidr

  # Pruebas de rendimiento entre las dos VMs: iperf3 escucha en 5201 y la
  # latencia se mide con ping. Ambos solo dentro de la subred.
  puertos_internos      = ["443", "5201"]
  permitir_icmp_interno = true
}

module "kms" {
  source = "../../modules/kms"

  project_id = var.project_id
  region     = var.region
  nombre     = local.nombre
  etiquetas  = local.etiquetas

  llaves = {
    sql = {
      rotacion_dias = 90
      usuarios      = [local.agente_sql]
    }
    discos = {
      rotacion_dias = 90
      usuarios      = [local.agente_compute]
    }
    secretos = {
      rotacion_dias = 90
      usuarios      = [local.agente_secretos]
    }
    # Los cambios hechos a mano viajan por Pub/Sub: quién cambió qué.
    eventos = {
      rotacion_dias = 90
      usuarios      = [local.agente_pubsub]
    }
  }

  depends_on = [google_project_service.apis]
}

module "iam" {
  source = "../../modules/iam"

  project_id = var.project_id

  # Las cuentas del pipeline (ci-plan y ci-apply) no están aquí: tienen que
  # existir antes del primer plan, así que las crea
  # scripts/bootstrap/gcp_pipeline.sh. Ver docs/decisiones.md.
  roles_personalizados = {
    agenteLlamarModelo = {
      titulo      = "Agente: llamar al modelo"
      descripcion = "Solo generar respuestas con los modelos de Vertex AI; no crea ni cambia nada"
      permisos    = ["aiplatform.endpoints.predict"]
    }
  }

  cuentas = {
    app-api = {
      descripcion = "API de cumplimiento en Cloud Run"
      roles       = ["roles/cloudsql.client", "roles/logging.logWriter"]
    }
    app-agente = {
      descripcion = "Agente de IA; solo lectura, sin permiso de aplicar"
      roles       = ["roles/viewer", "roles/logging.logWriter", local.rol_modelo_agente]
    }
    app-pruebas = {
      descripcion = "Instancias de prueba de rendimiento"
      roles       = ["roles/logging.logWriter", "roles/monitoring.metricWriter"]
    }
    # Solo identifica a Pub/Sub y Scheduler cuando llaman a la API (cambios
    # hechos a mano y drift cada hora). Ningún rol en el proyecto.
    app-eventos = {
      descripcion = "Pub/Sub y Scheduler hacia la API; sin permisos en GCP"
    }
    # Solo sirve archivos estáticos: no necesita leer ni escribir nada en GCP.
    # Existe para que Cloud Run no use la cuenta por defecto, que es editor.
    app-web = {
      descripcion = "Frontend en Cloud Run; sin acceso a datos"
      roles       = ["roles/logging.logWriter"]
    }
  }

  depends_on = [google_project_service.apis]
}

module "secretos" {
  source = "../../modules/secrets"

  project_id = var.project_id
  region     = var.region
  etiquetas  = local.etiquetas

  secretos = {
    contrasena-sql = {
      lectores  = [module.iam.miembros["app-api"]]
      llave_kms = module.kms.llaves["secretos"]
    }
    # La cadena de conexión completa de la API (usuario, contraseña, IP
    # privada y base). Terraform crea el contenedor vacío; el valor lo carga
    # scripts/base/preparar_base_api.sh, así que la contraseña nunca pasa por
    # el estado. Solo app-api la puede leer.
    conexion-base-api = {
      lectores  = [module.iam.miembros["app-api"]]
      llave_kms = module.kms.llaves["secretos"]
    }
    # Webhook de Slack (#cmp-drift) para que la API avise de cambios hechos a
    # mano, y token de GitHub (solo Actions de este repositorio) para lanzar
    # drift.yml. Terraform crea los contenedores vacíos; los valores se cargan
    # a mano (docs/despliegue.md, paso 7).
    slack-webhook-drift = {
      lectores  = [module.iam.miembros["app-api"]]
      llave_kms = module.kms.llaves["secretos"]
    }
    token-github-drift = {
      lectores  = [module.iam.miembros["app-api"]]
      llave_kms = module.kms.llaves["secretos"]
    }
  }

  # Como Cloud SQL: el secreto no puede crearse antes de que el agente de
  # Secret Manager tenga permiso sobre la llave. Sin esto Terraform los crea en
  # paralelo y el primer apply falla con "Permission denied on Cloud KMS".
  depends_on = [google_project_service.apis, module.kms]
}

module "sql" {
  source = "../../modules/sql"

  project_id  = var.project_id
  region      = var.region
  nombre      = "sql-${local.nombre}-01"
  red_privada = module.red.red_id
  llave_kms   = module.kms.llaves["sql"]
  etiquetas   = local.etiquetas

  # En dev la prueba de destruir y recrear necesita poder borrarla.
  proteger_contra_borrado = false

  # La base no puede crearse antes del peering de servicios privados ni antes
  # de que el agente de Cloud SQL pueda usar la llave.
  depends_on = [module.red, module.kms]
}

module "compute" {
  source = "../../modules/compute"

  project_id      = var.project_id
  zona            = var.zona
  subred          = module.red.subred_id
  cuenta_servicio = module.iam.cuentas["app-pruebas"]
  etiqueta_ssh    = module.firewall.etiqueta_ssh
  llave_kms       = module.kms.llaves["discos"]
  etiquetas       = local.etiquetas

  # Dos extremos: iperf3 mide entre un cliente y un servidor.
  instancias = {
    "vm-${local.nombre}-01" = {}
    "vm-${local.nombre}-02" = {}
  }

  depends_on = [module.kms]
}

module "logging" {
  source = "../../modules/logging"

  project_id    = var.project_id
  region        = var.region
  nombre_bucket = var.bucket_evidencia
  etiquetas     = local.etiquetas

  # En dev la retención no se bloquea: es irreversible y aquí solo estorbaría.
  bloquear_retencion = false

  # La API escribe la evidencia de sus decisiones (solo crear) y la relee para
  # verificar la cadena. Con EVIDENCIA_BUCKET apuntando a este bucket.
  escritores = { app-api = module.iam.miembros["app-api"] }
  lectores   = { app-api = module.iam.miembros["app-api"] }

  depends_on = [google_project_service.apis]
}

# Red de seguridad de gasto. El corte real es destruir el ambiente al terminar
# cada sesión; el presupuesto avisa cuando eso se olvida.
#
# Es opcional: sin cuenta de facturación ni correos no se crea, y el resto del
# ambiente se planea igual. Así no se rompe el plan de quien no tiene acceso a
# la cuenta de facturación.
module "costos" {
  source = "../../modules/costos"
  count  = var.cuenta_facturacion != null && length(var.correos_alertas_costo) > 0 ? 1 : 0

  providers = {
    google = google.facturacion
  }

  project_id         = var.project_id
  nombre             = local.nombre
  cuenta_facturacion = var.cuenta_facturacion
  monto_mensual      = var.presupuesto_mensual
  moneda             = var.moneda_facturacion
  correos            = var.correos_alertas_costo

  depends_on = [google_project_service.apis]
}

# --- Aplicaciones en Cloud Run ------------------------------------------------
#
# Terraform crea los servicios con una imagen de arranque; la imagen real la
# publica y la despliega el workflow de despliegue, y Terraform no la vuelve a
# tocar (ver modules/cloud_run). Los dos servicios son públicos: el acceso lo
# controla el login de la API (decisión 20 de docs/decisiones.md).

module "registro" {
  source = "../../modules/registro"

  project_id = var.project_id
  region     = var.region
  nombre     = "contenedores"
  etiquetas  = local.etiquetas

  depends_on = [google_project_service.apis]
}

module "web" {
  source = "../../modules/cloud_run"

  project_id              = var.project_id
  region                  = var.region
  nombre                  = "web-${local.nombre}"
  cuenta_servicio         = module.iam.cuentas["app-web"]
  etiquetas               = local.etiquetas
  publico                 = true
  proteger_contra_borrado = false
  memoria                 = "256Mi"

  depends_on = [google_project_service.apis]
}

# Identity Platform: el proveedor de identidad de la API (AUTH_MODO=jwks).
#
# Solo correo y contraseña, y sin registro público: los usuarios los da de alta
# un administrador con scripts/identidad/crear_usuarios.sh, que también les
# asigna su rol como claim personalizado. Si cualquiera pudiera registrarse,
# tendría cuenta aunque sin rol, y la API no le daría ningún permiso; aun así,
# no hay razón para abrir la puerta.
#
# Este recurso no se puede destruir de verdad: Identity Platform, una vez
# activado en un proyecto, no se apaga. Un destroy solo lo saca del estado.
resource "google_identity_platform_config" "este" {
  project = var.project_id

  sign_in {
    allow_duplicate_emails = false

    email {
      enabled           = true
      password_required = true
    }

    # Google crea este bloque al activar Identity Platform. Si no se declara,
    # cada plan quiere quitarlo y la verificación posterior al apply nunca
    # queda limpia. Se declara en vez de ignorarlo: así el drift avisa si
    # alguien activa el acceso por teléfono desde la consola.
    phone_number {
      enabled            = false
      test_phone_numbers = {}
    }
  }

  # Lo mismo: Google lo crea con estos valores. Sin inquilinos, un solo
  # directorio de usuarios para toda la plataforma.
  multi_tenant {
    allow_tenants = false
  }

  client {
    permissions {
      disabled_user_signup   = true
      disabled_user_deletion = true
    }
  }

  depends_on = [google_project_service.apis]
}

locals {
  # Los ID tokens de Identity Platform: emisor y audiencia por proyecto, y las
  # llaves públicas de Google para verificarlos.
  identidad = {
    jwks      = "https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com"
    emisor    = "https://securetoken.google.com/${var.project_id}"
    audiencia = var.project_id
  }

  # Mientras login_real sea false, la API sigue con los usuarios de
  # demostración. Se cambia a true cuando ya existen los usuarios y la llave
  # del navegador (ver docs/despliegue.md): si cambiara antes, nadie podría
  # entrar.
  #
  # tomap en los dos lados: una condición necesita el mismo tipo en ambos, y un
  # objeto con cuatro claves no es del mismo tipo que {}.
  autenticacion_api = var.login_real ? tomap({
    AUTH_MODO      = "jwks"
    AUTH_JWKS_URL  = local.identidad.jwks
    AUTH_EMISOR    = local.identidad.emisor
    AUTH_AUDIENCIA = local.identidad.audiencia
  }) : tomap({})
}

module "api" {
  source = "../../modules/cloud_run"

  project_id              = var.project_id
  region                  = var.region
  nombre                  = "api-${local.nombre}"
  cuenta_servicio         = module.iam.cuentas["app-api"]
  etiquetas               = local.etiquetas
  publico                 = true
  proteger_contra_borrado = false

  # Salida a la VPC: Cloud SQL solo tiene IP privada (CO-DB-01), así que la
  # API necesita entrar a la red para llegar a ella. Solo el tráfico a rangos
  # privados entra; el resto sale directo como antes.
  salida_vpc = {
    red    = module.red.red_id
    subred = module.red.subred_id
  }

  # DATABASE_URL se lee de Secret Manager, nunca como texto. Va detrás de
  # base_api porque el secreto necesita una versión antes de usarse: sin ella
  # la revisión nueva no arranca. Ver docs/despliegue.md, «Base de datos de
  # la API».
  variables_secretas = merge(
    var.base_api ? { DATABASE_URL = { secreto = module.secretos.secretos["conexion-base-api"] } } : {},
    var.avisos_slack ? { SLACK_WEBHOOK_DRIFT = { secreto = module.secretos.secretos["slack-webhook-drift"] } } : {},
    var.lanzar_drift ? { GITHUB_TOKEN_DRIFT = { secreto = module.secretos.secretos["token-github-drift"] } } : {},
  )

  # Una instancia siempre encendida. Con base de datos ya no hace falta para
  # no perder datos; se deja para que la demo no espere el arranque en frío
  # (y la comprobación de migraciones). Cuesta unos USD 5–10 al mes; puede
  # volver a 0 después de la entrega.
  min_instancias = 1
  variables_entorno = merge(local.autenticacion_api, {
    EVIDENCIA_BUCKET = module.logging.bucket
    # Las dos URLs del frontend: el navegador manda la que se abrió.
    ORIGENES_PERMITIDOS = join(",", module.web.urls)
    NIVEL_LOG           = "info"
    # Las cuentas del pipeline registran sus corridas con un ID token de
    # Google (Workload Identity Federation, sin llaves). Solo con rol Pipeline:
    # agregar registros, nunca decidir ni cambiar nada. Las crea
    # scripts/bootstrap/gcp_pipeline.sh, por eso no salen de module.iam.
    # app-eventos: Pub/Sub y Scheduler (modules/eventos).
    AUTH_SERVICIOS = join(",", [
      "ci-plan@${var.project_id}.iam.gserviceaccount.com=Pipeline",
      "ci-apply@${var.project_id}.iam.gserviceaccount.com=Pipeline",
      "${module.iam.cuentas["app-eventos"]}=Pipeline",
      # El agente registra su decisión con su propia cuenta y el rol Agente:
      # leer y registrar su opinión, nunca decidir. plan.yml obtiene el token
      # a través de ci-plan (ver google_service_account_iam_member más abajo).
      "${module.iam.cuentas["app-agente"]}=Agente",
    ])
    # A qué repositorio pedirle drift.yml; solo se usa con el token.
    GITHUB_REPOSITORIO = var.repositorio_github
  })

  depends_on = [google_project_service.apis]
}

# El agente corre en plan.yml, que entra a GCP como ci-plan. Para registrar su
# decisión en la API necesita un ID token de app-agente, la única cuenta a la
# que la API reconoce el rol Agente. Se le permite a ci-plan, una cuenta
# concreta, pedir ese token y nada más: OpenIdTokenCreator no da tokens de
# acceso a GCP ni deja actuar como app-agente frente a ningún servicio de
# Google, solo identificarse ante quien acepte su audiencia.
resource "google_service_account_iam_member" "ci_plan_token_agente" {
  service_account_id = "projects/${var.project_id}/serviceAccounts/${module.iam.cuentas["app-agente"]}"
  role               = "roles/iam.serviceAccountOpenIdTokenCreator"
  member             = "serviceAccount:ci-plan@${var.project_id}.iam.gserviceaccount.com"
}

# Cambios hechos a mano en GCP, entregados a la API en minutos, y el drift
# cada hora desde Cloud Scheduler (DEV-45). Ver modules/eventos.
module "eventos" {
  source = "../../modules/eventos"

  project_id        = var.project_id
  numero_proyecto   = data.google_project.este.number
  region            = var.region
  nombre            = local.nombre
  url_api           = module.api.url
  cuenta_invocadora = module.iam.cuentas["app-eventos"]
  llave_kms         = module.kms.llaves["eventos"]
  etiquetas         = local.etiquetas

  # Sin el token de GitHub en la API, cada llamada de Scheduler fallaría.
  programar_drift = var.lanzar_drift

  # El tópico cifrado necesita que el agente de Pub/Sub ya pueda usar la
  # llave, como pasó con los secretos.
  depends_on = [google_project_service.apis, module.kms]
}
