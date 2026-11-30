import { sql } from 'drizzle-orm'
import {
  bigint,
  date,
  jsonb,
  pgEnum,
  pgTable,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core'
import type { DecisionAgente } from '../model/esquemas.ts'

/**
 * Esquema de la base de cumplimiento, tal como lo crea
 * `migraciones/0001_inicial.sql`. Los dos tienen que coincidir: las pruebas de
 * los repositorios corren contra una base migrada y fallan si no.
 *
 * Solo lo que la API guarda: hallazgos, excepciones y decisiones del agente.
 * El catálogo vive en infra/policies/mappings.yaml (el mismo archivo de la
 * compuerta) y la evidencia en el bucket con retención, que impide alterarla.
 * La base es el índice consultable, no el registro inmutable.
 *
 * Todas las tablas llevan `id uuid`: los identificadores viajan entre el
 * pipeline, la API y la evidencia, y un entero autoincremental delataría
 * volumen y permitiría adivinar registros ajenos. `orden` es solo interno:
 * conserva el orden de llegada para listar igual que en memoria.
 */

export const severidad = pgEnum('severidad', ['Crítica', 'Alta', 'Media', 'Baja'])
export const ambiente = pgEnum('ambiente', ['Dev', 'QA', 'Prod'])
export const origen = pgEnum('origen', ['Plan', 'Drift', 'Evento', 'Auditoría'])
export const estadoHallazgo = pgEnum('estado_hallazgo', [
  'Abierto',
  'En remediación',
  'Excepción',
  'Cerrado',
])
export const estadoExcepcion = pgEnum('estado_excepcion', [
  'Pendiente',
  'Activa',
  'Vencida',
  'Rechazada',
  'Revocada',
])
export const resultadoCompuerta = pgEnum('resultado_compuerta', ['conforme', 'bloqueado', 'error'])
export const estadoDecision = pgEnum('estado_decision', [
  'analizado',
  'sin_violaciones',
  'sin_analisis',
  'error_agente',
])

const marcaDeTiempo = (nombre: string) => timestamp(nombre, { withTimezone: true, mode: 'date' })

export const hallazgos = pgTable('hallazgos', {
  id: uuid('id').primaryKey().defaultRandom(),
  orden: bigint('orden', { mode: 'number' }).generatedAlwaysAsIdentity(),
  control: text('control'),
  titulo: text('titulo').notNull(),
  recurso: text('recurso').notNull(),
  severidad: severidad('severidad').notNull(),
  ambiente: ambiente('ambiente').notNull(),
  origen: origen('origen').notNull(),
  estado: estadoHallazgo('estado').notNull().default('Abierto'),
  mensaje: text('mensaje').notNull(),
  detalle: jsonb('detalle'),
  detectadoEn: marcaDeTiempo('detectado_en').notNull().defaultNow(),
  /** Evita duplicar un hallazgo si el pipeline reintenta. */
  claveIdempotencia: text('clave_idempotencia').unique(),
})

export const excepciones = pgTable('excepciones', {
  id: uuid('id').primaryKey().defaultRandom(),
  orden: bigint('orden', { mode: 'number' }).generatedAlwaysAsIdentity(),
  /** Lo pone la base (EXC-1048, EXC-1049…), sin huecos por concurrencia. */
  codigo: text('codigo')
    .notNull()
    .unique()
    .default(sql`'EXC-' || nextval('excepciones_codigo')`),
  control: text('control').notNull(),
  recurso: text('recurso').notNull(),
  ambiente: ambiente('ambiente').notNull(),
  justificacion: text('justificacion').notNull(),
  solicitadaPor: text('solicitada_por').notNull(),
  solicitanteSujeto: text('solicitante_sujeto'),
  aprobadorSolicitado: text('aprobador_solicitado').notNull(),
  aprobadaPor: text('aprobada_por'),
  comentarioDecision: text('comentario_decision'),
  decididaEn: marcaDeTiempo('decidida_en'),
  revocadaPor: text('revocada_por'),
  revocadaEn: marcaDeTiempo('revocada_en'),
  motivoRevocacion: text('motivo_revocacion'),
  solicitadaEn: marcaDeTiempo('solicitada_en').notNull(),
  venceEl: date('vence_el', { mode: 'string' }).notNull(),
  estadoGuardado: estadoExcepcion('estado_guardado').notNull().default('Pendiente'),
  planRemediacion: text('plan_remediacion'),
})

export const decisiones = pgTable('decisiones', {
  id: uuid('id').primaryKey(),
  orden: bigint('orden', { mode: 'number' }).generatedAlwaysAsIdentity(),
  ejecucionId: text('ejecucion_id').notNull().unique(),
  fecha: text('fecha').notNull(),
  origen: origen('origen').notNull(),
  ambiente: ambiente('ambiente').notNull(),
  commit: text('commit').notNull(),
  resultadoCompuerta: resultadoCompuerta('resultado_compuerta').notNull(),
  estado: estadoDecision('estado').notNull(),
  resumen: text('resumen').notNull(),
  clasificaciones: jsonb('clasificaciones')
    .$type<DecisionAgente['clasificaciones']>()
    .notNull()
    .default([]),
  herramientasUsadas: text('herramientas_usadas').array().notNull().default([]),
  ajustes: text('ajustes').array().notNull().default([]),
  modelo: text('modelo'),
  versionPrompt: text('version_prompt').notNull(),
  hashEntradas: text('hash_entradas').notNull(),
  error: text('error'),
  registradaEn: marcaDeTiempo('registrada_en').notNull().defaultNow(),
  registradaPor: text('registrada_por').notNull(),
})
