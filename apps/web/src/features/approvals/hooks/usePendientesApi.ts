import { useCallback, useEffect, useState } from 'react'
import { clienteApi, hayApi } from '@/shared/api'
import type { Fuente } from '@/shared/ui'
import { approvalsRepository, solicitudDeExcepcion } from '../api/approvalsRepository'
import type { ApprovalRequest, Decision } from '../model'

export type EstadoPendientes =
  | { estado: 'cargando' }
  | { estado: 'listo'; items: ApprovalRequest[]; fuente: Fuente }
  | { estado: 'error'; mensaje: string }

/**
 * Solicitudes que esperan una decisión: con API, las excepciones pendientes.
 *
 * Tras decidir se vuelve a pedir la lista: la decidida desaparece porque la
 * API ya la guardó, no porque la pantalla lo supusiera.
 */
export function usePendientesApi() {
  const [estado, setEstado] = useState<EstadoPendientes>(() =>
    hayApi
      ? { estado: 'cargando' }
      : { estado: 'listo', items: approvalsRepository.getPendingRequests(), fuente: 'ejemplo' },
  )

  const cargar = useCallback(async (señal?: AbortSignal) => {
    if (!hayApi) return
    try {
      const { excepciones } = await clienteApi.listarExcepciones(señal)
      setEstado({
        estado: 'listo',
        items: excepciones.filter((e) => e.estado === 'Pendiente').map(solicitudDeExcepcion),
        fuente: 'api',
      })
    } catch (causa) {
      if (señal?.aborted) return
      setEstado({
        estado: 'error',
        mensaje: causa instanceof Error ? causa.message : 'Error desconocido',
      })
    }
  }, [])

  useEffect(() => {
    const control = new AbortController()
    void cargar(control.signal)
    return () => control.abort()
  }, [cargar])

  /** Lanza ErrorApi con el motivo de la API (409, 422, 403) si no se pudo. */
  const decidir = useCallback(
    async (id: string, decision: Decision, comentario: string) => {
      if (!hayApi) return
      await clienteApi.decidirExcepcion(
        id,
        decision === 'Aprobada' ? 'aprobar' : 'rechazar',
        comentario.trim(),
      )
      await cargar()
    },
    [cargar],
  )

  return { estado, decidir }
}
