import { z } from 'zod'
import { Ambiente } from './esquemas.ts'

/**
 * De dónde salió una foto del inventario.
 *
 * - `drift`: la comparación programada, que ya lee el estado de Terraform.
 * - `apply`: justo después de aplicar un plan aprobado.
 * - `manual`: alguien corrió el script a mano.
 */
export const OrigenInventario = z.enum(['drift', 'apply', 'manual'])

/**
 * Un recurso tal como lo declara el estado de Terraform.
 *
 * Solo metadatos de inventario. El estado trae llaves, certificados, IPs y
 * correos; nada de eso cabe aquí porque el esquema no tiene dónde ponerlo, y
 * los campos que sí hay están acotados en tamaño.
 */
export const RecursoInventario = z.object({
  direccion: z.string().min(1).max(300).describe('Dirección en Terraform, con su módulo'),
  nombre: z.string().min(1).max(200),
  tipo: z.string().min(1).max(100),
  modulo: z.string().min(1).max(100).describe('Carpeta de infra/modules, o «raíz»'),
  proveedor: z.string().min(1).max(100),
  ubicacion: z.string().max(100).nullable().default(null).describe('Región, zona o ubicación'),
  etiquetas: z
    .record(z.string().max(63), z.string().max(63))
    .default({})
    .refine((e) => Object.keys(e).length <= 64, 'Demasiadas etiquetas'),
})

/**
 * La foto completa del inventario de un ambiente. Reemplaza a la anterior: el
 * inventario es lo que hay ahora, no un historial.
 */
export const NuevaFotoInventario = z.object({
  origen: OrigenInventario,
  commit: z.string().min(1).max(100),
  url: z.url().max(500).describe('La corrida de GitHub Actions que tomó la foto'),
  tomadaEn: z.iso.datetime({ offset: true }),
  recursos: z.array(RecursoInventario).max(2000),
})

/** Lo que se sabe de una foto, sin la lista de recursos. */
export const FotoInventario = z.object({
  ambiente: Ambiente,
  origen: OrigenInventario,
  commit: z.string(),
  url: z.string(),
  tomadaEn: z.string(),
  total: z.number().int().describe('Recursos en la foto'),
  registradaEn: z.string().describe('Fecha ISO 8601 en que la API la recibió'),
  registradaPor: z.string().describe('Identidad del token que la envió'),
})

export type OrigenInventario = z.infer<typeof OrigenInventario>
export type RecursoInventario = z.infer<typeof RecursoInventario>
export type NuevaFotoInventario = z.infer<typeof NuevaFotoInventario>
export type FotoInventario = z.infer<typeof FotoInventario>

/** Una foto guardada, con sus recursos. */
export type FotoGuardada = Omit<FotoInventario, 'total'> & { recursos: RecursoInventario[] }

export type Motivo = { campo: string; mensaje: string }

/** Lo que zod no expresa: dos recursos no pueden compartir dirección. */
export function validarFoto(foto: NuevaFotoInventario): Motivo[] {
  const vistas = new Set<string>()
  for (const [i, recurso] of foto.recursos.entries()) {
    if (vistas.has(recurso.direccion)) {
      return [{ campo: `recursos.${i}`, mensaje: `La dirección ${recurso.direccion} está repetida` }]
    }
    vistas.add(recurso.direccion)
  }
  return []
}
