import type { Environment, Severity } from '@/shared/model'

export type FindingOrigin = 'Plan' | 'Drift' | 'Evento' | 'Auditoría'

export type FindingState = 'Abierto' | 'En remediación' | 'Excepción' | 'Cerrado'

/** The control a finding violates, plus its equivalents in other frameworks. */
export type ViolatedControl = {
  code: string
  statement: string
  equivalents: string[]
}

export type AgentExplanation = {
  text: string
  confidencePercent: number
  /** Engines that produced the verdict, e.g. OPA + Checkov. */
  engine: string
}

/** Proposed Terraform change, as removed and added lines. */
export type RemediationDiff = {
  removed: string[]
  added: string[]
}

export type Finding = {
  id: string
  severity: Severity
  title: string
  resource: string
  /**
   * Control del catálogo interno que detectó el hallazgo, por ejemplo
   * `CO-NET-01`. Es opcional: un hallazgo de auditoría puede no venir de
   * ninguna política codificada, y fingir lo contrario ocultaría ese hueco.
   */
  catalogControl?: string
  framework: string
  control: string
  origin: FindingOrigin
  environment: Environment
  state: FindingState
  detectedAtLabel: string
  /**
   * Lo que la columna «Control / marco» muestra bajo el control. Solo lo pone
   * el mapeo de la API; los datos de ejemplo usan marco y número.
   */
  controlNote?: string
  /** La excepción vigente que lo cubre, si la hay. Mientras exista, el estado no se cambia a mano. */
  exception?: { code: string; expiresOn: string }
  violatedControl: ViolatedControl
  /** Terraform excerpt that proves the finding. */
  evidence: string
  /**
   * Explicación y remediación que acompañan a los datos de ejemplo. Un
   * hallazgo de la API no las trae: su análisis sale de las decisiones del
   * agente (`useAnalisisAgente`), y si no hay ninguna, la pantalla lo dice.
   */
  explanation?: AgentExplanation
  remediation?: RemediationDiff
}

export type SeverityCount = {
  severity: Severity
  count: number
}

export type FindingsSummary = {
  counts: SeverityCount[]
  totalLabel: string
}
