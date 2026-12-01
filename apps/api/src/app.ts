import { randomBytes } from 'node:crypto'
import fastifyCors from '@fastify/cors'
import fastifySwagger from '@fastify/swagger'
import fastifySwaggerUi from '@fastify/swagger-ui'
import Fastify from 'fastify'
import {
  jsonSchemaTransform,
  serializerCompiler,
  validatorCompiler,
  type ZodTypeProvider,
} from 'fastify-type-provider-zod'
import { z } from 'zod'
import { registrarAutenticacion } from './auth/autorizacion.ts'
import {
  leerServicios,
  verificadorCompuesto,
  verificadorJwks,
  verificadorLocal,
  verificadorServicios,
  type Verificador,
} from './auth/verificador.ts'
import type { Config } from './config.ts'
import { conectar, migrar } from './db/conexion.ts'
import { almacenGcs, EvidenciaNoDisponible } from './repositorios/almacenObjetos.ts'
import { cargarCatalogo } from './repositorios/catalogoRepositorio.ts'
import {
  decisionesEnMemoria,
  type DecisionesRepositorio,
} from './repositorios/decisionesRepositorio.ts'
import {
  evidenciaEnBucket,
  evidenciaEnMemoria,
  type EvidenciaRepositorio,
} from './repositorios/evidenciaRepositorio.ts'
import {
  excepcionesEnMemoria,
  type ExcepcionesRepositorio,
} from './repositorios/excepcionesRepositorio.ts'
import {
  repositorioEnMemoria,
  type HallazgosRepositorio,
} from './repositorios/hallazgosRepositorio.ts'
import {
  inventarioEnMemoria,
  inventarioEnPostgres,
  type InventarioRepositorio,
} from './repositorios/inventarioRepositorio.ts'
import {
  excepcionesDeEjemplo,
  hallazgosDeEjemplo,
  recursosDeEjemplo,
} from './repositorios/semilla.ts'
import {
  ejecucionesEnMemoria,
  ejecucionesEnPostgres,
  type EjecucionesRepositorio,
} from './repositorios/ejecucionesRepositorio.ts'
import {
  decisionesEnPostgres,
  excepcionesEnPostgres,
  hallazgosEnPostgres,
} from './repositorios/postgres.ts'
import { rutasCatalogo } from './rutas/catalogo.ts'
import { rutasDecisiones } from './rutas/decisiones.ts'
import { rutasEjecuciones } from './rutas/ejecuciones.ts'
import { rutasNube } from './rutas/nube.ts'
import {
  avisadorSlack,
  lanzadorGithub,
  type Avisador,
  type LanzadorDrift,
} from './servicios/avisos.ts'
import { rutasEvidencia } from './rutas/evidencia.ts'
import { rutasExcepciones } from './rutas/excepciones.ts'
import { rutasRecursos } from './rutas/recursos.ts'
import { rutasHallazgos } from './rutas/hallazgos.ts'
import { rutasReportes } from './rutas/reportes.ts'
import { rutasResumen } from './rutas/resumen.ts'
import { rutasIdentidad } from './rutas/identidad.ts'
import { rutasSesion } from './rutas/sesion.ts'

export const PREFIJO = '/api/v1'

type Opciones = {
  config: Config
  /** Permiten inyectar otros repositorios en las pruebas. */
  hallazgos?: HallazgosRepositorio
  excepciones?: ExcepcionesRepositorio
  evidencia?: EvidenciaRepositorio
  decisiones?: DecisionesRepositorio
  ejecuciones?: EjecucionesRepositorio
  inventario?: InventarioRepositorio
  verificador?: Verificador
  /** Para probar los avisos sin Slack ni GitHub. */
  avisador?: Avisador
  lanzador?: LanzadorDrift
}

/**
 * Construye el servidor sin arrancarlo.
 *
 * Separarlo de `main.ts` permite que las pruebas lo levanten en memoria con
 * `app.inject()`, sin abrir un puerto ni depender del entorno.
 */
/**
 * El secreto de los tokens locales. Si no se fijó, uno al azar por proceso:
 * un secreto escrito en el código sería el mismo en todas las copias del
 * repositorio, y cualquiera podría firmar tokens válidos.
 */
export function secretoLocal(config: Config): string {
  return config.AUTH_SECRETO ?? randomBytes(32).toString('hex')
}

function construirVerificador(config: Config, secreto: string): Verificador {
  const personas =
    config.AUTH_MODO === 'jwks'
      ? verificadorJwks({
          // cargarConfig ya exige los tres en modo jwks.
          url: config.AUTH_JWKS_URL!,
          emisor: config.AUTH_EMISOR!,
          audiencia: config.AUTH_AUDIENCIA!,
        })
      : verificadorLocal(secreto)
  if (config.AUTH_SERVICIOS === undefined) return personas
  // Personas por su proveedor de identidad; el pipeline por su cuenta de
  // servicio de Google. Cada uno con su emisor: un token solo vale en uno.
  return verificadorCompuesto([
    personas,
    verificadorServicios({
      cuentas: leerServicios(config.AUTH_SERVICIOS),
      audiencia: config.AUTH_SERVICIOS_AUDIENCIA,
    }),
  ])
}

export async function construirApp({
  config,
  hallazgos,
  excepciones,
  evidencia,
  decisiones,
  ejecuciones,
  inventario,
  verificador,
  avisador,
  lanzador,
}: Opciones) {
  const app = Fastify({ logger: { level: config.NIVEL_LOG } }).withTypeProvider<ZodTypeProvider>()

  // El frontend se sirve desde otro origen en desarrollo. La lista es
  // explícita: un '*' abriría la API a cualquier página del navegador.
  await app.register(fastifyCors, {
    origin: config.ORIGENES_PERMITIDOS,
    // PATCH para cambiar el estado de un hallazgo. Si falta aquí, las pruebas
    // pasan (inject no aplica CORS) pero el navegador bloquea la petición.
    methods: ['GET', 'POST', 'PATCH'],
    allowedHeaders: ['content-type', 'idempotency-key', 'authorization'],
    // Para que el navegador deje leer el nombre del reporte que se descarga.
    exposedHeaders: ['content-disposition'],
  })

  const secreto = secretoLocal(config)
  registrarAutenticacion(app, verificador ?? construirVerificador(config, secreto))

  // Sin evidencia no hay cambio: las rutas la escriben antes de aplicar
  // nada, y si el bucket no la acepta se responde 503 con el cambio sin
  // aplicar. Cualquier otro error sigue al manejador por defecto.
  app.setErrorHandler((error, peticion, respuesta) => {
    if (error instanceof EvidenciaNoDisponible) {
      peticion.log.error({ err: error.cause }, 'el bucket de evidencia no respondió')
      return respuesta.code(503).send({
        error: 'No se pudo registrar la evidencia; el cambio no se aplicó',
      })
    }
    throw error
  })

  app.setValidatorCompiler(validatorCompiler)
  app.setSerializerCompiler(serializerCompiler)

  await app.register(fastifySwagger, {
    openapi: {
      info: {
        title: 'Compliance Ops API',
        description:
          'Lectura de la postura de cumplimiento y registro de hallazgos. El catálogo ' +
          'de controles se sirve desde infra/policies/mappings.yaml, el mismo archivo ' +
          'que evalúa la compuerta del pipeline.',
        version: '0.1.0',
      },
      servers: [{ url: PREFIJO }],
      components: {
        securitySchemes: { bearerAuth: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' } },
      },
      // Todo exige token salvo lo que se marca con `security: []`.
      security: [{ bearerAuth: [] }],
    },
    transform: jsonSchemaTransform,
  })
  await app.register(fastifySwaggerUi, { routePrefix: '/documentacion' })

  const catalogo = await cargarCatalogo(config.RUTA_CATALOGO)

  // Con DATABASE_URL, hallazgos, excepciones y decisiones viven en Postgres y
  // la base arranca sin datos de ejemplo: lo que se ve es la postura real. Si
  // la base no responde o una migración falla, la API no arranca, y Cloud Run
  // sigue sirviendo la revisión anterior.
  const base = config.DATABASE_URL === undefined ? undefined : conectar(config.DATABASE_URL)
  if (base !== undefined) {
    app.addHook('onClose', () => base.cerrar())
    const aplicadas = await migrar(base.sql)
    if (aplicadas.length > 0) app.log.info({ aplicadas }, 'migraciones aplicadas')
  }

  const repositorio =
    hallazgos ??
    (base === undefined ? repositorioEnMemoria(hallazgosDeEjemplo) : hallazgosEnPostgres(base.db))
  const repositorioExcepciones =
    excepciones ??
    (base === undefined
      ? excepcionesEnMemoria(excepcionesDeEjemplo)
      : excepcionesEnPostgres(base.db))
  // Sin semilla: la evidencia de ejemplo no probaría nada, y una cadena que
  // empieza vacía es la que se puede verificar desde el primer evento.
  // Con EVIDENCIA_BUCKET, si el bucket no responde al arrancar, la API no
  // arranca: aceptar cambios sin poder escribir su evidencia sería peor.
  const repositorioEvidencia =
    evidencia ??
    (config.EVIDENCIA_BUCKET === undefined
      ? evidenciaEnMemoria()
      : await evidenciaEnBucket(almacenGcs(config.EVIDENCIA_BUCKET)))

  // Una cadena alterada sí deja arrancar: negarse dejaría a Cumplimiento sin
  // ver la alteración. Queda en el log y GET /evidencia la muestra.
  const inicial = await repositorioEvidencia.verificar()
  if (!inicial.integra) {
    app.log.error(
      { primerEventoAlterado: inicial.primerEventoAlterado },
      'la cadena de evidencia no está íntegra',
    )
  }
  const repositorioDecisiones =
    decisiones ?? (base === undefined ? decisionesEnMemoria() : decisionesEnPostgres(base.db))
  // Sin semilla: no hay corridas de ejemplo que valga la pena inventar.
  const repositorioEjecuciones =
    ejecuciones ?? (base === undefined ? ejecucionesEnMemoria() : ejecucionesEnPostgres(base.db))
  // Sin semilla: la foto la manda el pipeline después de leer el estado.
  const repositorioInventario =
    inventario ?? (base === undefined ? inventarioEnMemoria() : inventarioEnPostgres(base.db))

  app.get(
    '/salud',
    {
      schema: {
        summary: 'Comprobación de vida',
        tags: ['operación'],
        security: [],
        response: {
          200: z.object({
            estado: z.literal('ok'),
            catalogo: z.string().describe('Versión del catálogo cargado'),
            // Mientras sea false, los datos son de ejemplo y no deben
            // confundirse con la postura real.
            persistencia: z.boolean(),
            // «memoria» detecta una alteración pero no la impide; «bucket»
            // escribe en el almacén de solo creación con retención.
            evidencia: z.enum(['memoria', 'bucket']),
          }),
        },
      },
    },
    async () => ({
      estado: 'ok' as const,
      catalogo: catalogo.version,
      persistencia: config.DATABASE_URL !== undefined,
      evidencia: repositorioEvidencia.almacen,
    }),
  )

  // Solo en modo local: con un proveedor de identidad, el login es suyo.
  if (config.AUTH_MODO === 'local') {
    await app.register(rutasSesion(secreto), { prefix: PREFIJO })
  }
  await app.register(rutasIdentidad(), { prefix: PREFIJO })
  await app.register(rutasCatalogo(catalogo), { prefix: PREFIJO })
  await app.register(rutasHallazgos(repositorio, repositorioExcepciones, repositorioEvidencia), {
    prefix: PREFIJO,
  })
  await app.register(rutasResumen(catalogo, repositorio, repositorioExcepciones), { prefix: PREFIJO })
  await app.register(
    rutasExcepciones(catalogo, repositorioExcepciones, repositorio, repositorioEvidencia),
    { prefix: PREFIJO },
  )
  await app.register(rutasEvidencia(repositorioEvidencia), { prefix: PREFIJO })
  await app.register(
    rutasReportes(catalogo, repositorio, repositorioExcepciones, repositorioEvidencia),
    { prefix: PREFIJO },
  )
  await app.register(
    rutasDecisiones(
      catalogo,
      repositorioDecisiones,
      repositorio,
      repositorioExcepciones,
      repositorioEvidencia,
    ),
    { prefix: PREFIJO },
  )
  await app.register(rutasEjecuciones(repositorioEjecuciones), { prefix: PREFIJO })
  await app.register(
    rutasNube({
      hallazgos: repositorio,
      excepciones: repositorioExcepciones,
      ambiente: config.AMBIENTE,
      avisador:
        avisador ??
        (config.SLACK_WEBHOOK_DRIFT === undefined
          ? undefined
          : avisadorSlack(config.SLACK_WEBHOOK_DRIFT, app.log)),
      lanzador:
        lanzador ??
        (config.GITHUB_TOKEN_DRIFT === undefined
          ? undefined
          : lanzadorGithub(
              // cargarConfig ya exige el repositorio cuando hay token.
              { token: config.GITHUB_TOKEN_DRIFT, repositorio: config.GITHUB_REPOSITORIO! },
              app.log,
            )),
    }),
    { prefix: PREFIJO },
  )
  await app.register(
    rutasRecursos(
      catalogo,
      repositorioInventario,
      // Con base de datos, el inventario es la foto del estado de Terraform o
      // nada. Los recursos de ejemplo solo acompañan al modo sin base, igual
      // que los hallazgos de ejemplo.
      base === undefined ? recursosDeEjemplo : null,
      repositorio,
      repositorioExcepciones,
    ),
    { prefix: PREFIJO },
  )

  return app
}
