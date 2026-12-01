import { Icon } from '@/shared/ui'
import type { ClasificacionAgenteApi } from '@/shared/api'
import type { EstadoAnalisis } from '../hooks/useAnalisisAgente'
import type { Finding } from '../model'

const ACCIONES: Record<ClasificacionAgenteApi['accionSugerida'], string> = {
  proponer_pr: 'Proponer PR',
  escalar_jira: 'Escalar a Jira',
  ninguna: 'Ninguna (hay excepción)',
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

function Aviso({ children }: { children: string }) {
  return (
    <div className="agent-explain vacio">
      <span>
        <Icon name="agent" />
      </span>
      <div>
        <small>ANÁLISIS DEL AGENTE</small>
        <p>{children}</p>
      </div>
    </div>
  )
}

type AgentAnalysisProps = {
  finding: Finding
  analisis: EstadoAnalisis
}

/**
 * Lo que el agente dijo de este hallazgo, tomado de la decisión que registró
 * en la API. Si no dijo nada, se dice por qué: un texto de relleno se leería
 * como una opinión del agente que nunca dio.
 */
export function AgentAnalysis({ finding, analisis }: AgentAnalysisProps) {
  if (analisis.estado === 'sin_api') {
    // Solo el prototipo: la explicación viene con los datos de ejemplo.
    if (finding.explanation === undefined) return null
    return (
      <div className="agent-explain">
        <span>
          <Icon name="agent" />
        </span>
        <div>
          <small>EXPLICACIÓN DEL AGENTE · DATO DE EJEMPLO</small>
          <p>{finding.explanation.text}</p>
          <strong>
            Confianza: {finding.explanation.confidencePercent}% · {finding.explanation.engine}
          </strong>
        </div>
      </div>
    )
  }
  if (analisis.estado === 'cargando') return <Aviso>Consultando las decisiones del agente…</Aviso>
  if (analisis.estado === 'error') {
    return <Aviso>{`No se pudieron cargar las decisiones del agente: ${analisis.mensaje}`}</Aviso>
  }

  const encontrado = analisis.buscar(finding)
  if (encontrado === null) {
    return (
      <Aviso>
        {finding.origin === 'Plan'
          ? 'El agente no ha registrado un análisis de este hallazgo. Corre cuando la compuerta bloquea un pull request.'
          : `El agente solo analiza los planes que la compuerta bloquea; los hallazgos de origen «${finding.origin}» no pasan por él.`}
      </Aviso>
    )
  }

  const { clasificacion, decision } = encontrado
  const confianza = Math.max(0, Math.min(100, clasificacion.confianza))

  return (
    <div className="agent-analisis">
      <div className="agent-analisis-head">
        <span className="agent-analisis-icono">
          <Icon name="agent" />
        </span>
        <div>
          <small>ANÁLISIS DEL AGENTE</small>
          <strong>
            {fecha(decision.fecha)} · commit <code>{decision.commit.slice(0, 8)}</code>
          </strong>
        </div>
      </div>
      <div className="agent-analisis-cifras">
        <span>
          <small>PRIORIDAD</small>
          <b className={`prioridad p${clasificacion.prioridad}`} title="1 es atender ya">
            P{clasificacion.prioridad}
          </b>
        </span>
        <span>
          <small>ACCIÓN SUGERIDA</small>
          <strong>{ACCIONES[clasificacion.accionSugerida]}</strong>
        </span>
        <span>
          <small>CONFIANZA</small>
          <span className="confianza">
            <i>
              <b style={{ width: `${confianza}%` }} />
            </i>
            {clasificacion.confianza}%
          </span>
        </span>
      </div>
      <div className="agent-analisis-texto">
        <small>QUÉ PASA</small>
        <p>{clasificacion.explicacion}</p>
        <small>CÓMO CORREGIRLO</small>
        <p>{clasificacion.remediacion}</p>
      </div>
      <p className="agent-analisis-pie">
        {decision.modelo ?? 'Sin modelo'} · el agente explica y prioriza; el veredicto lo dio la
        compuerta.
      </p>
    </div>
  )
}
