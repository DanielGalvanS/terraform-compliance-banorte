import type { EjecucionApi } from '@/shared/api'
import type { Tone } from '@/shared/model'

/** Una corrida del pipeline tal como la guarda la API. */
export type Ejecucion = EjecucionApi

export const TIPOS: Record<Ejecucion['tipo'], string> = {
  plan: 'Plan y veredicto',
  apply: 'Aplicar cambios',
  despliegue: 'Desplegar aplicaciones',
  drift: 'Drift',
}

/**
 * Cómo se lee cada resultado. El `Record` es deliberado: si la API añade un
 * resultado, esto deja de compilar y alguien decide su texto y su color.
 */
export const RESULTADOS: Record<Ejecucion['resultado'], { texto: string; tono: Tone }> = {
  conforme: { texto: 'Conforme', tono: 'success' },
  bloqueado: { texto: 'Bloqueado', tono: 'critical' },
  error: { texto: 'Error del evaluador', tono: 'warning' },
  aplicado: { texto: 'Aplicado', tono: 'success' },
  desplegado: { texto: 'Desplegado', tono: 'success' },
  fallido: { texto: 'Fallido', tono: 'critical' },
  rechazado: { texto: 'Rechazado', tono: 'warning' },
  cancelado: { texto: 'Cancelado', tono: 'neutral' },
  sin_drift: { texto: 'Sin drift', tono: 'success' },
  drift: { texto: 'Drift', tono: 'critical' },
}

const FORMATO_FECHA = new Intl.DateTimeFormat('es-MX', {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
})

export function fechaLegible(iso: string): string {
  const valor = new Date(iso)
  return Number.isNaN(valor.getTime()) ? iso : FORMATO_FECHA.format(valor)
}

/** «Plan y veredicto · PR #35», o solo el tipo si la corrida no viene de un PR. */
export function tituloDe(ejecucion: Ejecucion): string {
  const tipo = TIPOS[ejecucion.tipo]
  return ejecucion.pullRequest === null ? tipo : `${tipo} · PR #${ejecucion.pullRequest}`
}
