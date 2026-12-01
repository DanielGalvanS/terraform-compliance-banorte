import { useEffect, useState } from 'react'
import {
  clienteApi,
  hayApi,
  type ClasificacionAgenteApi,
  type DecisionAgenteApi,
} from '@/shared/api'
import type { Finding } from '../model'

/** La clasificación del agente que corresponde a un hallazgo, con su decisión. */
export type AnalisisAgente = {
  clasificacion: ClasificacionAgenteApi
  decision: DecisionAgenteApi
}

export type EstadoAnalisis =
  | { estado: 'sin_api' }
  | { estado: 'cargando' }
  | { estado: 'listo'; buscar: (hallazgo: Finding) => AnalisisAgente | null }
  | { estado: 'error'; mensaje: string }

/**
 * Busca, entre las decisiones que el agente registró en la API, la que explica
 * un hallazgo.
 *
 * Las decisiones llegan de la más reciente a la más antigua, así que la
 * primera coincidencia es la vigente. Primero se busca por `hallazgoId`, que
 * es el enlace que calcula la API; si no hay, por control y recurso, porque
 * un mismo incumplimiento puede haberse registrado antes de que el agente
 * corriera.
 */
function buscarEn(decisiones: DecisionAgenteApi[], hallazgo: Finding): AnalisisAgente | null {
  for (const decision of decisiones) {
    const clasificacion = decision.clasificaciones.find((c) => c.hallazgoId === hallazgo.id)
    if (clasificacion) return { clasificacion, decision }
  }
  if (hallazgo.catalogControl === undefined) return null
  for (const decision of decisiones) {
    const clasificacion = decision.clasificaciones.find(
      (c) => c.control === hallazgo.catalogControl && c.recurso === hallazgo.resource,
    )
    if (clasificacion) return { clasificacion, decision }
  }
  return null
}

/**
 * Carga las decisiones del agente una vez por pantalla. Sin API no hay
 * decisiones que mostrar, y no se inventan.
 */
export function useAnalisisAgente(): EstadoAnalisis {
  const [estado, setEstado] = useState<EstadoAnalisis>(() =>
    hayApi ? { estado: 'cargando' } : { estado: 'sin_api' },
  )

  useEffect(() => {
    if (!hayApi) return

    const control = new AbortController()
    clienteApi
      .listarDecisiones(control.signal)
      .then((respuesta) =>
        setEstado({
          estado: 'listo',
          buscar: (hallazgo) => buscarEn(respuesta.decisiones, hallazgo),
        }),
      )
      .catch((causa: unknown) => {
        if (control.signal.aborted) return
        setEstado({
          estado: 'error',
          mensaje: causa instanceof Error ? causa.message : 'Error desconocido',
        })
      })

    return () => control.abort()
  }, [])

  return estado
}
