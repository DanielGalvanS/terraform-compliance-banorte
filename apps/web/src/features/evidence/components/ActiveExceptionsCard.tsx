import { Badge, Card, CardHeader, FuenteDeDatos, type Fuente } from '@/shared/ui'
import { formatDate, type ComplianceException } from '@/features/exceptions'
import { isExpiryUrgent } from '@/features/exceptions/model/expiry'

type ActiveExceptionsCardProps = {
  exceptions: ComplianceException[]
  fuente: Fuente
}

/**
 * Excepciones en vigor, leídas del mismo registro que la pantalla de
 * excepciones (la API, cuando la hay), para que la vista de auditoría y el
 * registro no puedan decir cosas distintas.
 */
export function ActiveExceptionsCard({ exceptions, fuente }: ActiveExceptionsCardProps) {
  return (
    <Card className="exceptions">
      <CardHeader
        title="Excepciones vigentes"
        subtitle="Controles aceptados temporalmente"
        aside={
          <span className="card-aside">
            <FuenteDeDatos fuente={fuente} />
            <Badge tone={exceptions.length === 0 ? 'neutral' : 'warning'}>
              {exceptions.length} {exceptions.length === 1 ? 'activa' : 'activas'}
            </Badge>
          </span>
        }
      />
      {exceptions.length === 0 ? (
        <p className="exceptions-vacio">
          No hay excepciones activas: ningún control está aceptado temporalmente.
        </p>
      ) : (
        <div className="exception-grid">
          {exceptions.map((exception) => {
            const urgent = exception.expiringSoon ?? isExpiryUrgent(exception.expiresOn)
            return (
              <div className="exception" key={exception.id}>
                <div>
                  <code>{exception.id}</code>
                  <Badge tone={urgent ? 'critical' : 'warning'}>
                    {urgent ? 'Vence pronto' : 'Vigente'}
                  </Badge>
                </div>
                <strong>{exception.justification}</strong>
                <span>{exception.controlCode}</span>
                <dl>
                  <dt>Aprobó</dt>
                  <dd>{exception.approver}</dd>
                  <dt>Vencimiento</dt>
                  <dd>{formatDate(exception.expiresOn)}</dd>
                </dl>
              </div>
            )
          })}
        </div>
      )}
    </Card>
  )
}
