import { Button, Card, FuenteDeDatos, PageTitle, StatCard } from '@/shared/ui'
import { useDecisiones } from '../hooks/useDecisiones'
import { LIMITES, PERMISOS, type Decision } from '../model'
import { DecisionCard } from './DecisionCard'
import { LimitsCard } from './LimitsCard'
import { PermissionsCard } from './PermissionsCard'

/**
 * Las cifras de violaciones y confianza son de la corrida más reciente. Un
 * pull request bloqueado se vuelve a analizar en cada corrida: sumar todas
 * contaría tres veces las mismas cuatro violaciones.
 */
function resumen(decisiones: Decision[]) {
  const ultima = decisiones[0]?.clasificaciones ?? []
  const confianza =
    ultima.length === 0
      ? null
      : Math.round(ultima.reduce((suma, c) => suma + c.confianza, 0) / ultima.length)
  return {
    decisiones: decisiones.length,
    violaciones: ultima.length,
    urgentes: ultima.filter((c) => c.prioridad === 1).length,
    confianza,
    ajustes: decisiones.reduce((suma, d) => suma + d.ajustes.length, 0),
  }
}

export function AgentPage() {
  const carga = useDecisiones()

  const titulo = (
    <PageTitle
      eyebrow="AGENTE DE IA"
      title="Agente de cumplimiento"
      description="Explica y prioriza lo que la compuerta bloquea. Las políticas deciden; el agente no cambia el veredicto."
      action={carga.estado === 'listo' ? <FuenteDeDatos fuente="api" /> : undefined}
    />
  )

  const lateral = (
    <div className="agent-side">
      <LimitsCard limits={LIMITES} />
      <PermissionsCard permissions={PERMISOS} />
    </div>
  )

  if (carga.estado === 'sin_api') {
    return (
      <>
        {titulo}
        <div className="agent-layout">
          <Card className="agent-vacio">
            <h2>Sin API configurada</h2>
            <p>
              Las decisiones del agente se leen de la API de cumplimiento. Esta pantalla no muestra
              datos de ejemplo: una decisión inventada se confundiría con algo que el agente sí
              dijo.
            </p>
          </Card>
          {lateral}
        </div>
      </>
    )
  }

  if (carga.estado === 'cargando') {
    return (
      <>
        {titulo}
        <Card className="agent-vacio">
          <p>Consultando la API de cumplimiento…</p>
        </Card>
      </>
    )
  }

  if (carga.estado === 'error') {
    return (
      <>
        {titulo}
        <Card className="agent-vacio">
          <h2>No se pudieron cargar las decisiones del agente</h2>
          <p>{carga.mensaje}</p>
          <Button variant="secondary" onClick={() => window.location.reload()}>
            Reintentar
          </Button>
        </Card>
      </>
    )
  }

  const cifras = resumen(carga.decisiones)

  return (
    <>
      {titulo}
      <div className="agent-stats">
        <StatCard
          label="Corridas del agente"
          value={cifras.decisiones}
          footnote="Una decisión registrada por corrida"
        />
        <StatCard
          label="Violaciones en la última corrida"
          value={cifras.violaciones}
          footnote={`${cifras.urgentes} con prioridad 1`}
        />
        <StatCard
          label="Confianza media"
          value={cifras.confianza === null ? '—' : `${cifras.confianza}%`}
          footnote="De la última corrida; no del veredicto"
        />
        <StatCard
          label="Correcciones del código"
          value={cifras.ajustes}
          footnote="Veces que el código ajustó al modelo, en total"
        />
      </div>
      <div className="agent-layout">
        <div className="agent-decisiones">
          {carga.decisiones.length === 0 ? (
            <Card className="agent-vacio">
              <h2>Todavía no hay decisiones</h2>
              <p>
                El agente corre cuando la compuerta bloquea un pull request. Su análisis aparece
                aquí y como comentario en el propio pull request.
              </p>
            </Card>
          ) : (
            <>
              <DecisionCard decision={carga.decisiones[0]!} destacada />
              {carga.decisiones.length > 1 && (
                <>
                  <h2 className="agent-anteriores">
                    Corridas anteriores <span>{carga.decisiones.length - 1}</span>
                  </h2>
                  {carga.decisiones.slice(1).map((decision) => (
                    <DecisionCard key={decision.id} decision={decision} plegada />
                  ))}
                </>
              )}
            </>
          )}
        </div>
        {lateral}
      </div>
    </>
  )
}
