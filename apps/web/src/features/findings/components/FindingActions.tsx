import { useState } from 'react'
import { clienteApi, ErrorApi, ErrorValidacion, type EstadoHallazgoApi } from '@/shared/api'
import { Button } from '@/shared/ui'
import type { Finding } from '../model'

/**
 * A qué estado se puede pasar desde cada uno. Copia de `TRANSICIONES` en
 * `apps/api/src/model/reglasHallazgos.ts`: aquí solo sirve para no ofrecer un
 * botón que la API va a rechazar. La API vuelve a comprobarlo.
 *
 * «Excepción» no es un destino: a ese estado solo se llega cuando alguien
 * aprueba una excepción.
 */
const TRANSICIONES: Record<Finding['state'], readonly EstadoHallazgoApi[]> = {
  Abierto: ['En remediación', 'Cerrado'],
  'En remediación': ['Abierto', 'Cerrado'],
  Cerrado: ['Abierto'],
  Excepción: [],
}

/** El mismo mínimo que exige la API (`MINIMO_COMENTARIO_ESTADO`). */
const MINIMO_COMENTARIO = 10

function etiqueta(actual: Finding['state'], destino: EstadoHallazgoApi): string {
  if (destino === 'Cerrado') return 'Cerrar hallazgo'
  if (destino === 'En remediación') return 'Marcar en remediación'
  return actual === 'Cerrado' ? 'Reabrir' : 'Volver a abierto'
}

type FindingActionsProps = {
  finding: Finding
  /** El rol de la sesión puede cambiar estados. */
  puedeCambiar: boolean
  /** El rol puede solicitar excepciones y el hallazgo tiene un control del catálogo. */
  puedeSolicitar: boolean
  onCambiado: (mensaje: string) => void
  onSolicitarExcepcion: () => void
}

/**
 * Las acciones reales sobre un hallazgo: cambiar su estado y pedir una
 * excepción. Las dos van contra la API y quedan en la evidencia.
 */
export function FindingActions({
  finding,
  puedeCambiar,
  puedeSolicitar,
  onCambiado,
  onSolicitarExcepcion,
}: FindingActionsProps) {
  const [destino, setDestino] = useState<EstadoHallazgoApi | null>(null)
  const [comentario, setComentario] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [enviando, setEnviando] = useState(false)

  const transiciones = puedeCambiar && !finding.exception ? TRANSICIONES[finding.state] : []

  async function confirmar() {
    if (destino === null) return
    if (comentario.trim().length < MINIMO_COMENTARIO) {
      setError(`Escribe por qué cambia, al menos ${MINIMO_COMENTARIO} caracteres. Queda en la evidencia.`)
      return
    }
    setEnviando(true)
    setError(null)
    try {
      const cambiado = await clienteApi.cambiarEstadoHallazgo(finding.id, destino, comentario.trim())
      onCambiado(`Hallazgo en estado «${cambiado.estado}»`)
    } catch (causa) {
      // El motivo de la API es más útil que un mensaje genérico: dice si lo
      // cubre una excepción, si ya estaba en ese estado o qué falta.
      if (causa instanceof ErrorValidacion) {
        setError(causa.motivos.map((m) => m.mensaje).join(' ') || causa.message)
      } else if (causa instanceof ErrorApi) {
        setError(causa.estado === 403 ? 'Tu rol no puede cambiar el estado de un hallazgo.' : causa.message)
      } else {
        setError('No se pudo cambiar el estado.')
      }
    } finally {
      setEnviando(false)
    }
  }

  if (destino !== null) {
    return (
      <div className="finding-cambio">
        <label>
          {etiqueta(finding.state, destino)}: ¿por qué? *
          <textarea
            value={comentario}
            onChange={(evento) => {
              setComentario(evento.target.value)
              setError(null)
            }}
            placeholder="Queda en el registro de evidencia junto con tu nombre."
            autoFocus
          />
        </label>
        {error && <small className="field-error">{error}</small>}
        <div className="finding-cambio-botones">
          <Button
            variant="secondary"
            disabled={enviando}
            onClick={() => {
              setDestino(null)
              setComentario('')
              setError(null)
            }}
          >
            Cancelar
          </Button>
          <Button variant={destino === 'Cerrado' ? 'danger' : 'primary'} disabled={enviando} onClick={confirmar}>
            {enviando ? 'Guardando…' : etiqueta(finding.state, destino)}
          </Button>
        </div>
      </div>
    )
  }

  if (transiciones.length === 0 && !puedeSolicitar) {
    return (
      <p className="finding-sin-acciones">
        {finding.exception
          ? `Cubierto por la excepción ${finding.exception.code} hasta ${finding.exception.expiresOn}. Su estado no se cambia a mano: hay que revocarla o esperar a que venza.`
          : puedeCambiar
            ? 'Este hallazgo no tiene cambios de estado disponibles.'
            : 'Tu rol puede ver los hallazgos, pero no cambiar su estado ni pedir excepciones.'}
      </p>
    )
  }

  return (
    <>
      {transiciones.map((estado) => (
        <Button
          key={estado}
          variant={estado === 'Cerrado' ? 'primary' : 'secondary'}
          onClick={() => setDestino(estado)}
        >
          {etiqueta(finding.state, estado)}
        </Button>
      ))}
      {puedeSolicitar && (
        <Button variant="ghost" icon="shield" onClick={onSolicitarExcepcion}>
          Solicitar excepción
        </Button>
      )}
    </>
  )
}
