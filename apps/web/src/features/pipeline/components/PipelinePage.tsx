import { useState } from 'react'
import { Button, Card, FuenteDeDatos, PageTitle, StatCard } from '@/shared/ui'
import { useEjecuciones } from '../hooks/useEjecuciones'
import type { Ejecucion } from '../model'
import { RunDetail } from './RunDetail'
import { RunList } from './RunList'

function cifras(ejecuciones: Ejecucion[]) {
  const planes = ejecuciones.filter((e) => e.tipo === 'plan')
  return {
    total: ejecuciones.length,
    planes: planes.length,
    bloqueadas: planes.filter((e) => e.resultado === 'bloqueado').length,
    conformes: planes.filter((e) => e.resultado === 'conforme').length,
    aplicadas: ejecuciones.filter((e) => e.resultado === 'aplicado').length,
  }
}

export function PipelinePage() {
  const { carga, actualizar, actualizando } = useEjecuciones()
  const [elegida, setElegida] = useState<string | null>(null)

  const titulo = (
    <PageTitle
      eyebrow="CI/CD · INFRAESTRUCTURA"
      title="Pipeline de despliegue"
      description="Corridas que GitHub Actions registró en la API: el veredicto de la compuerta y lo que se aplicó."
      action={
        carga.estado === 'listo' ? (
          <>
            <FuenteDeDatos fuente="api" />
            <Button variant="secondary" icon="refresh" onClick={actualizar} disabled={actualizando}>
              {actualizando ? 'Actualizando…' : 'Actualizar'}
            </Button>
          </>
        ) : undefined
      }
    />
  )

  if (carga.estado === 'sin_api') {
    return (
      <>
        {titulo}
        <Card className="pipeline-vacio">
          <h2>Sin API configurada</h2>
          <p>
            Las corridas del pipeline se leen de la API de cumplimiento. Esta pantalla no muestra
            datos de ejemplo: una corrida inventada se confundiría con un cambio que sí pasó por la
            compuerta.
          </p>
        </Card>
      </>
    )
  }

  if (carga.estado === 'cargando') {
    return (
      <>
        {titulo}
        <Card className="pipeline-vacio">
          <p>Consultando la API de cumplimiento…</p>
        </Card>
      </>
    )
  }

  if (carga.estado === 'error') {
    return (
      <>
        {titulo}
        <Card className="pipeline-vacio">
          <h2>No se pudieron cargar las corridas</h2>
          <p>{carga.mensaje}</p>
          <Button variant="secondary" onClick={actualizar}>
            Reintentar
          </Button>
        </Card>
      </>
    )
  }

  if (carga.ejecuciones.length === 0) {
    return (
      <>
        {titulo}
        <Card className="pipeline-vacio">
          <h2>Todavía no hay corridas registradas</h2>
          <p>
            El workflow «Plan y veredicto» registra cada corrida al terminar. Aparecerán aquí en
            cuanto un pull request cambie la infraestructura.
          </p>
        </Card>
      </>
    )
  }

  const resumen = cifras(carga.ejecuciones)
  // La primera es la más reciente; si la elegida ya no está, se vuelve a ella.
  const seleccionada =
    carga.ejecuciones.find((e) => e.id === elegida) ?? carga.ejecuciones[0]!

  return (
    <>
      {titulo}
      <div className="pipeline-stats">
        <StatCard label="Corridas registradas" value={resumen.total} footnote={`${resumen.planes} de plan`} />
        <StatCard
          label="Planes bloqueados"
          value={resumen.bloqueadas}
          footnote="Por la compuerta de políticas"
        />
        <StatCard label="Planes conformes" value={resumen.conformes} footnote="Sin violaciones de política" />
        <StatCard label="Cambios aplicados" value={resumen.aplicadas} footnote="Con aprobación humana" />
      </div>
      <div className="pipeline-layout">
        <RunList
          ejecuciones={carga.ejecuciones}
          seleccionada={seleccionada.id}
          onSelect={setElegida}
        />
        <div className="pipeline-main">
          <RunDetail ejecucion={seleccionada} />
        </div>
      </div>
    </>
  )
}
