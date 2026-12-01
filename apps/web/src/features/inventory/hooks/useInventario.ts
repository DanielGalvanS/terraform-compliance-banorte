import { useEffect, useState } from 'react'
import { clienteApi, hayApi } from '@/shared/api'
import type { Fuente } from '@/shared/ui'
import { inventoryRepository } from '../api/inventoryRepository'
import { desdeApi, fotoDesdeApi } from '../api/mapeo'
import type { InventoryPhoto, Resource } from '../model'

export type EstadoInventario =
  | { estado: 'cargando' }
  | {
      estado: 'listo'
      recursos: Resource[]
      fuente: Fuente
      /** De qué corridas salió lo que se muestra; vacío si son datos de ejemplo. */
      fotos: InventoryPhoto[]
    }
  /** Hay API y base de datos, pero el pipeline todavía no manda el inventario. */
  | { estado: 'sin_foto' }
  | { estado: 'error'; mensaje: string }

/**
 * Carga el inventario de la API.
 *
 * Los recursos salen de la foto del estado de Terraform que manda el pipeline
 * (drift.yml y apply.yml). La API dice de dónde vienen: `estado` es esa foto;
 * `ejemplo`, sus recursos de demostración cuando corre sin base de datos; y
 * `sin_foto`, que todavía no hay ninguna. Solo lo primero se marca en vivo.
 */
export function useInventario(): EstadoInventario {
  const [estado, setEstado] = useState<EstadoInventario>(() =>
    hayApi
      ? { estado: 'cargando' }
      : {
          estado: 'listo',
          recursos: inventoryRepository.getResources(),
          fuente: 'ejemplo',
          fotos: [],
        },
  )

  useEffect(() => {
    if (!hayApi) return

    const control = new AbortController()
    clienteApi
      .listarRecursos(control.signal)
      .then((respuesta) => {
        if (respuesta.fuente === 'sin_foto') {
          setEstado({ estado: 'sin_foto' })
          return
        }
        setEstado({
          estado: 'listo',
          recursos: respuesta.recursos.map(desdeApi),
          fuente: respuesta.fuente === 'estado' ? 'api' : 'ejemplo',
          fotos: respuesta.fotos.map(fotoDesdeApi),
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
