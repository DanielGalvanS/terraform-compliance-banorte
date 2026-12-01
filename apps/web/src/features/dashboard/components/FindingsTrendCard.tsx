import { Card, CardHeader } from '@/shared/ui'
import { DIAS_TENDENCIA } from '../api/tablero'
import type { FindingsTrend } from '../model'

/** Alto, en píxeles, de la barra del día con más hallazgos. */
const ALTO_MAXIMO = 96

export function FindingsTrendCard({ trend }: { trend: FindingsTrend }) {
  const maximo = Math.max(1, ...trend.points)

  return (
    <Card className="trend-card">
      <CardHeader
        title="Hallazgos detectados"
        subtitle={`Por día, últimos ${DIAS_TENDENCIA} días`}
      />
      <div className="trend-number">
        <strong>{trend.total}</strong>
        <span>{trend.total === 1 ? 'detectado en el periodo' : 'detectados en el periodo'}</span>
      </div>
      <div className="spark" role="img" aria-label={`Hallazgos detectados por día: ${trend.points.join(', ')}`}>
        {trend.points.map((value, index) => (
          <div key={index} className="spark-col" title={`${value}`}>
            <span style={{ height: `${Math.round((value / maximo) * ALTO_MAXIMO)}px` }} />
            <small>{trend.labels[index] ?? ''}</small>
          </div>
        ))}
      </div>
    </Card>
  )
}
