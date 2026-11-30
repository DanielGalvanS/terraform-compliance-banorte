# Módulo `cloud_run`

Un servicio de Cloud Run. Se usa una vez por aplicación: la API, el frontend
y, más adelante, el agente para el drift.

## Decisiones

- **Cuenta de servicio obligatoria, y nunca la de Compute Engine.** Sin cuenta,
  Cloud Run usa la de Compute Engine por defecto, que trae **rol de editor
  sobre el proyecto entero**. Una validación rechaza esa cuenta por nombre.
- **Terraform crea el servicio; el despliegue cambia la imagen.** El servicio
  nace con `imagen_inicial` (por defecto, la imagen de ejemplo de Google) y
  `lifecycle.ignore_changes` deja la imagen en manos de `gcloud run deploy`.
  Si Terraform la vigilara, cada plan querría volver a la imagen inicial.
- **Cero instancias sin tráfico y CPU solo por petición.** Sin uso, el servicio
  no cobra CPU ni memoria.
- **Una instancia por defecto.** La API guarda sus datos en memoria mientras no
  tenga base: con dos instancias, cada una vería datos distintos. Y como baja a
  cero sin tráfico, al volver arranca otra vez con los datos de ejemplo.
- **Privado por defecto.** `publico = true` da `roles/run.invoker` a
  `allUsers` y nada más (decisión 20 de `docs/decisiones.md`).
- **Sin secretos en `variables_entorno`.** Lo que sea secreto va en
  `variables_secretas`: Cloud Run lee el valor de Secret Manager al arrancar,
  con la cuenta del servicio. El valor no pasa por Terraform ni por su estado.
  Una variable no puede estar en las dos listas.
- **Salida a la VPC solo si se pide.** Con `salida_vpc`, el servicio entra a
  la red con *Direct VPC egress* para llegar a lo que solo tiene IP privada
  (Cloud SQL). Solo el tráfico a rangos privados pasa por la VPC; el resto
  sale directo, como sin ella. No hace falta un conector de VPC.

## Uso

```hcl
module "api" {
  source = "../../modules/cloud_run"

  project_id      = var.project_id
  region          = var.region
  nombre          = "api-mdc-dev"
  cuenta_servicio = module.iam.cuentas["app-api"]
  etiquetas       = local.etiquetas
  publico         = true

  variables_entorno = {
    EVIDENCIA_BUCKET = module.logging.bucket
  }

  # Para llegar a Cloud SQL por IP privada.
  salida_vpc = {
    red    = module.red.red_id
    subred = module.red.subred_id
  }

  # El valor sale del secreto; la cuenta del servicio debe poder leerlo.
  variables_secretas = {
    DATABASE_URL = { secreto = module.secretos.secretos["conexion-base-api"] }
  }
}
```

## Pruebas

```bash
terraform -chdir=infra/modules/cloud_run init -backend=false
terraform -chdir=infra/modules/cloud_run test
```
