import { readdir, readFile } from 'node:fs/promises'
import { drizzle, type PostgresJsDatabase } from 'drizzle-orm/postgres-js'
import postgres, { type Sql } from 'postgres'

export type Base = {
  sql: Sql
  db: PostgresJsDatabase
  cerrar(): Promise<void>
}

const CARPETA_MIGRACIONES = new URL('./migraciones/', import.meta.url)

/**
 * Número fijo para el candado de migración. Con varias instancias arrancando
 * a la vez, solo una migra; las demás esperan y luego ven todo aplicado.
 */
const CANDADO_MIGRACION = 4_300_043

/**
 * Abre la conexión. La URL trae `sslmode=require` en dev: la instancia de
 * Cloud SQL rechaza conexiones sin cifrar.
 */
export function conectar(url: string): Base {
  const sql = postgres(url, {
    // Pocas: Cloud Run escala por instancias, y cada una abre las suyas.
    max: 5,
    // Los NOTICE de Postgres (por ejemplo, «ya existe») no son errores.
    onnotice: () => {},
  })
  return { sql, db: drizzle(sql), cerrar: () => sql.end({ timeout: 5 }) }
}

/**
 * Aplica las migraciones pendientes, en orden de nombre, cada una en su
 * transacción. Guarda cuáles se aplicaron en `migraciones`.
 *
 * Una migración aplicada no se edita: si hay que cambiar algo, va en un
 * archivo nuevo. Si alguien la editara, aquí no se volvería a correr y la
 * base quedaría distinta del código; por eso se guarda también su contenido.
 */
export async function migrar(sql: Sql): Promise<string[]> {
  const archivos = (await readdir(CARPETA_MIGRACIONES)).filter((a) => a.endsWith('.sql')).sort()
  const aplicadasAhora: string[] = []

  await sql.begin(async (tx) => {
    // Candado de transacción: se suelta solo al terminar, aunque algo falle.
    await tx`select pg_advisory_xact_lock(${CANDADO_MIGRACION})`
    await tx`
      create table if not exists migraciones (
        nombre text primary key,
        contenido text not null,
        aplicada_en timestamptz not null default now()
      )
    `
    const filas = await tx<{ nombre: string; contenido: string }[]>`select nombre, contenido from migraciones`
    const aplicadas = new Map(filas.map((f) => [f.nombre, f.contenido]))

    for (const archivo of archivos) {
      const contenido = await readFile(new URL(archivo, CARPETA_MIGRACIONES), 'utf8')
      const previa = aplicadas.get(archivo)
      if (previa !== undefined) {
        if (previa !== contenido) {
          throw new Error(
            `La migración ${archivo} cambió después de aplicarse. Las migraciones no se editan: ` +
              'agrega un archivo nuevo.',
          )
        }
        continue
      }
      await tx.unsafe(contenido)
      await tx`insert into migraciones (nombre, contenido) values (${archivo}, ${contenido})`
      aplicadasAhora.push(archivo)
    }
  })

  return aplicadasAhora
}
