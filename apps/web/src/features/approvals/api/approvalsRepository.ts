import type { ExcepcionApi } from '@/shared/api'
import { approvalRequests } from '../data/approvals.fixture'
import type { ApprovalRequest } from '../model'

export const approvalsRepository = {
  getPendingRequests: (): ApprovalRequest[] => approvalRequests,
}

const fecha = new Intl.DateTimeFormat('es-MX', { dateStyle: 'medium' })

/**
 * Una excepción pendiente vista como solicitud de aprobación.
 *
 * Con API, lo que espera una decisión humana son las excepciones: aceptar un
 * incumplimiento por un tiempo acotado. Los cambios de producción por Slack
 * (DEV-49) no existen todavía.
 */
export function solicitudDeExcepcion(e: ExcepcionApi): ApprovalRequest {
  const dias = e.diasRestantes
  return {
    id: e.id,
    folio: e.codigo,
    severity: e.severidad,
    environment: e.ambiente,
    title: `Excepción a ${e.control} · ${e.controlNombre}`,
    resource: e.recurso,
    riskLabel: 'QUÉ SE ACEPTA',
    risk:
      `${e.marco}. Mientras esté activa, ${e.hallazgosAfectados} ` +
      `${e.hallazgosAfectados === 1 ? 'hallazgo abierto queda cubierto' : 'hallazgos abiertos quedan cubiertos'}` +
      (e.planRemediacion ? `. Plan: ${e.planRemediacion}` : '. Sin plan de remediación.'),
    rationaleLabel: 'JUSTIFICACIÓN DE QUIEN SOLICITA',
    rationale: e.justificacion,
    requestedAgoLabel: `el ${fecha.format(new Date(e.solicitadaEn))}`,
    expiresInLabel:
      dias === null ? `vence el ${e.venceEl}` : `vence en ${dias} ${dias === 1 ? 'día' : 'días'}`,
    channels: `Pidió ${e.solicitadaPor} · a ${e.aprobadorSolicitado}`,
  }
}
