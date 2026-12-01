import { Card, CardHeader, FuenteDeDatos, type Fuente } from '@/shared/ui'
import type { EvidenceEntry, EvidenceKind } from '../model'

const CLASES: { clase: EvidenceKind; texto: string }[] = [
  { clase: 'agente', texto: 'Decisiones del agente' },
  { clase: 'excepcion', texto: 'Decisiones sobre excepciones' },
  { clase: 'hallazgo', texto: 'Cambios de estado de hallazgos' },
]

type LogSummaryCardProps = {
  /** Del más reciente al más antiguo, como los entrega el registro. */
  entries: EvidenceEntry[]
  /** `null` cuando no hay API: sin cadena que verificar no se afirma nada. */
  integra: boolean | null
  fuente: Fuente
}

/**
 * Resumen del registro, calculado de los mismos eventos que lista la tabla de
 * al lado. Sustituye a una «cobertura de evidencia» con cifras fijas que
 * ninguna fuente respaldaba.
 */
export function LogSummaryCard({ entries, integra, fuente }: LogSummaryCardProps) {
  const ultimo = entries[0]
  const cuenta = (clase: EvidenceKind) => entries.filter((e) => e.kind === clase).length

  return (
    <Card className="report-status">
      <CardHeader
        title="Resumen del registro"
        subtitle="Calculado de los eventos de la tabla"
        aside={fuente === 'api' ? undefined : <FuenteDeDatos fuente={fuente} />}
      />
      <div className="log-total">
        <strong>{entries.length}</strong>
        <span>{entries.length === 1 ? 'evento registrado' : 'eventos registrados'}</span>
      </div>
      <dl className="log-rows">
        {CLASES.map(({ clase, texto }) => (
          <div key={clase}>
            <dt>{texto}</dt>
            <dd>{cuenta(clase)}</dd>
          </div>
        ))}
        <div>
          <dt>Último evento</dt>
          <dd>{ultimo ? ultimo.dateLabel : 'Ninguno'}</dd>
        </div>
        <div>
          <dt>Cadena de hashes</dt>
          <dd className={integra === null ? undefined : integra ? 'ok' : 'mal'}>
            {integra === null ? 'Sin verificar' : integra ? 'Íntegra' : 'Alterada'}
          </dd>
        </div>
      </dl>
    </Card>
  )
}
