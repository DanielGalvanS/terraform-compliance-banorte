import { Badge, Card, CardHeader, Icon } from '@/shared/ui'
import { fechaLegible, RESULTADOS, tituloDe, type Ejecucion } from '../model'

type RunListProps = {
  ejecuciones: Ejecucion[]
  seleccionada: string
  onSelect: (id: string) => void
}

export function RunList({ ejecuciones, seleccionada, onSelect }: RunListProps) {
  return (
    <Card className="pr-list">
      <CardHeader
        title="Corridas"
        subtitle={`${ejecuciones.length} registradas, la más reciente primero`}
        compact
      />
      {ejecuciones.map((ejecucion) => {
        const resultado = RESULTADOS[ejecucion.resultado]
        return (
          <button
            type="button"
            key={ejecucion.id}
            className={`pr-item ${ejecucion.id === seleccionada ? 'active' : ''}`.trim()}
            aria-pressed={ejecucion.id === seleccionada}
            onClick={() => onSelect(ejecucion.id)}
          >
            <span className="pr-id">
              <Icon name="branch" size={14} />
              {ejecucion.pullRequest === null ? ejecucion.ambiente : `#${ejecucion.pullRequest}`}
              <Badge tone={resultado.tono}>{resultado.texto}</Badge>
            </span>
            <strong>{tituloDe(ejecucion)}</strong>
            <small>
              {ejecucion.lanzadaPor} · {fechaLegible(ejecucion.fecha)}
            </small>
          </button>
        )
      })}
    </Card>
  )
}
