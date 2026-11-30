import { z } from 'zod'
import { Ambiente, Severidad, type NuevoHallazgo } from './esquemas.ts'

type Ambiente = z.infer<typeof Ambiente>
type Severidad = z.infer<typeof Severidad>

/**
 * Cambios hechos en GCP fuera del pipeline (DEV-45).
 *
 * GCP anota cada cambio de administración en el audit log (Admin Activity).
 * Un sink filtra los que hizo una persona y los manda a Pub/Sub, que se los
 * entrega a la API. Aquí cada uno se convierte en un hallazgo con origen
 * «Evento»: quién, qué, sobre qué recurso y cuándo.
 *
 * Complementa al drift, no lo sustituye: el audit log dice quién tocó algo, en
 * minutos, y ve recursos que Terraform no conoce; el drift confirma qué quedó
 * distinto del código.
 */

/** Lo que Pub/Sub manda en una suscripción push. */
export const EnvioPubSub = z.object({
  message: z.object({
    data: z.string().describe('La entrada del audit log, en JSON y base64'),
    messageId: z.string(),
    publishTime: z.string().optional(),
  }),
  subscription: z.string(),
})

/** Lo que se usa de una entrada del audit log; el resto se ignora. */
export const EntradaAuditoria = z.object({
  insertId: z.string().min(1),
  timestamp: z.string(),
  protoPayload: z.object({
    authenticationInfo: z.object({ principalEmail: z.string().optional() }).optional(),
    methodName: z.string().min(1),
    serviceName: z.string().min(1),
    resourceName: z.string().optional(),
  }),
})

export type EnvioPubSub = z.infer<typeof EnvioPubSub>
export type EntradaAuditoria = z.infer<typeof EntradaAuditoria>

export type CambioNube = {
  quien: string
  accion: string
  metodo: string
  servicio: string
  recurso: string
  cuando: string
  clave: string
}

/** Decodifica el mensaje de Pub/Sub. Null si no es una entrada de auditoría. */
export function leerCambio(envio: EnvioPubSub): CambioNube | null {
  let datos: unknown
  try {
    datos = JSON.parse(Buffer.from(envio.message.data, 'base64').toString('utf8'))
  } catch {
    return null
  }
  const entrada = EntradaAuditoria.safeParse(datos)
  if (!entrada.success) return null
  const { protoPayload: p, insertId, timestamp } = entrada.data
  return {
    quien: p.authenticationInfo?.principalEmail ?? 'desconocido',
    // «v1.compute.instances.setLabels» → «setLabels»
    accion: p.methodName.split('.').pop() ?? p.methodName,
    metodo: p.methodName,
    servicio: p.serviceName,
    recurso: recursoLegible(p.resourceName ?? p.serviceName),
    cuando: timestamp,
    // insertId es único por entrada del log: si Pub/Sub la reentrega, no se
    // duplica el hallazgo.
    clave: `gcp-auditoria-${insertId}`,
  }
}

/**
 * Quita el prefijo del proyecto: «projects/p/zones/z/instances/vm» →
 * «zones/z/instances/vm». El proyecto es siempre el mismo y alarga la
 * pantalla sin decir nada.
 */
export function recursoLegible(recurso: string): string {
  return recurso.replace(/^\/\/[^/]+\//, '').replace(/^projects\/[^/]+\//, '')
}

/** Una cuenta de servicio no es una persona: sus cambios vienen de un proceso. */
export function esCuentaDeServicio(correo: string): boolean {
  return correo.endsWith('.gserviceaccount.com')
}

/**
 * Qué tan grave es el cambio. Los permisos son lo más delicado: quien cambia
 * IAM puede darse cualquier otro acceso. Después, lo que toca red, datos,
 * llaves o secretos, y cualquier borrado.
 */
export function severidadDe(c: CambioNube): Severidad {
  const metodo = c.metodo.toLowerCase()
  if (metodo.includes('setiampolicy') || c.servicio === 'iam.googleapis.com') return 'Crítica'
  if (
    metodo.includes('delete') ||
    metodo.includes('firewall') ||
    ['sqladmin.googleapis.com', 'cloudkms.googleapis.com', 'secretmanager.googleapis.com'].includes(
      c.servicio,
    )
  ) {
    return 'Alta'
  }
  return 'Media'
}

export function hallazgoDeCambio(c: CambioNube, ambiente: Ambiente): NuevoHallazgo {
  return {
    // Ningún control del catálogo lo cubre: no es una regla rota, es un cambio
    // que se saltó el pipeline.
    control: null,
    titulo: `Cambio fuera de Terraform: ${c.accion}`,
    recurso: c.recurso,
    severidad: severidadDe(c),
    ambiente,
    origen: 'Evento',
    mensaje:
      `${c.quien} ejecutó ${c.metodo} sobre ${c.recurso} el ${c.cuando}, fuera del pipeline. ` +
      'Si el cambio es correcto, debe entrar por PR; si no, se revierte con Aplicar cambios.',
  }
}
