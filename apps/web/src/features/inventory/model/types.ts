import type { Environment, Tone } from '@/shared/model'
import type { Tag } from '@/shared/ui'

/**
 * Las cinco etiquetas obligatorias, en el orden en que se muestran.
 *
 * Las claves van sin acentos porque GCP solo admite minúsculas, números,
 * guiones y guiones bajos en las claves de etiqueta: `dueño` sería inválido.
 * Esta lista es la misma que exige la política CO-TAG-01 y que validan los
 * módulos de Terraform, así que un cambio aquí debe acompañar a uno allá.
 */
export const MANDATORY_TAG_KEYS = [
  'duenio',
  'ambiente',
  'clasificacion_datos',
  'centro_costos',
  'marco_aplicable',
] as const

export type MandatoryTagKey = (typeof MANDATORY_TAG_KEYS)[number]

/** Valores declarados en un recurso; la clave ausente es un incumplimiento. */
export type TagValues = Partial<Record<MandatoryTagKey, string>>

/**
 * Convierte los valores en etiquetas para la tabla. Una clave sin valor se
 * marca como faltante en vez de omitirse, que es lo que hace visible el
 * hallazgo de CO-TAG-01.
 */
export function tagsFromValues(values: TagValues): Tag[] {
  return MANDATORY_TAG_KEYS.map((key) => {
    const value = values[key]
    return value === undefined
      ? { text: `+ ${key}`, missing: true }
      : { text: `${key}:${value}` }
  })
}

export type ComplianceState = 'Conforme' | 'Advertencia' | 'No conforme' | 'Sin etiqueta'

const COMPLIANCE_TONES: Record<ComplianceState, Tone> = {
  Conforme: 'success',
  Advertencia: 'warning',
  'No conforme': 'critical',
  'Sin etiqueta': 'critical',
}

export function complianceTone(state: ComplianceState): Tone {
  return COMPLIANCE_TONES[state]
}

export type Resource = {
  /** Dirección en Terraform; única, así que identifica la fila. */
  address: string
  name: string
  /** Tipo de recurso de Terraform, por ejemplo `google_compute_instance`. */
  type: string
  module: string
  /** Región, zona o ubicación; null si el tipo no la tiene. */
  location: string | null
  environment: Environment
  state: ComplianceState
  /** Mandatory tags, with the absent ones flagged. */
  tags: Tag[]
}

/** Un módulo aprobado de `infra/modules`. */
export type TerraformModule = {
  /** El nombre de la carpeta, que es también el `modulo` de cada recurso. */
  name: string
  description: string
  icon: 'inventory' | 'shield' | 'cloud' | 'lock'
  /** Verdadero si no es una carpeta de `infra/modules` (por ejemplo «raíz»). */
  ajeno?: boolean
}

export type InventorySummary = {
  label: string
  value: string
  footnote: string
  /** Draws the footnote as a warning. */
  alert?: boolean
}

/** De qué corrida del pipeline salió el inventario que se muestra. */
export type InventoryPhoto = {
  environment: Environment
  /** `drift`, `apply` o `manual`. */
  origin: string
  commit: string
  /** La corrida de GitHub Actions que leyó el estado. */
  url: string
  takenAt: string
  total: number
}

/** La red del ambiente, tal como la declara el código de Terraform. */
export type NetworkTopology = {
  environment: Environment
  region: string
  /** Por dónde sale el tráfico de la subred privada. */
  egress: { name: string; detail: string }
  vpc: {
    name: string
    subnet: { name: string; cidr: string }
    /** Lo que vive dentro de la subred. */
    workloads: { name: string; detail: string }[]
    /** Servicios administrados alcanzables solo desde la VPC. */
    services: string[]
  }
  /** Por dónde entra la administración. */
  admin: { name: string; detail: string }
}
