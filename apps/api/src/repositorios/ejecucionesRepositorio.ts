import { randomUUID } from 'node:crypto'
import { and, desc, eq, type SQL } from 'drizzle-orm'
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js'
import { ejecuciones } from '../db/esquema.ts'
import type { Ejecucion, FiltroEjecuciones, NuevaEjecucion } from '../model/esquemas.ts'

/**
 * Corridas del pipeline. Corresponde a la tabla `ejecuciones`.
 *
 * Solo se agregan: una corrida registrada no se edita. Con la misma `clave`
 * (un reintento del pipeline) se devuelve la que ya estaba, en vez de
 * duplicarla.
 */
export type EjecucionesRepositorio = {
  registrar(
    nueva: NuevaEjecucion,
    registradaPor: string,
  ): Promise<{ ejecucion: Ejecucion; yaExistia: boolean }>
  obtener(id: string): Promise<Ejecucion | null>
  /** De la más reciente a la más antigua. */
  listar(filtro: FiltroEjecuciones): Promise<Ejecucion[]>
}

const coincide = (e: Ejecucion, f: FiltroEjecuciones) =>
  (f.tipo === undefined || e.tipo === f.tipo) &&
  (f.ambiente === undefined || e.ambiente === f.ambiente) &&
  (f.resultado === undefined || e.resultado === f.resultado) &&
  (f.pullRequest === undefined || e.pullRequest === f.pullRequest)

export function ejecucionesEnMemoria(): EjecucionesRepositorio {
  const todas: Ejecucion[] = []

  return {
    async registrar(nueva, registradaPor) {
      const existente = todas.find((e) => e.clave === nueva.clave)
      if (existente !== undefined) return { ejecucion: existente, yaExistia: true }
      const ejecucion: Ejecucion = {
        ...nueva,
        id: randomUUID(),
        registradaEn: new Date().toISOString(),
        registradaPor,
      }
      todas.push(ejecucion)
      return { ejecucion, yaExistia: false }
    },

    async obtener(id) {
      return todas.find((e) => e.id === id) ?? null
    },

    async listar(filtro) {
      return todas.filter((e) => coincide(e, filtro)).reverse()
    },
  }
}

type Fila = typeof ejecuciones.$inferSelect

function aEjecucion(fila: Fila): Ejecucion {
  return {
    id: fila.id,
    clave: fila.clave,
    tipo: fila.tipo,
    ambiente: fila.ambiente,
    resultado: fila.resultado,
    commit: fila.commit,
    pullRequest: fila.pullRequest,
    lanzadaPor: fila.lanzadaPor,
    aprobadaPor: fila.aprobadaPor,
    comentarioAprobacion: fila.comentarioAprobacion,
    huellaPlan: fila.huellaPlan,
    violaciones: fila.violaciones,
    recursos: fila.recursos,
    url: fila.url,
    fecha: fila.fecha,
    registradaEn: fila.registradaEn.toISOString(),
    registradaPor: fila.registradaPor,
  }
}

export function ejecucionesEnPostgres(db: PostgresJsDatabase): EjecucionesRepositorio {
  return {
    async registrar(nueva, registradaPor) {
      // La base decide quién llegó primero: dos reintentos simultáneos no
      // pueden registrar la misma corrida dos veces.
      const [creada] = await db
        .insert(ejecuciones)
        .values({ ...nueva, registradaPor })
        .onConflictDoNothing({ target: ejecuciones.clave })
        .returning()
      if (creada !== undefined) return { ejecucion: aEjecucion(creada), yaExistia: false }
      const [existente] = await db.select().from(ejecuciones).where(eq(ejecuciones.clave, nueva.clave))
      return { ejecucion: aEjecucion(existente!), yaExistia: true }
    },

    async obtener(id) {
      const [fila] = await db.select().from(ejecuciones).where(eq(ejecuciones.id, id))
      return fila === undefined ? null : aEjecucion(fila)
    },

    async listar(f) {
      const condiciones = [
        f.tipo === undefined ? undefined : eq(ejecuciones.tipo, f.tipo),
        f.ambiente === undefined ? undefined : eq(ejecuciones.ambiente, f.ambiente),
        f.resultado === undefined ? undefined : eq(ejecuciones.resultado, f.resultado),
        f.pullRequest === undefined ? undefined : eq(ejecuciones.pullRequest, f.pullRequest),
      ].filter((c): c is SQL => c !== undefined)
      const filas = await db
        .select()
        .from(ejecuciones)
        .where(and(...condiciones))
        .orderBy(desc(ejecuciones.orden))
      return filas.map(aEjecucion)
    },
  }
}
