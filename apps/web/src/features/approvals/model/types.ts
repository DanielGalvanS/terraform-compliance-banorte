import type { Environment, Severity } from '@/shared/model'

export type ApprovalRequest = {
  /** Con API, el id de la excepción; en el prototipo, un número de ejemplo. */
  id: string
  /** Lo que se muestra como folio: EXC-1050 o APR-881. */
  folio: string
  severity: Severity
  environment: Environment
  title: string
  resource: string
  riskLabel: string
  /** What applying the change implies operationally. */
  risk: string
  rationaleLabel: string
  /** Why it is being requested. */
  rationale: string
  requestedAgoLabel: string
  expiresInLabel: string
  /** Who asked, or where the request was broadcast. */
  channels: string
}

export type Decision = 'Aprobada' | 'Rechazada'
