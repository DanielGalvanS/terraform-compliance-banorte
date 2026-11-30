import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod'
import { z } from 'zod'
import { actor, requiere, respuestasAuth } from '../auth/autorizacion.ts'
import {
  Ejecucion,
  Error as ErrorRespuesta,
  FiltroEjecuciones,
  NuevaEjecucion,
} from '../model/esquemas.ts'
import { validarEjecucion } from '../model/reglasEjecuciones.ts'
import type { EjecucionesRepositorio } from '../repositorios/ejecucionesRepositorio.ts'

const ErrorValidacion = ErrorRespuesta.extend({
  motivos: z.array(z.object({ campo: z.string(), mensaje: z.string() })),
})

/**
 * Historial de corridas del pipeline.
 *
 * Solo el rol Pipeline registra, y lo hace al terminar cada corrida. La API no
 * decide nada con esto: el veredicto lo dio la compuerta y la aprobación el
 * environment de GitHub. Lo guarda para que un auditor lo consulte (el
 * Auditor puede leer, nunca escribir). No pasa por el registro de evidencia:
 * no es un cambio hecho en la plataforma, y la prueba de cada corrida ya vive
 * en sus artefactos de GitHub y en el bucket.
 */
export function rutasEjecuciones(repositorio: EjecucionesRepositorio): FastifyPluginAsyncZod {
  return async (app) => {
    app.post(
      '/ejecuciones',
      {
        onRequest: requiere('registrarEjecucion'),
        schema: {
          summary: 'Registra una corrida del pipeline',
          description:
            'Solo el rol Pipeline. Idempotente por `clave`: repetirla responde 200 con lo ya ' +
            'registrado. 422 si el resultado no corresponde al tipo de corrida o si se ' +
            'atribuye una aprobación a algo que no pasa por el environment.',
          tags: ['pipeline'],
          body: NuevaEjecucion,
          response: { ...respuestasAuth, 200: Ejecucion, 201: Ejecucion, 422: ErrorValidacion },
        },
      },
      async (peticion, respuesta) => {
        const motivos = validarEjecucion(peticion.body)
        if (motivos.length > 0) {
          return respuesta.code(422).send({ error: 'La corrida no es coherente', motivos })
        }
        const { ejecucion, yaExistia } = await repositorio.registrar(
          peticion.body,
          actor(peticion).nombre,
        )
        return respuesta.code(yaExistia ? 200 : 201).send(ejecucion)
      },
    )

    app.get(
      '/ejecuciones',
      {
        onRequest: requiere('leer'),
        schema: {
          summary: 'Corridas del pipeline, de la más reciente a la más antigua',
          tags: ['pipeline'],
          querystring: FiltroEjecuciones,
          response: { ...respuestasAuth, 200: z.object({ ejecuciones: z.array(Ejecucion) }) },
        },
      },
      async (peticion) => ({ ejecuciones: await repositorio.listar(peticion.query) }),
    )

    app.get(
      '/ejecuciones/:id',
      {
        onRequest: requiere('leer'),
        schema: {
          summary: 'Una corrida del pipeline',
          tags: ['pipeline'],
          params: z.object({ id: z.uuid() }),
          response: { ...respuestasAuth, 200: Ejecucion, 404: ErrorRespuesta },
        },
      },
      async (peticion, respuesta) => {
        const ejecucion = await repositorio.obtener(peticion.params.id)
        if (ejecucion === null) return respuesta.code(404).send({ error: 'No existe esa corrida' })
        return ejecucion
      },
    )
  }
}
