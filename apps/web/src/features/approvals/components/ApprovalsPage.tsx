import { useState } from 'react'
import { can, useAuth } from '@/features/auth'
import { ErrorValidacion, hayApi } from '@/shared/api'
import { Card, FuenteDeDatos, HumanOversightBanner, PageTitle } from '@/shared/ui'
import { usePendientesApi } from '../hooks/usePendientesApi'
import type { Decision } from '../model'
import { ApprovalCard } from './ApprovalCard'

export function ApprovalsPage() {
  const { user } = useAuth()
  const { estado: carga, decidir } = usePendientesApi()
  const [comments, setComments] = useState<Record<string, string>>({})
  // Solo el prototipo guarda la decisión aquí; con API la lista se recarga.
  const [decisions, setDecisions] = useState<Record<string, Decision>>({})
  const [errores, setErrores] = useState<Record<string, string>>({})
  const [enviando, setEnviando] = useState<string | null>(null)
  // La API vuelve a comprobarlo; esto solo evita ofrecer lo que va a rechazar.
  const puedeDecidir = can(user, 'decidirExcepcion')

  const titulo = (
    <PageTitle
      eyebrow="CONTROL HUMANO"
      title="Aprobaciones pendientes"
      description={
        hayApi
          ? 'Excepciones que esperan la decisión de un Aprobador o de Compliance Lead.'
          : 'Cambios sensibles que requieren decisión explícita antes de producción.'
      }
      action={carga.estado === 'listo' ? <FuenteDeDatos fuente={carga.fuente} /> : undefined}
    />
  )

  if (carga.estado !== 'listo') {
    return (
      <>
        {titulo}
        <Card>
          <p>
            {carga.estado === 'cargando'
              ? 'Cargando solicitudes…'
              : `No se pudieron cargar las solicitudes: ${carga.mensaje}`}
          </p>
        </Card>
      </>
    )
  }

  async function onDecide(id: string, decision: Decision) {
    if (!hayApi) {
      setDecisions((current) => ({ ...current, [id]: decision }))
      return
    }
    setEnviando(id)
    setErrores(({ [id]: _, ...resto }) => resto)
    try {
      await decidir(id, decision, comments[id] ?? '')
      setComments(({ [id]: _, ...resto }) => resto)
    } catch (causa) {
      setErrores((current) => ({
        ...current,
        // 422 trae el motivo por campo (p. ej. comentario muy corto): es lo útil.
        [id]:
          causa instanceof ErrorValidacion && causa.motivos.length > 0
            ? causa.motivos.map((m) => m.mensaje).join(' ')
            : causa instanceof Error
              ? causa.message
              : 'No se pudo registrar la decisión',
      }))
    } finally {
      setEnviando(null)
    }
  }

  return (
    <>
      {titulo}
      <HumanOversightBanner
        title="Nada se acepta sin la decisión de una persona"
        description={
          hayApi
            ? 'Quien solicita no puede aprobar. Cada decisión, con su fundamento, queda en la cadena de evidencia.'
            : 'Cada decisión queda firmada y registrada en el log inmutable de evidencias.'
        }
      />
      {!puedeDecidir && (
        <Card>
          <p>Tu rol puede ver las solicitudes, pero no decidirlas.</p>
        </Card>
      )}
      {carga.items.length === 0 ? (
        <Card>
          <p>No hay solicitudes pendientes.</p>
        </Card>
      ) : (
        <div className="approval-list">
          {carga.items.map((request) => (
            <ApprovalCard
              key={request.id}
              request={request}
              comment={comments[request.id] ?? ''}
              decision={decisions[request.id]}
              canDecide={puedeDecidir}
              busy={enviando === request.id}
              error={errores[request.id]}
              onCommentChange={(comment) =>
                setComments((current) => ({ ...current, [request.id]: comment }))
              }
              onDecide={(decision) => void onDecide(request.id, decision)}
            />
          ))}
        </div>
      )}
    </>
  )
}
