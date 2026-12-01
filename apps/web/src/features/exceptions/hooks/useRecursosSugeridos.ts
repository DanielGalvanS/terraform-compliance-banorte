import { useEffect, useState } from 'react'
import { clienteApi, hayApi } from '@/shared/api'
import { exceptionsRepository } from '../api/exceptionsRepository'

/**
 * Recursos que se sugieren al pedir una excepción.
 *
 * Con API son los recursos que tienen hallazgos sin cerrar: son los únicos
 * para los que una excepción cambia algo. Sin API, los del prototipo. Si la
 * consulta falla no hay sugerencias, pero el campo se puede escribir igual.
 */
export function useRecursosSugeridos(): string[] {
  const [recursos, setRecursos] = useState<string[]>(() =>
    hayApi ? [] : exceptionsRepository.getResourceCatalog(),
  )

  useEffect(() => {
    if (!hayApi) return

    const control = new AbortController()
    clienteApi
      .listarHallazgos(control.signal)
      .then((respuesta) => {
        const abiertos = respuesta.hallazgos.filter((h) => h.estado !== 'Cerrado')
        setRecursos([...new Set(abiertos.map((h) => h.recurso))].sort())
      })
      .catch(() => {
        // Sin sugerencias; el campo sigue siendo de texto libre.
      })

    return () => control.abort()
  }, [])

  return recursos
}
