import { useEffect, useState } from 'react'
import { clienteApi, hayApi } from '@/shared/api'
import type { Fuente } from '@/shared/ui'
import { inventoryRepository } from '../api/inventoryRepository'
import { desdeApi } from '../api/mapeo'
import type { Resource } from '../model'

export type EstadoInventario =
  | { estado: 'cargando' }
  | {
      estado: 'listo'
      recursos: Resource[]
      fuente: Fuente
    }
  | { estado: 'error'; mensaje: string }

export function useInventario(): EstadoInventario {
  const [estado, setEstado] = useState<EstadoInventario>(() =>
    hayApi
      ? { estado: 'cargando' }
      : {
          estado: 'listo',
          recursos: inventoryRepository.getResources(),
          fuente: 'ejemplo',
        },
  )

  useEffect(() => {
    if (!hayApi) return

    const control = new AbortController()
    clienteApi
      .listarRecursos(control.signal)
      .then((respuesta) => {
        setEstado({
          estado: 'listo',
          recursos: respuesta.recursos.map(desdeApi),
          // Llega de la API, pero la API todavía sirve recursos de ejemplo
          // (recursosDeEjemplo en apps/api/src/app.ts), no el estado real de
          // Terraform. Marcarlo «en vivo» haría pasar datos inventados por
          // reales.
          fuente: 'ejemplo',
        })
      })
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
