import type { Environment } from '@/shared/model'

export type EvidenceEntry = {
  id: string
  description: string
  dateLabel: string
  /** Integrity hash stored with the artefact. */
  hash: string
  source: string
}

export type EvidenceCoverage = {
  periodLabel: string
  completed: number
  pending: number
  invalid: number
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
