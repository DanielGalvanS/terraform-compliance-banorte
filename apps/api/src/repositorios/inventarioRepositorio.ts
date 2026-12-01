import { eq } from 'drizzle-orm'
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js'
import { inventarios } from '../db/esquema.ts'
import type { FotoGuardada, NuevaFotoInventario } from '../model/inventario.ts'

type Ambiente = FotoGuardada['ambiente']

/**
 * Fotos del inventario, una por ambiente. Corresponde a la tabla
 * `inventarios`.
 *
 * Guardar reemplaza: el inventario describe lo que el estado de Terraform
 * declara ahora. El historial de cambios ya vive en las corridas del pipeline
 * y en la evidencia.
 */
export type InventarioRepositorio = {
  guardar(ambiente: Ambiente, foto: NuevaFotoInventario, registradaPor: string): Promise<FotoGuardada>
  obtener(ambiente: Ambiente): Promise<FotoGuardada | null>
  /** Todas las fotos, en orden de ambiente. */
  listar(): Promise<FotoGuardada[]>
}

const ORDEN: Ambiente[] = ['Dev', 'QA', 'Prod']

export function inventarioEnMemoria(): InventarioRepositorio {
  const fotos = new Map<Ambiente, FotoGuardada>()

  return {
    async guardar(ambiente, foto, registradaPor) {
      const guardada: FotoGuardada = {
        ambiente,
        origen: foto.origen,
        commit: foto.commit,
        url: foto.url,
        tomadaEn: foto.tomadaEn,
        recursos: foto.recursos,
        registradaEn: new Date().toISOString(),
        registradaPor,
      }
      fotos.set(ambiente, guardada)
      return guardada
    },

    async obtener(ambiente) {
      return fotos.get(ambiente) ?? null
    },

    async listar() {
      return ORDEN.flatMap((ambiente) => {
        const foto = fotos.get(ambiente)
        return foto === undefined ? [] : [foto]
      })
    },
  }
}

type Fila = typeof inventarios.$inferSelect

function aFoto(fila: Fila): FotoGuardada {
  return {
    ambiente: fila.ambiente,
    origen: fila.origen,
    commit: fila.commit,
    url: fila.url,
    tomadaEn: fila.tomadaEn,
    recursos: fila.recursos,
    registradaEn: fila.registradaEn.toISOString(),
    registradaPor: fila.registradaPor,
  }
}

export function inventarioEnPostgres(db: PostgresJsDatabase): InventarioRepositorio {
  return {
    async guardar(ambiente, foto, registradaPor) {
      const valores = {
        origen: foto.origen,
        commit: foto.commit,
        url: foto.url,
        tomadaEn: foto.tomadaEn,
        recursos: foto.recursos,
        registradaEn: new Date(),
        registradaPor,
      }
      // Una fila por ambiente: la base resuelve dos envíos simultáneos, y el
      // que llega después es el que queda.
      const [fila] = await db
        .insert(inventarios)
        .values({ ambiente, ...valores })
        .onConflictDoUpdate({ target: inventarios.ambiente, set: valores })
        .returning()
      return aFoto(fila!)
    },

    async obtener(ambiente) {
      const [fila] = await db.select().from(inventarios).where(eq(inventarios.ambiente, ambiente))
      return fila === undefined ? null : aFoto(fila)
    },

    async listar() {
      const filas = await db.select().from(inventarios)
      return filas.map(aFoto).sort((a, b) => ORDEN.indexOf(a.ambiente) - ORDEN.indexOf(b.ambiente))
    },
  }
}
