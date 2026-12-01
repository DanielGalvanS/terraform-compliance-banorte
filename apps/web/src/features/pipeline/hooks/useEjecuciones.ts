import { useEffect, useState } from 'react'
import { clienteApi, hayApi } from '@/shared/api'
import { useAutoActualizar } from '@/shared/hooks'
import type { Ejecucion } from '../model'

export type EstadoEjecuciones =
  | { estado: 'sin_api' }
  | { estado: 'cargando' }
  | { estado: 'listo'; ejecuciones: Ejecucion[] }
  | { estado: 'error'; mensaje: string }

export type CargaEjecuciones = {
  carga: EstadoEjecuciones
  actualizar: () => void
  actualizando: boolean
}

/**
 * Corridas del pipeline que GitHub Actions registró en la API.
 *
 * No hay datos de ejemplo: una corrida inventada se confundiría con un cambio
 * que sí pasó por la compuerta. Sin API configurada la pantalla lo dice.
 */
export function useEjecuciones(): CargaEjecuciones {
  const [estado, setEstado] = useState<EstadoEjecuciones>(() =>
    hayApi ? { estado: 'cargando' } : { estado: 'sin_api' },
  )
  const [actualizando, setActualizando] = useState(false)
  const { ronda, actualizar } = useAutoActualizar(hayApi)

  useEffect(() => {
    if (!hayApi) return

    const control = new AbortController()
    setActualizando(true)
    clienteApi
      .listarEjecuciones(control.signal)
      .then((respuesta) => setEstado({ estado: 'listo', ejecuciones: respuesta.ejecuciones }))
      .catch((causa: unknown) => {
        if (control.signal.aborted) return
        // Con corridas ya en pantalla, un tropiezo al actualizar no las borra.
        setEstado((anterior) =>
          anterior.estado === 'listo'
            ? anterior
            : { estado: 'error', mensaje: causa instanceof Error ? causa.message : 'Error desconocido' },
        )
      })
      .finally(() => {
        if (!control.signal.aborted) setActualizando(false)
      })

    return () => control.abort()
  }, [ronda])

  return { carga: estado, actualizar, actualizando }
}
