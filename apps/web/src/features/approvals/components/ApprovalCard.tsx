import { Badge, Button, Card, Icon } from '@/shared/ui'
import { severityTone } from '@/shared/model'
import type { ApprovalRequest, Decision } from '../model'

type ApprovalCardProps = {
  request: ApprovalRequest
  comment: string
  decision?: Decision
  /** El rol tiene permiso de decidir. */
  canDecide: boolean
  busy?: boolean
  error?: string
  onCommentChange: (comment: string) => void
  onDecide: (decision: Decision) => void
}

export function ApprovalCard({
  request,
  comment,
  decision,
  canDecide,
  busy = false,
  error,
  onCommentChange,
  onDecide,
}: ApprovalCardProps) {
  // A decision is only valid with a written rationale; it is part of the record.
  const listo = comment.trim().length > 0 && !busy

  return (
    <Card className="approval-card">
      <div className="approval-side">
        <Badge tone={severityTone(request.severity)}>{request.severity}</Badge>
        <span className="env-prod">{request.environment.toUpperCase()}</span>
        <small>SOLICITUD</small>
        <code>{request.folio}</code>
      </div>
      <div className="approval-content">
        <div className="approval-title">
          <div>
            <h2>{request.title}</h2>
            <code>{request.resource}</code>
          </div>
          <span className="sent-label">{request.channels}</span>
        </div>
        <div className="approval-info">
          <div>
            <small>{request.riskLabel}</small>
            <p>{request.risk}</p>
          </div>
          <div>
            <small>{request.rationaleLabel}</small>
            <p>{request.rationale}</p>
          </div>
        </div>
        {decision ? (
          <div className={`decision-complete ${decision === 'Aprobada' ? 'approved' : ''}`.trim()}>
            <Icon name={decision === 'Aprobada' ? 'check' : 'close'} />
            <div>
              <strong>Solicitud {decision.toLowerCase()}</strong>
              <p>Decisión guardada con su comentario (solo en esta sesión de ejemplo).</p>
            </div>
          </div>
        ) : !canDecide ? (
          <div className="approval-actions">
            <small>
              Solicitada {request.requestedAgoLabel} · {request.expiresInLabel}
            </small>
          </div>
        ) : (
          <>
            <label className="comment-label">
              Comentario obligatorio
              <textarea
                placeholder="Escribe el fundamento de tu decisión…"
                value={comment}
                onChange={(event) => onCommentChange(event.target.value)}
              />
            </label>
            {error && (
              <p className="field-error" role="alert">
                {error}
              </p>
            )}
            <div className="approval-actions">
              <small>
                Solicitada {request.requestedAgoLabel} · {request.expiresInLabel}
              </small>
              <Button
                variant="danger"
                disabled={!listo}
                onClick={() => onDecide('Rechazada')}
              >
                Rechazar
              </Button>
              <Button disabled={!listo} onClick={() => onDecide('Aprobada')} icon="check">
                Aprobar cambio
              </Button>
            </div>
          </>
        )}
      </div>
    </Card>
  )
}
