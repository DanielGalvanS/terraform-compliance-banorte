import { z } from 'zod'
import { leerServicios } from './auth/verificador.ts'

/**
 * Configuración del proceso. Se valida al arrancar: un servicio que arranca
 * con una variable mal puesta falla más tarde y más lejos del error.
 */
const esquema = z.object({
  PUERTO: z.coerce.number().int().positive().default(8080),
  HOST: z.string().default('127.0.0.1'),
  NIVEL_LOG: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace']).default('info'),
  /**
   * Catálogo de controles. Es el MISMO archivo que evalúa la compuerta de
   * políticas: si la API tuviera su propia copia, podrían discrepar y la
   * pantalla mostraría controles que no bloquean nada.
   */
  RUTA_CATALOGO: z.string().default('../../infra/policies/mappings.yaml'),
  /** Orígenes del navegador autorizados, separados por coma. */
  ORIGENES_PERMITIDOS: z
    .string()
    .default('http://localhost:5173,http://127.0.0.1:5173')
    .transform((valor) => valor.split(',').map((o) => o.trim()).filter(Boolean)),
  /** Ausente mientras no exista la base; los repositorios usan memoria. */
  DATABASE_URL: z.string().optional(),
  /**
   * Bucket con retención donde se escribe la evidencia (módulo
   * infra/modules/logging). Sin él, la evidencia vive en memoria: detecta una
   * alteración, pero no la impide ni sobrevive a un reinicio.
   */
  EVIDENCIA_BUCKET: z.string().min(3).optional(),
  /**
   * `local` firma y verifica tokens con un secreto propio y habilita los
   * usuarios de demostración. `jwks` verifica tokens del proveedor de
   * identidad con sus llaves públicas; es el modo de cualquier ambiente real.
   */
  AUTH_MODO: z.enum(['local', 'jwks']).default('local'),
  /**
   * Secreto de los tokens locales. Si falta, se genera uno al azar en cada
   * arranque: los tokens de /sesion funcionan, pero no sobreviven a un
   * reinicio. Se fija solo para emitir tokens de servicio con `npm run token`.
   */
  AUTH_SECRETO: z.string().min(32, 'AUTH_SECRETO necesita al menos 32 caracteres').optional(),
  AUTH_JWKS_URL: z.url().optional(),
  AUTH_EMISOR: z.string().optional(),
  AUTH_AUDIENCIA: z.string().optional(),
  /**
   * Cuentas de servicio de Google que pueden llamar a la API, y con qué rol:
   * `correo=Pipeline,correo=Agente`. Se identifican con un ID token de Google
   * (en GitHub Actions, por Workload Identity Federation). Sin esta variable,
   * ninguna cuenta de servicio entra.
   */
  AUTH_SERVICIOS: z.string().optional(),
  /** La audiencia que deben traer esos tokens: un token para otro servicio no sirve aquí. */
  AUTH_SERVICIOS_AUDIENCIA: z.string().min(1).default('compliance-ops-api'),
  /** Ambiente que registra la API en los hallazgos que detecta ella misma (cambios en GCP). */
  AMBIENTE: z.enum(['Dev', 'QA', 'Prod']).default('Dev'),
  /**
   * Webhook de Slack para avisar de cambios hechos fuera de Terraform. Es un
   * secreto: en Cloud Run llega de Secret Manager. Sin él, no se avisa.
   */
  SLACK_WEBHOOK_DRIFT: z.url().optional(),
  /**
   * Token de GitHub de grano fino, solo con Actions de este repositorio, para
   * lanzar drift.yml. Es un secreto: llega de Secret Manager. Sin él, la API
   * registra los cambios pero no lanza el drift.
   */
  GITHUB_TOKEN_DRIFT: z.string().min(20).optional(),
  /** `dueño/repositorio` donde vive drift.yml. */
  GITHUB_REPOSITORIO: z
    .string()
    .regex(/^[\w.-]+\/[\w.-]+$/, 'Debe ser dueño/repositorio')
    .optional(),
}).superRefine((c, contexto) => {
  // Los usuarios de demostración aceptan una contraseña conocida. Junto a
  // datos reales serían una puerta abierta, así que esa combinación no arranca.
  if (c.AUTH_MODO === 'local' && c.DATABASE_URL !== undefined) {
    contexto.addIssue({
      code: 'custom',
      path: ['AUTH_MODO'],
      message: 'El modo local no se permite con base de datos real; usa AUTH_MODO=jwks',
    })
  }
  if (c.AUTH_SERVICIOS !== undefined) {
    try {
      leerServicios(c.AUTH_SERVICIOS)
    } catch (error) {
      contexto.addIssue({ code: 'custom', path: ['AUTH_SERVICIOS'], message: (error as Error).message })
    }
  }
  if (c.GITHUB_TOKEN_DRIFT !== undefined && c.GITHUB_REPOSITORIO === undefined) {
    contexto.addIssue({
      code: 'custom',
      path: ['GITHUB_REPOSITORIO'],
      message: 'Con GITHUB_TOKEN_DRIFT hace falta saber a qué repositorio pedirle el drift',
    })
  }
  if (c.AUTH_MODO === 'jwks') {
    for (const campo of ['AUTH_JWKS_URL', 'AUTH_EMISOR', 'AUTH_AUDIENCIA'] as const) {
      if (c[campo] === undefined) {
        contexto.addIssue({ code: 'custom', path: [campo], message: 'Obligatorio con AUTH_MODO=jwks' })
      }
    }
  }
})

export type Config = z.infer<typeof esquema>

export function cargarConfig(entorno: NodeJS.ProcessEnv = process.env): Config {
  const resultado = esquema.safeParse(entorno)
  if (!resultado.success) {
    const detalle = resultado.error.issues
      .map((issue) => `  ${issue.path.join('.')}: ${issue.message}`)
      .join('\n')
    throw new Error(`Configuración inválida:\n${detalle}`)
  }
  return resultado.data
}
