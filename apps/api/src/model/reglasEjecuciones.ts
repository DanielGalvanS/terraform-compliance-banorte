import type { NuevaEjecucion, ResultadoEjecucion, TipoEjecucion } from './esquemas.ts'

/**
 * Qué resultado admite cada tipo de corrida. Un apply no puede salir
 * «conforme» ni un drift «aplicado»: si llega así, el pipeline mandó algo mal
 * y es mejor rechazarlo que guardar un historial incoherente.
 */
export const RESULTADOS_POR_TIPO: Record<TipoEjecucion, readonly ResultadoEjecucion[]> = {
  // El veredicto de la compuerta, tal cual.
  plan: ['conforme', 'bloqueado', 'error'],
  // `bloqueado`: no llegó a aprobación porque la compuerta lo paró.
  apply: ['aplicado', 'bloqueado', 'fallido', 'rechazado', 'cancelado'],
  despliegue: ['desplegado', 'fallido', 'rechazado', 'cancelado'],
  drift: ['sin_drift', 'drift', 'error'],
}

export type Motivo = { campo: string; mensaje: string }

export function validarEjecucion(e: NuevaEjecucion): Motivo[] {
  const motivos: Motivo[] = []
  if (!RESULTADOS_POR_TIPO[e.tipo].includes(e.resultado)) {
    motivos.push({
      campo: 'resultado',
      mensaje: `Un ${e.tipo} no puede terminar en «${e.resultado}»: admite ${RESULTADOS_POR_TIPO[e.tipo].join(', ')}`,
    })
  }
  // Solo apply y despliegue pasan por el environment: en lo demás no hay a
  // quién atribuir una aprobación, y guardarla confundiría al auditor.
  if (e.aprobadaPor !== null && e.tipo !== 'apply' && e.tipo !== 'despliegue') {
    motivos.push({ campo: 'aprobadaPor', mensaje: `Un ${e.tipo} no pasa por aprobación humana` })
  }
  if (e.resultado === 'aplicado' && e.huellaPlan === null) {
    motivos.push({ campo: 'huellaPlan', mensaje: 'Un apply aplicado lleva la huella del plan aprobado' })
  }
  return motivos
}
