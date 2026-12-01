import type { NetworkTopology, TerraformModule } from './types'

/**
 * Lo que sigue describe el código de Terraform de `main`, no el estado en vivo
 * de GCP: son los módulos de `infra/modules` y la red que compone
 * `infra/environments/dev/main.tf`. Si el código cambia, esto cambia con él
 * (docs/arquitectura.md, «El mini data center»).
 */

export const ALL_MODULES = 'Todos'

/** Los doce módulos aprobados, en el orden en que dev los compone. */
export const MODULOS: TerraformModule[] = [
  { name: 'network', description: 'VPC, subred privada, Cloud Router y Cloud NAT', icon: 'inventory' },
  { name: 'firewall', description: 'Denegación por defecto y SSH solo por IAP', icon: 'shield' },
  { name: 'kms', description: 'Llavero y llaves CMEK con rotación', icon: 'lock' },
  { name: 'iam', description: 'Cuentas de servicio con permisos acotados', icon: 'shield' },
  { name: 'secrets', description: 'Contenedores de Secret Manager', icon: 'lock' },
  { name: 'sql', description: 'Cloud SQL con IP privada, CMEK y respaldos', icon: 'cloud' },
  { name: 'compute', description: 'Instancias sin IP pública, por IAP', icon: 'inventory' },
  { name: 'logging', description: 'Auditoría con destino inmutable', icon: 'inventory' },
  { name: 'costos', description: 'Presupuesto y avisos de gasto', icon: 'inventory' },
  { name: 'registro', description: 'Artifact Registry para las imágenes', icon: 'inventory' },
  { name: 'cloud_run', description: 'Servicios de la API y del frontend', icon: 'cloud' },
  { name: 'eventos', description: 'Cambios a mano por Pub/Sub y drift horario', icon: 'inventory' },
]

export const TOPOLOGIA_DEV: NetworkTopology = {
  environment: 'Dev',
  region: 'us-central1',
  egress: { name: 'Cloud NAT', detail: 'Solo salida' },
  vpc: {
    name: 'mdc-dev',
    subnet: { name: 'mdc-dev-privada', cidr: '10.10.1.0/24' },
    workloads: [
      { name: 'vm-mdc-dev-01', detail: 'Sin IP pública' },
      { name: 'vm-mdc-dev-02', detail: 'Sin IP pública' },
    ],
    services: ['Cloud SQL · IP privada, CMEK', 'API en Cloud Run · salida a la VPC'],
  },
  admin: { name: 'IAP', detail: 'SSH · 35.235.240.0/20' },
}
