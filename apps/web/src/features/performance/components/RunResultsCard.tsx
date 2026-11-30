import { Badge, Card, CardHeader } from '@/shared/ui'
import type { MetricaMedida, ResultadosMedidos } from '../model'

function veredicto(metrica: MetricaMedida) {
  if (metrica.cumple === null) return <Badge tone="neutral">Sin medir</Badge>
  return metrica.cumple ? (
    <Badge tone="success">Cumple</Badge>
  ) : (
    <Badge tone="critical">No cumple</Badge>
  )
}

export function RunResultsCard({ resultados }: { resultados: ResultadosMedidos }) {
  const cumplen = resultados.metricas.filter((m) => m.cumple === true).length
  const medidas = resultados.metricas.filter((m) => m.cumple !== null).length

  return (
    <Card className="results-card">
      <CardHeader
        title="Resultados medidos"
        subtitle={resultados.contexto}
        aside={
          <Badge tone={cumplen === medidas ? 'success' : 'warning'}>
            {cumplen} de {medidas} cumplen
          </Badge>
        }
      />
      <div className="metric-grid">
        {resultados.metricas.map((metrica) => (
          <div
            className={`metric-result ${metrica.cumple === false ? 'no-cumple' : ''}`.trim()}
            key={metrica.name}
          >
            <span>{metrica.name}</span>
            <strong>{metrica.value}</strong>
            <small>Objetivo {metrica.targetLabel}</small>
            {veredicto(metrica)}
            <div>
              <i style={{ width: `${metrica.achievedPercent}%` }} />
            </div>
            {metrica.runs.length > 0 && (
              <small className="metric-runs">Corridas: {metrica.runs.join(' · ')}</small>
            )}
          </div>
        ))}
      </div>
    </Card>
  )
}
