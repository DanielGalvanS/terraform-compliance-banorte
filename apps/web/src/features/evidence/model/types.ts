import type { Environment } from '@/shared/model'

/** A qué se refiere el evento; agrupa los tipos de la API para el resumen. */
export type EvidenceKind = 'agente' | 'excepcion' | 'hallazgo' | 'otro'

export type EvidenceEntry = {
  id: string
  kind: EvidenceKind
  description: string
  dateLabel: string
  /** Integrity hash stored with the artefact. */
  hash: string
  source: string
}

export type ReportOptions = {
  frameworks: string[]
  environments: Environment[]
}

export type ExportFormat = {
  id: 'csv' | 'json'
  title: string
  description: string
}
