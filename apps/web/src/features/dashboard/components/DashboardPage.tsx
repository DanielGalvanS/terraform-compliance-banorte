import { useNavigation } from '@/shared/navigation'
import { Button, Card, FuenteDeDatos, PageTitle } from '@/shared/ui'
import { coberturaComoGrafico, kpis, tendencia } from '../api/tablero'
import { useTablero } from '../hooks/useTablero'
import { FindingsTrendCard } from './FindingsTrendCard'
import { FrameworkChart } from './FrameworkChart'
import { KpiGrid } from './KpiGrid'

export function DashboardPage() {
  const { navigate } = useNavigation()
  const { carga, actualizar, actualizando } = useTablero()

  const titulo = (
    <PageTitle
      eyebrow="OPERACIONES DE CUMPLIMIENTO"
      title="Visión general"
      description="Postura de cumplimiento y actividad del mini data center en GCP."
      action={
        <>
          {carga.estado === 'listo' && <FuenteDeDatos fuente="api" />}
          {carga.estado !== 'sin_api' && (
            <Button variant="secondary" icon="refresh" onClick={actualizar} disabled={actualizando}>
              {actualizando ? 'Actualizando…' : 'Actualizar'}
            </Button>
          )}
          <Button onClick={() => navigate('pipeline')} icon="pipeline">
            Ver pipeline
          </Button>
        </>
      }
    />
  )

  if (carga.estado === 'sin_api') {
    return (
      <>
        {titulo}
        <Card className="dashboard-vacio">
          <h2>Sin API configurada</h2>
          <p>
            El tablero se calcula con lo que guarda la API de cumplimiento: hallazgos, corridas del
            pipeline, decisiones del agente y evidencia. No muestra cifras de ejemplo: una postura
            de cumplimiento inventada se confundiría con la real.
          </p>
        </Card>
      </>
    )
  }

  if (carga.estado === 'cargando') {
    return (
      <>
        {titulo}
        <Card className="dashboard-vacio">
          <p>Consultando la API de cumplimiento…</p>
        </Card>
      </>
    )
  }

  if (carga.estado === 'error') {
    return (
      <>
        {titulo}
        <Card className="dashboard-vacio">
          <h2>No se pudo cargar el tablero</h2>
          <p>{carga.mensaje}</p>
        </Card>
      </>
    )
  }

  const { datos } = carga

  return (
    <>
      {titulo}
      <KpiGrid kpis={kpis(datos)} />
      <div className="dashboard-grid">
        {datos.resumen.ok ? (
          <FrameworkChart scores={coberturaComoGrafico(datos.resumen.dato)} />
        ) : (
          <Card className="chart-card dashboard-vacio">
            <h2>Cumplimiento por marco</h2>
            <p>No se pudo consultar: {datos.resumen.mensaje}</p>
          </Card>
        )}
        {datos.hallazgos.ok ? (
          <FindingsTrendCard trend={tendencia(datos.hallazgos.dato)} />
        ) : (
          <Card className="trend-card dashboard-vacio">
            <h2>Hallazgos detectados</h2>
            <p>No se pudo consultar: {datos.hallazgos.mensaje}</p>
          </Card>
        )}
      </div>
    </>
  )
}
