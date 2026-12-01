import { useEffect, useState } from 'react'
import { clienteApi, hayApi, type RespuestaResumen } from '@/shared/api'
import { useAutoActualizar } from '@/shared/hooks'
import type { Fuente } from '@/shared/ui'

export type EstadoResumen =
  | { estado: 'cargando' }
  | { estado: 'listo'; resumen: RespuestaResumen; fuente: Extract<Fuente, 'api'> }
  | { estado: 'sinApi' }
  | { estado: 'error'; mensaje: string }

/**
 * Carga las cifras de portada.
 *
 * A diferencia de los hallazgos, aquí un fallo no vacía la pantalla: el
 * tablero tiene otras tarjetas que no dependen de la API. Se devuelve el
 * estado y cada tarjeta decide, para que una API caída no esconda lo que sí
 * se puede mostrar.
 */
export type CargaResumen = {
  carga: EstadoResumen
  actualizar: () => void
  actualizando: boolean
}

export function useResumen(): CargaResumen {
  const [estado, setEstado] = useState<EstadoResumen>(() =>
    hayApi ? { estado: 'cargando' } : { estado: 'sinApi' },
  )
  const [actualizando, setActualizando] = useState(false)
  const { ronda, actualizar } = useAutoActualizar(hayApi)

  useEffect(() => {
    if (!hayApi) return

    const control = new AbortController()
    setActualizando(true)
    clienteApi
      .resumen(control.signal)
      .then((resumen) => setEstado({ estado: 'listo', resumen, fuente: 'api' }))
      .catch((causa: unknown) => {
        if (control.signal.aborted) return
        // Con cifras ya en pantalla, un tropiezo al actualizar no las borra.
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
