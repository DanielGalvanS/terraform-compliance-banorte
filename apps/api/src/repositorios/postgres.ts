import { and, asc, desc, eq, type SQL } from 'drizzle-orm'
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js'
import { decisiones, excepciones, hallazgos } from '../db/esquema.ts'
import type { DecisionAgente, HallazgoGuardado } from '../model/esquemas.ts'
import { coincideRecurso } from '../model/recursos.ts'
import { estadoVigente } from '../model/reglasExcepciones.ts'
import type { DecisionesRepositorio } from './decisionesRepositorio.ts'
import type { ExcepcionesRepositorio, ExcepcionGuardada } from './excepcionesRepositorio.ts'
import type { HallazgosRepositorio } from './hallazgosRepositorio.ts'

/**
 * Los repositorios sobre Postgres. Cumplen el mismo contrato que los de
 * memoria (las mismas pruebas corren contra los dos), así que las rutas no
 * saben cuál usan.
 *
 * Lo que la base filtra bien se filtra en SQL. La coincidencia de recursos
 * (dirección corta o con módulo) y el estado vigente de una excepción (que
 * depende de la fecha de hoy) se calculan con las mismas funciones que en
 * memoria, para que haya una sola versión de esas reglas.
 */

const iso = (fecha: Date) => fecha.toISOString()
const isoONulo = (fecha: Date | null) => (fecha === null ? null : fecha.toISOString())
const fechaONula = (texto: string | null) => (texto === null ? null : new Date(texto))
const todas = (condiciones: (SQL | undefined)[]) => and(...condiciones.filter((c) => c !== undefined))

type FilaHallazgo = typeof hallazgos.$inferSelect

function aHallazgo(fila: FilaHallazgo): HallazgoGuardado {
  const hallazgo: HallazgoGuardado = {
    id: fila.id,
    control: fila.control,
    titulo: fila.titulo,
    recurso: fila.recurso,
    severidad: fila.severidad,
    ambiente: fila.ambiente,
    origen: fila.origen,
    estado: fila.estado,
    mensaje: fila.mensaje,
    detectadoEn: iso(fila.detectadoEn),
  }
  // Opcional en el modelo: se omite en vez de mandarlo nulo.
  if (fila.detalle !== null) hallazgo.detalle = fila.detalle as HallazgoGuardado['detalle']
  return hallazgo
}

export function hallazgosEnPostgres(db: PostgresJsDatabase): HallazgosRepositorio {
  return {
    async listar(filtro) {
      const filas = await db
        .select()
        .from(hallazgos)
        .where(
          todas([
            filtro.severidad === undefined ? undefined : eq(hallazgos.severidad, filtro.severidad),
            filtro.ambiente === undefined ? undefined : eq(hallazgos.ambiente, filtro.ambiente),
            filtro.estado === undefined ? undefined : eq(hallazgos.estado, filtro.estado),
            filtro.control === undefined ? undefined : eq(hallazgos.control, filtro.control),
          ]),
        )
        .orderBy(asc(hallazgos.orden))
      return filas
        .map(aHallazgo)
        .filter((h) => filtro.recurso === undefined || coincideRecurso(h.recurso, filtro.recurso))
    },

    async obtener(id) {
      const [fila] = await db.select().from(hallazgos).where(eq(hallazgos.id, id))
      return fila === undefined ? null : aHallazgo(fila)
    },

    async crear(nuevo, clave) {
      const valores = {
        control: nuevo.control,
        titulo: nuevo.titulo,
        recurso: nuevo.recurso,
        severidad: nuevo.severidad,
        ambiente: nuevo.ambiente,
        origen: nuevo.origen,
        mensaje: nuevo.mensaje,
        claveIdempotencia: clave ?? null,
      }
      if (clave === undefined) {
        const [fila] = await db.insert(hallazgos).values(valores).returning()
        return { hallazgo: aHallazgo(fila!), yaExistia: false }
      }
      // Con clave, la base decide quién llegó primero: dos reintentos
      // simultáneos no pueden crear dos hallazgos.
      const [creado] = await db
        .insert(hallazgos)
        .values(valores)
        .onConflictDoNothing({ target: hallazgos.claveIdempotencia })
        .returning()
      if (creado !== undefined) return { hallazgo: aHallazgo(creado), yaExistia: false }
      const [existente] = await db.select().from(hallazgos).where(eq(hallazgos.claveIdempotencia, clave))
      return { hallazgo: aHallazgo(existente!), yaExistia: true }
    },

    async cambiarEstado(id, estado) {
      const [fila] = await db.update(hallazgos).set({ estado }).where(eq(hallazgos.id, id)).returning()
      return fila === undefined ? null : aHallazgo(fila)
    },
  }
}

type FilaExcepcion = typeof excepciones.$inferSelect

function aExcepcion(fila: FilaExcepcion): ExcepcionGuardada {
  return {
    id: fila.id,
    codigo: fila.codigo,
    control: fila.control,
    recurso: fila.recurso,
    ambiente: fila.ambiente,
    justificacion: fila.justificacion,
    solicitadaPor: fila.solicitadaPor,
    solicitanteSujeto: fila.solicitanteSujeto,
    aprobadorSolicitado: fila.aprobadorSolicitado,
    aprobadaPor: fila.aprobadaPor,
    comentarioDecision: fila.comentarioDecision,
    decididaEn: isoONulo(fila.decididaEn),
    revocadaPor: fila.revocadaPor,
    revocadaEn: isoONulo(fila.revocadaEn),
    motivoRevocacion: fila.motivoRevocacion,
    solicitadaEn: iso(fila.solicitadaEn),
    venceEl: fila.venceEl,
    estadoGuardado: fila.estadoGuardado,
    planRemediacion: fila.planRemediacion,
  }
}

export function excepcionesEnPostgres(db: PostgresJsDatabase): ExcepcionesRepositorio {
  return {
    async listar(filtro) {
      const filas = await db
        .select()
        .from(excepciones)
        .where(
          todas([
            filtro.ambiente === undefined ? undefined : eq(excepciones.ambiente, filtro.ambiente),
            filtro.control === undefined ? undefined : eq(excepciones.control, filtro.control),
          ]),
        )
        // La más reciente primero, como en memoria.
        .orderBy(desc(excepciones.orden))
      return filas
        .map(aExcepcion)
        .filter(
          (e) =>
            (filtro.recurso === undefined || coincideRecurso(e.recurso, filtro.recurso)) &&
            (filtro.estado === undefined ||
              estadoVigente(e.estadoGuardado, e.venceEl) === filtro.estado),
        )
    },

    async obtener(id) {
      const [fila] = await db.select().from(excepciones).where(eq(excepciones.id, id))
      return fila === undefined ? null : aExcepcion(fila)
    },

    async crear(datos) {
      const [fila] = await db
        .insert(excepciones)
        .values({
          control: datos.control,
          recurso: datos.recurso,
          ambiente: datos.ambiente,
          justificacion: datos.justificacion,
          solicitadaPor: datos.solicitadaPor,
          solicitanteSujeto: datos.solicitanteSujeto,
          aprobadorSolicitado: datos.aprobadorSolicitado,
          aprobadaPor: datos.aprobadaPor,
          solicitadaEn: new Date(datos.solicitadaEn),
          venceEl: datos.venceEl,
          planRemediacion: datos.planRemediacion,
          // Nunca nace activa: nada se exceptúa sin aprobación humana.
          estadoGuardado: 'Pendiente',
        })
        .returning()
      return aExcepcion(fila!)
    },

    async decidir(id, { estado, decididaPor, comentario, decididaEn }) {
      const [fila] = await db
        .update(excepciones)
        .set({
          estadoGuardado: estado,
          aprobadaPor: decididaPor,
          comentarioDecision: comentario,
          decididaEn: new Date(decididaEn),
        })
        .where(eq(excepciones.id, id))
        .returning()
      return fila === undefined ? null : aExcepcion(fila)
    },

    async revocar(id, { revocadaPor, motivo, revocadaEn }) {
      const [fila] = await db
        .update(excepciones)
        .set({
          estadoGuardado: 'Revocada',
          revocadaPor,
          revocadaEn: fechaONula(revocadaEn),
          motivoRevocacion: motivo,
        })
        .where(eq(excepciones.id, id))
        .returning()
      return fila === undefined ? null : aExcepcion(fila)
    },
  }
}

type FilaDecision = typeof decisiones.$inferSelect

function aDecision(fila: FilaDecision): DecisionAgente {
  return {
    id: fila.id,
    ejecucionId: fila.ejecucionId,
    fecha: fila.fecha,
    origen: fila.origen,
    ambiente: fila.ambiente,
    commit: fila.commit,
    resultadoCompuerta: fila.resultadoCompuerta,
    estado: fila.estado,
    resumen: fila.resumen,
    clasificaciones: fila.clasificaciones,
    herramientasUsadas: fila.herramientasUsadas,
    ajustes: fila.ajustes,
    modelo: fila.modelo,
    versionPrompt: fila.versionPrompt,
    hashEntradas: fila.hashEntradas,
    error: fila.error,
    registradaEn: iso(fila.registradaEn),
    registradaPor: fila.registradaPor,
  }
}

export function decisionesEnPostgres(db: PostgresJsDatabase): DecisionesRepositorio {
  return {
    async crear(datos) {
      const [fila] = await db
        .insert(decisiones)
        .values({
          id: datos.id,
          ejecucionId: datos.ejecucionId,
          fecha: datos.fecha,
          origen: datos.origen,
          ambiente: datos.ambiente,
          commit: datos.commit,
          resultadoCompuerta: datos.resultadoCompuerta,
          estado: datos.estado,
          resumen: datos.resumen,
          clasificaciones: datos.clasificaciones,
          herramientasUsadas: datos.herramientasUsadas,
          ajustes: datos.ajustes,
          modelo: datos.modelo,
          versionPrompt: datos.versionPrompt,
          hashEntradas: datos.hashEntradas,
          error: datos.error,
          registradaPor: datos.registradaPor,
        })
        .returning()
      return aDecision(fila!)
    },

    async obtener(id) {
      const [fila] = await db.select().from(decisiones).where(eq(decisiones.id, id))
      return fila === undefined ? null : aDecision(fila)
    },

    async porEjecucion(ejecucionId) {
      const [fila] = await db.select().from(decisiones).where(eq(decisiones.ejecucionId, ejecucionId))
      return fila === undefined ? null : aDecision(fila)
    },

    async listar(filtro) {
      const filas = await db
        .select()
        .from(decisiones)
        .where(
          todas([
            filtro.ejecucionId === undefined ? undefined : eq(decisiones.ejecucionId, filtro.ejecucionId),
            filtro.estado === undefined ? undefined : eq(decisiones.estado, filtro.estado),
          ]),
        )
        // De la más reciente a la más antigua.
        .orderBy(desc(decisiones.orden))
      return filas.map(aDecision)
    },
  }
}
