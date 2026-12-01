import type {
  DecisionAgenteApi,
  EjecucionApi,
  HallazgoApi,
  RespuestaEvidencia,
  RespuestaResumen,
} from '@/shared/api'
import type { FindingsTrend, FrameworkScore, Kpi } from '../model'

/** Una de las consultas del tablero: llegó, o falló y se dice por qué. */
export type Parte<T> = { ok: true; dato: T } | { ok: false; mensaje: string }

export type DatosTablero = {
  resumen: Parte<RespuestaResumen>
  hallazgos: Parte<HallazgoApi[]>
  ejecuciones: Parte<EjecucionApi[]>
  decisiones: Parte<DecisionAgenteApi[]>
  evidencia: Parte<RespuestaEvidencia>
}

const NO_DISPONIBLE = 'No se pudo consultar'

function plural(n: number, uno: string, varios: string): string {
  return `${n} ${n === 1 ? uno : varios}`
}

/** Tarjeta de una consulta que falló: sin cifra, y diciéndolo. */
function sinDato(base: Pick<Kpi, 'id' | 'label' | 'icon'>): Kpi {
  return { ...base, value: null, footnote: NO_DISPONIBLE }
}

/**
 * Las tarjetas de portada. Cada cifra sale de una consulta a la API; si esa
 * consulta falló, la tarjeta lo dice en vez de mostrar un número de relleno.
 */
export function kpis(datos: DatosTablero): Kpi[] {
  const { resumen, hallazgos, ejecuciones, decisiones, evidencia } = datos

  // El desglose por severidad cuenta solo los hallazgos abiertos, igual que
  // la cifra grande. `porSeveridad` del resumen cuenta todos, cerrados
  // incluidos: con duplicados ya cerrados la tarjeta decía «6» y debajo «12».
  // Se calcula de la lista de hallazgos; si esa consulta falló, no se muestra
  // un desglose que no cuadre.
  const abiertosPorSeveridad = (severidad: string) =>
    hallazgos.ok
      ? hallazgos.dato.filter((h) => h.estado === 'Abierto' && h.severidad === severidad).length
      : null
  const criticos = abiertosPorSeveridad('Crítica')
  const altos = abiertosPorSeveridad('Alta')
  const medios = abiertosPorSeveridad('Media')

  const baseAbiertos = { id: 'open-findings', label: 'Hallazgos abiertos', icon: 'findings' } as const
  const abiertos: Kpi = resumen.ok
    ? {
        ...baseAbiertos,
        featured: true,
        value: String(resumen.dato.hallazgosAbiertos),
        ...(criticos !== null && altos !== null && medios !== null
          ? { severityBreakdown: { critical: criticos, high: altos, medium: medios } }
          : {}),
      }
    : { ...sinDato(baseAbiertos), featured: true }

  const baseCorridas = { id: 'pipeline-runs', label: 'Corridas del pipeline', icon: 'pipeline' } as const
  const corridas: Kpi = ejecuciones.ok
    ? {
        ...baseCorridas,
        value: String(ejecuciones.dato.length),
        footnote: `${plural(
          ejecuciones.dato.filter((e) => e.tipo === 'plan' && e.resultado === 'bloqueado').length,
          'plan bloqueado',
          'planes bloqueados',
        )} por la compuerta`,
      }
    : sinDato(baseCorridas)

  const baseAgente = { id: 'agent-decisions', label: 'Decisiones del agente', icon: 'agent' } as const
  const agente: Kpi = decisiones.ok
    ? {
        ...baseAgente,
        value: String(decisiones.dato.length),
        // De la corrida más reciente, como en la pantalla del agente: un PR
        // bloqueado se analiza en cada corrida y sumar todas repite las mismas.
        footnote: `${plural(
          decisiones.dato[0]?.clasificaciones.length ?? 0,
          'violación',
          'violaciones',
        )} en la última corrida`,
      }
    : sinDato(baseAgente)

  const baseRegistro = { id: 'evidence-events', label: 'Eventos de evidencia', icon: 'evidence' } as const
  const registro: Kpi = evidencia.ok
    ? {
        ...baseRegistro,
        value: String(evidencia.dato.eventos.length),
        footnote: evidencia.dato.integra ? 'Cadena de hashes íntegra' : 'Cadena de hashes alterada',
      }
    : sinDato(baseRegistro)

  // Los cambios hechos a mano llegan por el registro de auditoría de GCP y la
  // API los guarda como hallazgos de origen «Evento».
  const baseFuera = { id: 'unmanaged', label: 'Cambios fuera de Terraform', icon: 'inventory' } as const
  const fuera = hallazgos.ok ? hallazgos.dato.filter((h) => h.origen === 'Evento') : []
  const aMano: Kpi = hallazgos.ok
    ? {
        ...baseFuera,
        value: String(fuera.length),
        footnote: `${plural(
          fuera.filter((h) => h.estado === 'Abierto' || h.estado === 'En remediación').length,
          'abierto',
          'abiertos',
        )} · por registro de auditoría`,
      }
    : sinDato(baseFuera)

  return [abiertos, corridas, agente, registro, aMano]
}

export function coberturaComoGrafico(resumen: RespuestaResumen): FrameworkScore[] {
  return resumen.coberturaPorMarco.map((cobertura) => ({
    framework: cobertura.marco,
    score: cobertura.porcentaje,
  }))
}

/** Días que cubre la tendencia, contando hoy. */
export const DIAS_TENDENCIA = 14

const MS_POR_DIA = 86_400_000

/** yyyy-mm-dd en la zona de quien mira: un hallazgo de anoche cuenta como de ayer. */
function diaLocal(fecha: Date): string {
  const mes = String(fecha.getMonth() + 1).padStart(2, '0')
  const dia = String(fecha.getDate()).padStart(2, '0')
  return `${fecha.getFullYear()}-${mes}-${dia}`
}

/**
 * Hallazgos detectados por día en la ventana, a partir de la fecha real de
 * cada hallazgo. No hay historia de «abiertos por día»: la API guarda cuándo
 * se detectó cada uno, no cuándo se cerró, así que eso es lo que se dibuja.
 */
export function tendencia(hallazgos: HallazgoApi[], hoy: Date = new Date()): FindingsTrend {
  const dias = Array.from(
    { length: DIAS_TENDENCIA },
    (_, i) => new Date(hoy.getTime() - (DIAS_TENDENCIA - 1 - i) * MS_POR_DIA),
  )
  const indice = new Map(dias.map((dia, i) => [diaLocal(dia), i]))
  const points = dias.map(() => 0)
  for (const hallazgo of hallazgos) {
    const fecha = new Date(hallazgo.detectadoEn)
    if (Number.isNaN(fecha.getTime())) continue
    const i = indice.get(diaLocal(fecha))
    if (i !== undefined) points[i] = (points[i] ?? 0) + 1
  }
  const corto = (dia: Date) => dia.toLocaleDateString('es-MX', { day: 'numeric', month: 'short' })
  const mitad = Math.floor(DIAS_TENDENCIA / 2)
  return {
    points,
    labels: {
      0: corto(dias[0]!),
      [mitad]: corto(dias[mitad]!),
      [DIAS_TENDENCIA - 1]: 'Hoy',
    },
    total: points.reduce((suma, n) => suma + n, 0),
  }
}
