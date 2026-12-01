import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod'
import { z } from 'zod'
import { actor, requiere, respuestasAuth } from '../auth/autorizacion.ts'
import { Ambiente, Error as ErrorRespuesta } from '../model/esquemas.ts'
import {
  FotoInventario,
  NuevaFotoInventario,
  validarFoto,
  type FotoGuardada,
} from '../model/inventario.ts'
import {
  coincideRecurso,
  estadoDeRecurso,
  etiquetasFaltantes,
  Recurso,
  ResumenInventario,
  type RecursoGuardado,
} from '../model/recursos.ts'
import type { Catalogo } from '../repositorios/catalogoRepositorio.ts'
import type { ExcepcionesRepositorio } from '../repositorios/excepcionesRepositorio.ts'
import type { HallazgosRepositorio } from '../repositorios/hallazgosRepositorio.ts'
import type { InventarioRepositorio } from '../repositorios/inventarioRepositorio.ts'
import { listarHallazgos } from './hallazgosVigentes.ts'

const ErrorValidacion = ErrorRespuesta.extend({
  motivos: z.array(z.object({ campo: z.string(), mensaje: z.string() })),
})

/**
 * De dónde salen los recursos que devuelve `GET /recursos`.
 *
 * - `estado`: de la foto que mandó el pipeline, leída del estado de Terraform.
 * - `sin_foto`: hay base de datos pero el pipeline todavía no manda ninguna.
 *   La lista va vacía; no se rellena con nada.
 * - `ejemplo`: la API corre sin base de datos (desarrollo local) y sirve sus
 *   recursos de demostración, igual que los hallazgos de ejemplo.
 */
const FuenteInventario = z.enum(['estado', 'sin_foto', 'ejemplo'])

const resumenDe = (foto: FotoGuardada): FotoInventario => ({
  ambiente: foto.ambiente,
  origen: foto.origen,
  commit: foto.commit,
  url: foto.url,
  tomadaEn: foto.tomadaEn,
  total: foto.recursos.length,
  registradaEn: foto.registradaEn,
  registradaPor: foto.registradaPor,
})

/**
 * Si un hallazgo habla de este recurso.
 *
 * La compuerta reporta la dirección de Terraform. Un cambio hecho a mano
 * llega por el registro de auditoría con la ruta del recurso en GCP
 * (`zones/us-central1-a/instances/vm-mdc-dev-01`), que termina en su nombre.
 */
function esDelRecurso(recursoDelHallazgo: string, recurso: RecursoGuardado): boolean {
  return (
    coincideRecurso(recursoDelHallazgo, recurso.direccion) ||
    recursoDelHallazgo.endsWith(`/${recurso.nombre}`)
  )
}

/**
 * Inventario de recursos.
 *
 * `ejemplo` son los recursos de demostración y solo se pasan cuando la API
 * corre sin base de datos. Con base, lo único que se sirve es la foto real.
 */
export function rutasRecursos(
  catalogo: Catalogo,
  inventario: InventarioRepositorio,
  ejemplo: RecursoGuardado[] | null,
  hallazgos: HallazgosRepositorio,
  excepciones: ExcepcionesRepositorio,
): FastifyPluginAsyncZod {
  return async (app) => {
    app.put(
      '/inventario/:ambiente',
      {
        onRequest: requiere('registrarInventario'),
        schema: {
          summary: 'Reemplaza la foto del inventario de un ambiente',
          description:
            'Solo el rol Pipeline, después de leer el estado de Terraform. La foto nueva ' +
            'sustituye a la anterior; repetir el envío deja el mismo inventario. Solo ' +
            'acepta metadatos (dirección, nombre, tipo, módulo, proveedor, ubicación y ' +
            'etiquetas): el esquema no tiene dónde poner atributos del estado.',
          tags: ['inventario'],
          params: z.object({ ambiente: Ambiente }),
          body: NuevaFotoInventario,
          response: { ...respuestasAuth, 200: FotoInventario, 422: ErrorValidacion },
        },
      },
      async (peticion, respuesta) => {
        const motivos = validarFoto(peticion.body)
        if (motivos.length > 0) {
          return respuesta.code(422).send({ error: 'La foto del inventario no es coherente', motivos })
        }
        const guardada = await inventario.guardar(
          peticion.params.ambiente,
          peticion.body,
          actor(peticion).nombre,
        )
        return resumenDe(guardada)
      },
    )

    app.get(
      '/recursos',
      {
        onRequest: requiere('leer'),
        schema: {
          summary: 'Inventario de recursos gestionados',
          description:
            'Los recursos salen de la última foto del estado de Terraform que mandó el ' +
            'pipeline (`fotos` dice de qué corrida y de cuándo). El estado de cada recurso ' +
            'se calcula a partir de sus etiquetas y de los hallazgos abiertos sobre él; no ' +
            'es un campo guardado que alguien deba mantener al día.',
          tags: ['inventario'],
          querystring: z.object({
            modulo: z.string().optional(),
            ambiente: Ambiente.optional(),
            buscar: z.string().optional(),
          }),
          response: {
            ...respuestasAuth,
            200: z.object({
              recursos: z.array(Recurso),
              resumen: ResumenInventario,
              etiquetasObligatorias: z.array(z.string()),
              fuente: FuenteInventario,
              fotos: z.array(FotoInventario),
            }),
          },
        },
      },
      async (peticion) => {
        const fotos = await inventario.listar()
        const reales: RecursoGuardado[] = fotos.flatMap((foto) =>
          foto.recursos.map((recurso) => ({ ...recurso, ambiente: foto.ambiente })),
        )
        const fuente: z.infer<typeof FuenteInventario> =
          fotos.length > 0 ? 'estado' : ejemplo === null ? 'sin_foto' : 'ejemplo'
        const recursos = fotos.length > 0 ? reales : (ejemplo ?? [])

        const todos = await listarHallazgos(hallazgos, excepciones)
        const completos = recursos.map((recurso) => {
          const faltantes = etiquetasFaltantes(
            recurso.etiquetas,
            catalogo.etiquetasObligatorias,
            recurso.tipo,
            catalogo.tiposEtiquetables,
          )
          const suyos = todos.filter((hallazgo) => esDelRecurso(hallazgo.recurso, recurso))
          return {
            ...recurso,
            etiquetasFaltantes: faltantes,
            estado: estadoDeRecurso(faltantes, suyos),
          }
        })

        const { modulo, ambiente, buscar } = peticion.query
        const aguja = buscar?.trim().toLowerCase() ?? ''
        const visibles = completos.filter(
          (recurso) =>
            (modulo === undefined || recurso.modulo === modulo) &&
            (ambiente === undefined || recurso.ambiente === ambiente) &&
            (aguja === '' || recurso.nombre.toLowerCase().includes(aguja)),
        )

        // El resumen describe el inventario completo, no el filtrado: una
        // búsqueda no debería cambiar la cobertura de etiquetas del ambiente.
        //
        // La cobertura se mide sobre los recursos etiquetables. Incluir los que
        // no admiten etiquetas hundiría el porcentaje sin que hubiera nada que
        // corregir.
        const etiquetables = completos.filter((r) => catalogo.tiposEtiquetables.includes(r.tipo))
        const completas = etiquetables.filter((r) => r.etiquetasFaltantes.length === 0).length
        return {
          recursos: visibles,
          etiquetasObligatorias: catalogo.etiquetasObligatorias,
          fuente,
          fotos: fotos.map(resumenDe),
          resumen: {
            total: completos.length,
            modulos: new Set(completos.map((r) => r.modulo)).size,
            conEtiquetasCompletas: completas,
            etiquetables: etiquetables.length,
            coberturaEtiquetas:
              etiquetables.length === 0
                ? 100
                : Math.round((completas / etiquetables.length) * 1000) / 10,
            noConformes: completos.filter((r) => r.estado === 'No conforme').length,
          },
        }
      },
    )
  }
}
