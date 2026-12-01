import { severityTone, type Severity, type Tone } from '@/shared/model'
import { Badge, Card } from '@/shared/ui'
import type { Clasificacion, Decision } from '../model'

const ESTADOS: Record<Decision['estado'], { texto: string; tono: Tone }> = {
  analizado: { texto: 'Analizado', tono: 'success' },
  sin_violaciones: { texto: 'Sin violaciones', tono: 'success' },
  sin_analisis: { texto: 'Sin análisis', tono: 'warning' },
  error_agente: { texto: 'Agente no disponible', tono: 'critical' },
}

const VEREDICTOS: Record<Decision['resultadoCompuerta'], { texto: string; tono: Tone }> = {
  conforme: { texto: 'Compuerta: conforme', tono: 'success' },
  bloqueado: { texto: 'Compuerta: bloqueado', tono: 'critical' },
  error: { texto: 'Compuerta: error', tono: 'warning' },
}

const ACCIONES: Record<Clasificacion['accionSugerida'], string> = {
  proponer_pr: 'Proponer PR',
  escalar_jira: 'Escalar a Jira',
  ninguna: 'Ninguna (hay excepción)',
}

const SEVERIDADES: readonly string[] = ['Crítica', 'Alta', 'Media', 'Baja']

/** La severidad llega como texto libre del contrato; fuera del catálogo va neutra. */
function tonoSeveridad(severidad: string): Tone {
  return SEVERIDADES.includes(severidad) ? severityTone(severidad as Severity) : 'neutral'
}

const FORMATO_FECHA = new Intl.DateTimeFormat('es-MX', {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
})

function fecha(iso: string): string {
  const valor = new Date(iso)
  return Number.isNaN(valor.getTime()) ? iso : FORMATO_FECHA.format(valor)
}

/** «consultar_control ×4» en vez de la misma herramienta cuatro veces. */
function herramientas(usadas: string[]): string {
  if (usadas.length === 0) return 'Ninguna'
  const cuenta = new Map<string, number>()
  for (const nombre of usadas) cuenta.set(nombre, (cuenta.get(nombre) ?? 0) + 1)
  return [...cuenta].map(([nombre, veces]) => (veces > 1 ? `${nombre} ×${veces}` : nombre)).join(' · ')
}

function titulo(decision: Decision): string {
  const total = decision.clasificaciones.length
  if (decision.estado === 'analizado') {
    return `${total} ${total === 1 ? 'violación explicada' : 'violaciones explicadas'}`
  }
  if (decision.estado === 'sin_violaciones') return 'Plan conforme, nada que explicar'
  if (decision.estado === 'error_agente') return 'El agente no pudo clasificar'
  return 'La compuerta no dejó nada que analizar'
}

function ClasificacionItem({ item, abierta }: { item: Clasificacion; abierta: boolean }) {
  return (
    <details className="clasificacion" open={abierta}>
      <summary>
        <span className={`prioridad p${item.prioridad}`} title="Prioridad: 1 es atender ya">
          P{item.prioridad}
        </span>
        <span className="clasificacion-que">
          <strong>
            {item.control} <span className="clasificacion-id">· {item.violacion}</span>
          </strong>
          <code>{item.recurso ?? 'Sin recurso identificado'}</code>
        </span>
        <Badge tone={tonoSeveridad(item.severidad)}>{item.severidad}</Badge>
        <span className="clasificacion-accion">{ACCIONES[item.accionSugerida]}</span>
        <span className="confianza" title="Qué tan seguro está el agente de su explicación">
          <i>
            <b style={{ width: `${Math.max(0, Math.min(100, item.confianza))}%` }} />
          </i>
          {item.confianza}%
        </span>
      </summary>
      <div className="clasificacion-detalle">
        <div>
          <small>QUÉ PASA</small>
          <p>{item.explicacion}</p>
        </div>
        <div>
          <small>CÓMO CORREGIRLO</small>
          <p>{item.remediacion}</p>
        </div>
      </div>
    </details>
  )
}

type DecisionCardProps = {
  decision: Decision
  /** Abre la primera clasificación: la decisión más reciente se lee sin hacer clic. */
  destacada?: boolean
  /**
   * Muestra solo el encabezado hasta que se despliega. Un pull request
   * bloqueado se analiza en cada corrida: las anteriores casi repiten a la
   * última y, abiertas, la entierran.
   */
  plegada?: boolean
}

export function DecisionCard({ decision, destacada = false, plegada = false }: DecisionCardProps) {
  const estado = ESTADOS[decision.estado]
  const veredicto = VEREDICTOS[decision.resultadoCompuerta]
  const ordenadas = [...decision.clasificaciones].sort(
    (a, b) => a.prioridad - b.prioridad || a.violacion.localeCompare(b.violacion),
  )

  const encabezado = (
      <div className="decision-head">
        <div>
          <h2>{titulo(decision)}</h2>
          <p>
            {fecha(decision.fecha)} · {decision.origen} en {decision.ambiente} · commit{' '}
            <code>{decision.commit.slice(0, 8)}</code>
          </p>
        </div>
        <div className="card-aside">
          <Badge tone={veredicto.tono}>{veredicto.texto}</Badge>
          <Badge tone={estado.tono}>{estado.texto}</Badge>
        </div>
      </div>
  )

  const cuerpo = (
    <>
      {decision.resumen && <p className="decision-resumen">{decision.resumen}</p>}
      {decision.error && <p className="decision-error">Motivo: {decision.error}</p>}

      {ordenadas.length > 0 && (
        <div className="clasificaciones">
          {ordenadas.map((item, indice) => (
            <ClasificacionItem key={item.violacion} item={item} abierta={destacada && indice === 0} />
          ))}
        </div>
      )}

      <dl className="decision-meta">
        <div>
          <dt>Herramientas consultadas</dt>
          <dd>{herramientas(decision.herramientasUsadas)}</dd>
        </div>
        <div>
          <dt>Modelo</dt>
          <dd>
            {decision.modelo ?? 'Sin modelo'} · prompt {decision.versionPrompt}
          </dd>
        </div>
        <div>
          <dt>Correcciones del código al modelo</dt>
          <dd>
            {decision.ajustes.length === 0 ? (
              'Ninguna: la respuesta ya cumplía los límites'
            ) : (
              <ul>
                {decision.ajustes.map((ajuste) => (
                  <li key={ajuste}>{ajuste}</li>
                ))}
              </ul>
            )}
          </dd>
        </div>
        <div>
          <dt>Huella de las entradas</dt>
          <dd>
            <code title={decision.hashEntradas}>{decision.hashEntradas.slice(0, 23)}…</code>
          </dd>
        </div>
      </dl>
    </>
  )

  if (plegada) {
    return (
      <details className="card decision decision-plegada">
        <summary>{encabezado}</summary>
        {cuerpo}
      </details>
    )
  }

  return (
    <Card className="decision">
      {encabezado}
      {cuerpo}
    </Card>
  )
}
