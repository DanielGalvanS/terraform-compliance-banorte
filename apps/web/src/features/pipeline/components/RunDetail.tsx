import { Badge, Card, CardHeader, DetailGrid, Icon, type DetailItem } from '@/shared/ui'
import { fechaLegible, RESULTADOS, tituloDe, type Ejecucion } from '../model'

/** Solo se enlaza a una dirección https: el dato llega de fuera de la pantalla. */
function enlaceSeguro(url: string): string | null {
  return url.startsWith('https://') ? url : null
}

function detalles(ejecucion: Ejecucion): DetailItem[] {
  const items: DetailItem[] = [
    { label: 'AMBIENTE', value: <strong>{ejecucion.ambiente}</strong> },
    { label: 'LANZADA POR', value: <strong>{ejecucion.lanzadaPor}</strong> },
    { label: 'TERMINÓ', value: <strong>{fechaLegible(ejecucion.fecha)}</strong> },
  ]
  // El veredicto es de la compuerta: solo un plan (y el plan de un apply) lo trae.
  if (ejecucion.tipo === 'plan' || ejecucion.tipo === 'apply') {
    items.push({
      label: 'VIOLACIONES DE POLÍTICA',
      value: <strong>{ejecucion.violaciones}</strong>,
    })
  }
  // Solo apply y despliegue pasan por el environment de GitHub; en un plan o
  // un drift no hay a quién atribuir una aprobación.
  if (ejecucion.tipo === 'apply' || ejecucion.tipo === 'despliegue') {
    items.push({
      label: 'APROBADA POR',
      value: <strong>{ejecucion.aprobadaPor ?? 'Sin registro'}</strong>,
      ...(ejecucion.comentarioAprobacion ? { hint: ejecucion.comentarioAprobacion } : {}),
    })
  }
  if (ejecucion.huellaPlan !== null) {
    items.push({
      label: 'HUELLA DEL PLAN',
      value: <code title={ejecucion.huellaPlan}>sha256:{ejecucion.huellaPlan.slice(0, 16)}…</code>,
    })
  }
  items.push({
    label: 'REGISTRADA POR',
    value: <strong>{ejecucion.registradaPor}</strong>,
    hint: fechaLegible(ejecucion.registradaEn),
  })
  return items
}

/** Una frase sobre lo que pasó, según el tipo de corrida. */
function descripcion(ejecucion: Ejecucion): string {
  if (ejecucion.tipo === 'plan') {
    return ejecucion.violaciones === 0
      ? 'El veredicto de la compuerta no reportó violaciones de política.'
      : `El veredicto de la compuerta reportó ${ejecucion.violaciones} ${
          ejecucion.violaciones === 1 ? 'violación de política' : 'violaciones de política'
        }.`
  }
  if (ejecucion.tipo === 'drift') {
    return ejecucion.recursos.length === 0
      ? 'La nube coincide con el código de main.'
      : `${ejecucion.recursos.length} ${
          ejecucion.recursos.length === 1 ? 'recurso difiere' : 'recursos difieren'
        } del código de main.`
  }
  return `Terminó como «${RESULTADOS[ejecucion.resultado].texto.toLowerCase()}» en ${ejecucion.ambiente}.`
}

export function RunDetail({ ejecucion }: { ejecucion: Ejecucion }) {
  const resultado = RESULTADOS[ejecucion.resultado]
  const enlace = enlaceSeguro(ejecucion.url)

  return (
    <>
      <Card className="pr-summary">
        <div>
          <span className="pr-id">
            <Icon name="branch" size={14} />
            {ejecucion.pullRequest === null ? 'Sin pull request' : `PR #${ejecucion.pullRequest}`}
            <Badge tone={resultado.tono}>{resultado.texto}</Badge>
          </span>
          <h2>{tituloDe(ejecucion)}</h2>
          <p>{descripcion(ejecucion)}</p>
        </div>
        <div className="commit-box">
          <small>COMMIT</small>
          <code title={ejecucion.commit}>{ejecucion.commit.slice(0, 8)}</code>
          {enlace && (
            <a className="button secondary run-link" href={enlace} target="_blank" rel="noreferrer">
              <Icon name="external" size={16} />
              Abrir en GitHub
            </a>
          )}
        </div>
      </Card>
      <Card className="run-detail">
        <CardHeader
          title="Detalle de la corrida"
          subtitle="Lo que el pipeline registró al terminar"
          compact
        />
        <DetailGrid items={detalles(ejecucion)} />
        {(ejecucion.tipo === 'plan' || ejecucion.tipo === 'drift' || ejecucion.recursos.length > 0) && (
          <div className="run-recursos">
            <small>
              {ejecucion.tipo === 'drift' ? 'RECURSOS CON DRIFT' : 'RECURSOS CON VIOLACIONES'}
            </small>
            {ejecucion.recursos.length === 0 ? (
              <p>Ninguno.</p>
            ) : (
              <ul>
                {ejecucion.recursos.map((recurso) => (
                  <li key={recurso}>
                    <code>{recurso}</code>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </Card>
    </>
  )
}
