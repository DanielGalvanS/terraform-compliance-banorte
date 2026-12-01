import { useEffect, useState } from 'react'
import { clienteApi, hayApi } from '@/shared/api'
import type { Decision } from '../model'

export type EstadoDecisiones =
  | { estado: 'sin_api' }
  | { estado: 'cargando' }
  | { estado: 'listo'; decisiones: Decision[] }
  | { estado: 'error'; mensaje: string }

/**
 * Carga las decisiones del agente de la API.
 *
 * A diferencia de otras pantallas, aquí no hay datos de ejemplo: una decisión
 * inventada se confundiría con algo que el agente sí dijo. Sin API configurada
 * la pantalla lo dice y no muestra nada más.
 */
export function useDecisiones(): EstadoDecisiones {
  const [estado, setEstado] = useState<EstadoDecisiones>(() =>
    hayApi ? { estado: 'cargando' } : { estado: 'sin_api' },
  )

  useEffect(() => {
    if (!hayApi) return

    const control = new AbortController()
    clienteApi
      .listarDecisiones(control.signal)
      .then((respuesta) => setEstado({ estado: 'listo', decisiones: respuesta.decisiones }))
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
