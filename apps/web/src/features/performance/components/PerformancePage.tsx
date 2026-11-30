import { Badge, Card, CardHeader, DetailGrid, PageTitle } from '@/shared/ui'
import { performanceRepository } from '../api/performanceRepository'
import { RunResultsCard } from './RunResultsCard'

/**
 * Muestra la ejecución real de las pruebas. No lanza pruebas ni destruye el
 * ambiente: eso se hace con los scripts y el procedimiento de
 * docs/rendimiento.md, fuera de la pantalla.
 */
export function PerformancePage() {
  const resultados = performanceRepository.getResultadosMedidos()

  return (
    <>
      <PageTitle
        eyebrow="VALIDACIÓN TÉCNICA"
        title="Pruebas de rendimiento"
        description="Resultados medidos en el ambiente dev con los scripts de scripts/rendimiento."
        action={<Badge tone="info">Datos fijos · medidos el {resultados.fecha}</Badge>}
      />
      <div className="perf-layout">
        <Card className="test-config">
          <CardHeader title="Condiciones" subtitle="Cómo se corrió la medición" />
          <div className="perf-conditions">
            <DetailGrid
              items={resultados.condiciones.map((c) => ({ label: c.label, value: c.value }))}
            />
          </div>
        </Card>
        <RunResultsCard resultados={resultados} />
      </div>
    </>
  )
}
