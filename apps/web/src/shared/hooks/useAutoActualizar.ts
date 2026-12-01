import { useCallback, useEffect, useState } from 'react'

/**
 * Cada cuánto se vuelven a pedir los datos mientras la pantalla está abierta.
 * Con un puñado de personas son unas pocas peticiones por minuto: nada para
 * la API.
 */
export const INTERVALO_ACTUALIZACION_MS = 30_000

/**
 * Reloj para volver a cargar los datos sin recargar la página (recargar
 * cierra la sesión: el token vive solo en memoria, a propósito).
 *
 * Devuelve `ronda`, que sube en cada tic o al pedirlo con `actualizar`; los
 * hooks de carga la ponen en las dependencias de su efecto. Solo cuenta
 * mientras la pestaña se ve: en segundo plano no pide nada, y al volver
 * actualiza de inmediato, para no mostrar datos viejos.
 */
export function useAutoActualizar(activo: boolean, cadaMs: number = INTERVALO_ACTUALIZACION_MS) {
  const [ronda, setRonda] = useState(0)
  const actualizar = useCallback(() => setRonda((r) => r + 1), [])

  useEffect(() => {
    if (!activo) return
    const visible = () => document.visibilityState === 'visible'
    const reloj = window.setInterval(() => {
      if (visible()) actualizar()
    }, cadaMs)
    const alVolver = () => {
      if (visible()) actualizar()
    }
    document.addEventListener('visibilitychange', alVolver)
    return () => {
      window.clearInterval(reloj)
      document.removeEventListener('visibilitychange', alVolver)
    }
  }, [activo, cadaMs, actualizar])

  return { ronda, actualizar }
}
