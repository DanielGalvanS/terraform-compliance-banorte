import { useEffect, useState } from 'react'
import { clienteApi, hayApi } from '@/shared/api'
import { useAutoActualizar } from '@/shared/hooks'
import type { Fuente } from '@/shared/ui'
import { findingsRepository } from '../api/findingsRepository'
import { desdeApi } from '../api/mapeo'
import type { Finding } from '../model'

export type EstadoHallazgos =
  | { estado: 'cargando' }
  | { estado: 'listo'; hallazgos: Finding[]; fuente: Fuente }
  | { estado: 'error'; mensaje: string }

/**
 * Carga los hallazgos de la API cuando hay una configurada.
 *
 * Sin `VITE_API_URL` devuelve los datos de ejemplo de inmediato, para que el
 * prototipo siga siendo demostrable sin levantar nada. Cuando sí la hay y
 * falla, se muestra el error: caer en silencio a los datos de ejemplo haría
 * parecer que la API funciona cuando no responde.
 */
export type CargaHallazgos = {
  carga: EstadoHallazgos
  /** Vuelve a pedir los hallazgos ya, sin esperar al reloj. */
  actualizar: () => void
  /** Hay una petición en curso con datos ya en pantalla. */
  actualizando: boolean
}

export function useFindings(): CargaHallazgos {
  const [estado, setEstado] = useState<EstadoHallazgos>(() =>
    hayApi
      ? { estado: 'cargando' }
      : { estado: 'listo', hallazgos: findingsRepository.getFindings(), fuente: 'ejemplo' },
  )
  const [actualizando, setActualizando] = useState(false)
  const { ronda, actualizar } = useAutoActualizar(hayApi)

  useEffect(() => {
    if (!hayApi) return

    const control = new AbortController()
    setActualizando(true)
    clienteApi
      .listarHallazgos(control.signal)
      .then((respuesta) => {
        setEstado({
          estado: 'listo',
          hallazgos: respuesta.hallazgos.map(desdeApi),
          fuente: 'api',
        })
      })
      .catch((causa: unknown) => {
        if (control.signal.aborted) return
        // Si ya había datos, se quedan: un tropiezo al actualizar no debe
        // vaciar la tabla. Solo la primera carga muestra el error.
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
