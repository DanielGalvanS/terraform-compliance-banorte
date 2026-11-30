import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod'
import { z } from 'zod'
import { requiere, respuestasAuth } from '../auth/autorizacion.ts'
import {
  EnvioPubSub,
  esCuentaDeServicio,
  hallazgoDeCambio,
  leerCambio,
} from '../model/cambiosNube.ts'
import { Ambiente, Error as ErrorRespuesta } from '../model/esquemas.ts'
import type { ExcepcionesRepositorio } from '../repositorios/excepcionesRepositorio.ts'
import type { HallazgosRepositorio } from '../repositorios/hallazgosRepositorio.ts'
import type { Avisador, LanzadorDrift } from '../servicios/avisos.ts'
import { completarHallazgo, excepcionesActivas } from './hallazgosVigentes.ts'

const RespuestaEvento = z.object({
  registrado: z.boolean(),
  hallazgoId: z.uuid().nullable(),
  motivo: z.string().optional().describe('Por qué no se registró, si no se registró'),
})

/**
 * Lo que llega de GCP sin pasar por el pipeline (DEV-45).
 *
 * - `POST /eventos-gcp`: la suscripción push de Pub/Sub entrega cada cambio
 *   de administración que hizo una persona. Se registra como hallazgo, se
 *   avisa a Slack y se pide el drift para confirmar.
 * - `POST /drift/lanzar`: Cloud Scheduler lo llama cada hora, puntual, para
 *   que el drift no dependa de los retrasos del cron de GitHub (RF-03).
 *
 * Los dos los llama una cuenta de servicio de GCP con rol Pipeline, con un ID
 * token de Google (ver `AUTH_SERVICIOS`).
 */
export function rutasNube(opciones: {
  hallazgos: HallazgosRepositorio
  excepciones: ExcepcionesRepositorio
  ambiente: z.infer<typeof Ambiente>
  avisador?: Avisador
  lanzador?: LanzadorDrift
}): FastifyPluginAsyncZod {
  const { hallazgos, excepciones, ambiente, avisador, lanzador } = opciones

  return async (app) => {
    app.post(
      '/eventos-gcp',
      {
        // Permiso propio y no `registrarHallazgo`: una persona con rol
        // Compliance Lead puede registrar hallazgos, pero no debe poder
        // fabricar «cambios hechos en GCP» a nombre de otro.
        onRequest: requiere('registrarCambioNube'),
        schema: {
          summary: 'Recibe un cambio de GCP hecho fuera del pipeline (Pub/Sub push)',
          description:
            'Lo entrega la suscripción push de Pub/Sub con una entrada del audit log. Se ' +
            'registra como hallazgo de origen «Evento», se avisa a Slack y se lanza el drift. ' +
            'Una entrada que no es de auditoría, o un cambio hecho por una cuenta de servicio, ' +
            'se confirma con 200 sin registrar: si respondiera error, Pub/Sub la reintentaría ' +
            'para siempre. Reentregar la misma entrada no duplica el hallazgo.',
          tags: ['nube'],
          body: EnvioPubSub,
          response: { ...respuestasAuth, 200: RespuestaEvento, 201: RespuestaEvento },
        },
      },
      async (peticion, respuesta) => {
        const cambio = leerCambio(peticion.body)
        if (cambio === null) {
          peticion.log.warn({ mensaje: peticion.body.message.messageId }, 'mensaje sin entrada de auditoría')
          return respuesta.code(200).send({ registrado: false, hallazgoId: null, motivo: 'No es una entrada de auditoría' })
        }
        // El sink ya filtra a personas; esto es la segunda línea, por si el
        // filtro cambia: un proceso (el pipeline, un agente de GCP) no es
        // un cambio a mano.
        if (esCuentaDeServicio(cambio.quien)) {
          return respuesta.code(200).send({ registrado: false, hallazgoId: null, motivo: 'Lo hizo una cuenta de servicio' })
        }

        const { hallazgo, yaExistia } = await hallazgos.crear(hallazgoDeCambio(cambio, ambiente), cambio.clave)
        if (!yaExistia) {
          const completo = completarHallazgo(hallazgo, await excepcionesActivas(excepciones))
          // En paralelo y sin esperar a que salgan bien: el hallazgo ya quedó.
          await Promise.all([
            avisador?.cambioFueraDeTerraform(completo, cambio),
            lanzador?.lanzar(`cambio de ${cambio.quien}: ${cambio.metodo}`),
          ])
        }
        return respuesta.code(yaExistia ? 200 : 201).send({ registrado: !yaExistia, hallazgoId: hallazgo.id })
      },
    )

    app.post(
      '/drift/lanzar',
      {
        onRequest: requiere('lanzarDrift'),
        schema: {
          summary: 'Pide a GitHub que corra la revisión de drift ahora',
          description:
            'Lo llama Cloud Scheduler cada hora. 202 si GitHub aceptó; 503 si la API no tiene ' +
            'con qué lanzarlo o GitHub no respondió, para que Scheduler lo marque como fallido.',
          tags: ['nube'],
          response: {
            ...respuestasAuth,
            202: z.object({ lanzado: z.literal(true) }),
            503: ErrorRespuesta,
          },
        },
      },
      async (_peticion, respuesta) => {
        if (lanzador === undefined) {
          return respuesta.code(503).send({ error: 'La API no tiene configurado el lanzamiento del drift' })
        }
        if (!(await lanzador.lanzar('programado'))) {
          return respuesta.code(503).send({ error: 'GitHub no aceptó lanzar el drift' })
        }
        return respuesta.code(202).send({ lanzado: true as const })
      },
    )
  }
}
