import { useEffect, useState } from 'react'
import { clienteApi, hayApi } from '@/shared/api'
import { useAutoActualizar } from '@/shared/hooks'
import type { DatosTablero, Parte } from '../api/tablero'

export type EstadoTablero =
  | { estado: 'sin_api' }
  | { estado: 'cargando' }
  | { estado: 'listo'; datos: DatosTablero }
  | { estado: 'error'; mensaje: string }

export type CargaTablero = {
  carga: EstadoTablero
  actualizar: () => void
  actualizando: boolean
}

/** El resultado de una consulta, quedándose con la parte que usa el tablero. */
function parte<R, T>(resultado: PromiseSettledResult<R>, extraer: (respuesta: R) => T): Parte<T> {
  if (resultado.status === 'fulfilled') return { ok: true, dato: extraer(resultado.value) }
  const causa: unknown = resultado.reason
  return { ok: false, mensaje: causa instanceof Error ? causa.message : 'Error desconocido' }
}

/**
 * Carga las cifras de portada: cinco consultas a la API, en paralelo.
 *
 * Se esperan todas aunque alguna falle (`allSettled`): una consulta caída deja
 * su tarjeta sin cifra, pero no esconde las demás. Solo si fallan todas se
 * muestra el error. Sin API no hay tablero de ejemplo: una postura de
 * cumplimiento inventada es justo lo que esta pantalla no debe enseñar.
 */
export function useTablero(): CargaTablero {
  const [estado, setEstado] = useState<EstadoTablero>(() =>
    hayApi ? { estado: 'cargando' } : { estado: 'sin_api' },
  )
  const [actualizando, setActualizando] = useState(false)
  const { ronda, actualizar } = useAutoActualizar(hayApi)

  useEffect(() => {
    if (!hayApi) return

    const control = new AbortController()
    const señal = control.signal
    setActualizando(true)
    void Promise.allSettled([
      clienteApi.resumen(señal),
      clienteApi.listarHallazgos(señal),
      clienteApi.listarEjecuciones(señal),
      clienteApi.listarDecisiones(señal),
      clienteApi.listarEvidencia(señal),
    ]).then(([resumen, hallazgos, ejecuciones, decisiones, evidencia]) => {
      if (señal.aborted) return
      setActualizando(false)
      const datos: DatosTablero = {
        resumen: parte(resumen, (r) => r),
        hallazgos: parte(hallazgos, (r) => r.hallazgos),
        ejecuciones: parte(ejecuciones, (r) => r.ejecuciones),
        decisiones: parte(decisiones, (r) => r.decisiones),
        evidencia: parte(evidencia, (r) => r),
      }
      const fallo = Object.values(datos).find((p) => !p.ok)
      const todasFallaron = Object.values(datos).every((p) => !p.ok)
      if (todasFallaron) {
        // Con cifras ya en pantalla, un tropiezo al actualizar no las borra.
        setEstado((anterior) =>
          anterior.estado === 'listo'
            ? anterior
            : {
                estado: 'error',
                mensaje: fallo !== undefined && !fallo.ok ? fallo.mensaje : 'Error desconocido',
              },
        )
        return
      }
      setEstado({ estado: 'listo', datos })
    })

    return () => control.abort()
  }, [ronda])

  return { carga: estado, actualizar, actualizando }
}
