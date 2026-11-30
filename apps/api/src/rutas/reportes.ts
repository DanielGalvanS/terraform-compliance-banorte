import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod'
import { z } from 'zod'
import { requiere, respuestasAuth } from '../auth/autorizacion.ts'
import {
  Ambiente,
  CoberturaMarco,
  EstadoHallazgo,
  EventoEvidencia,
  Excepcion,
  Hallazgo,
  Severidad,
} from '../model/esquemas.ts'
import { hoyIso } from '../model/reglasExcepciones.ts'
import type { Catalogo } from '../repositorios/catalogoRepositorio.ts'
import type { EvidenciaRepositorio } from '../repositorios/evidenciaRepositorio.ts'
import type { ExcepcionesRepositorio } from '../repositorios/excepcionesRepositorio.ts'
import type { HallazgosRepositorio } from '../repositorios/hallazgosRepositorio.ts'
import { completarExcepcion } from './excepciones.ts'
import { listarHallazgos } from './hallazgosVigentes.ts'
import { respuestaSinEvidencia } from './respuestas.ts'
import { calcularCobertura } from './resumen.ts'

const FiltroReporte = z
  .object({
    marco: z.string().optional().describe('Nombre corto del marco, por ejemplo «CIS GCP»'),
    ambiente: Ambiente.optional(),
    desde: z.iso.date().optional().describe('Inicio del periodo, yyyy-mm-dd, inclusive'),
    hasta: z.iso.date().optional().describe('Fin del periodo, yyyy-mm-dd, inclusive'),
    formato: z.enum(['json', 'csv']).default('json'),
  })
  .refine((f) => f.desde === undefined || f.hasta === undefined || f.desde <= f.hasta, {
    message: '«desde» no puede ser posterior a «hasta»',
    path: ['desde'],
  })

type FiltroReporte = z.infer<typeof FiltroReporte>

const Reporte = z.object({
  generadoEn: z.string().describe('Fecha ISO 8601'),
  catalogo: z.string().describe('Versión del catálogo con la que se calculó'),
  filtros: z.object({
    marco: z.string().nullable(),
    ambiente: Ambiente.nullable(),
    desde: z.string().nullable(),
    hasta: z.string().nullable(),
  }),
  totales: z.object({
    hallazgos: z.number().int(),
    porSeveridad: z.record(Severidad, z.number().int()),
    porEstado: z.record(EstadoHallazgo, z.number().int()),
    excepciones: z.number().int(),
    eventosEvidencia: z.number().int(),
  }),
  coberturaPorMarco: z.array(CoberturaMarco),
  hallazgos: z.array(Hallazgo),
  excepciones: z.array(Excepcion),
  evidencia: z.object({
    eventos: z.array(EventoEvidencia),
    integra: z.boolean().describe('Si la cadena completa sigue íntegra, no solo el periodo'),
  }),
})

type Reporte = z.infer<typeof Reporte>

/** Fecha yyyy-mm-dd de un ISO 8601, para comparar contra el periodo. */
const dia = (iso: string) => iso.slice(0, 10)

const enPeriodo = (fecha: string, { desde, hasta }: FiltroReporte) =>
  (desde === undefined || dia(fecha) >= desde) && (hasta === undefined || dia(fecha) <= hasta)

/**
 * Marcos a los que mapea un control, sin repetir: un control puede tener
 * varias referencias del mismo marco. Vacío si no está en el catálogo.
 */
const marcosDe = (catalogo: Catalogo, control: string | null) => [
  ...new Set(catalogo.controles.find((c) => c.codigo === control)?.mapeo.map((m) => m.marco)),
]

/**
 * Un campo de CSV según RFC 4180: entre comillas si lleva separador, comillas
 * o saltos de línea. Además, lo que empieza con = + - @ se antepone con un
 * apóstrofo: Excel lo interpretaría como fórmula, y un nombre de recurso no
 * debe poder ejecutar nada en la máquina del auditor.
 */
export function campoCsv(valor: string): string {
  const seguro = /^[=+\-@\t\r]/.test(valor) ? `'${valor}` : valor
  return /[",\r\n]/.test(seguro) ? `"${seguro.replaceAll('"', '""')}"` : seguro
}

export const COLUMNAS_CSV = [
  'control',
  'marco',
  'severidad',
  'recurso',
  'ambiente',
  'estado',
  'detectadoEn',
  'excepcion',
] as const

/**
 * Una fila por hallazgo. Empieza con BOM para que Excel lo abra como UTF-8 y
 * no destroce los acentos; las líneas terminan en CRLF, como pide RFC 4180.
 */
export function reporteCsv(catalogo: Catalogo, reporte: Reporte): string {
  const filas = reporte.hallazgos.map((h) =>
    [
      h.control ?? '',
      marcosDe(catalogo, h.control).join('; '),
      h.severidad,
      h.recurso,
      h.ambiente,
      h.estado,
      h.detectadoEn,
      h.excepcion?.codigo ?? '',
    ]
      .map(campoCsv)
      .join(','),
  )
  return `﻿${[COLUMNAS_CSV.join(','), ...filas].join('\r\n')}\r\n`
}

export function rutasReportes(
  catalogo: Catalogo,
  hallazgos: HallazgosRepositorio,
  excepciones: ExcepcionesRepositorio,
  evidencia: EvidenciaRepositorio,
): FastifyPluginAsyncZod {
  const armar = async (filtro: FiltroReporte): Promise<Reporte> => {
    const { marco, ambiente } = filtro
    const delMarco = (control: string | null) =>
      marco === undefined || marcosDe(catalogo, control).includes(marco)

    const [todos, guardadas, guardados, eventos, { integra }] = await Promise.all([
      listarHallazgos(hallazgos, excepciones, ambiente === undefined ? {} : { ambiente }),
      excepciones.listar(ambiente === undefined ? {} : { ambiente }),
      hallazgos.listar({}),
      evidencia.listar({}),
      evidencia.verificar(),
    ])

    const delReporte = todos.filter(
      (h) => delMarco(h.control) && enPeriodo(h.detectadoEn, filtro),
    )

    // Una excepción entra si estuvo vigente en algún momento del periodo:
    // se solicitó antes de que terminara y vence después de que empezó.
    const abiertos = guardados.filter(
      (h) => h.estado === 'Abierto' || h.estado === 'En remediación',
    )
    const excepcionesDelReporte = guardadas
      .filter(
        (e) =>
          delMarco(e.control) &&
          (filtro.hasta === undefined || dia(e.solicitadaEn) <= filtro.hasta) &&
          (filtro.desde === undefined || e.venceEl >= filtro.desde),
      )
      .map((e) => completarExcepcion(catalogo, e, abiertos))

    // Los eventos van completos y sin filtrar por marco: un auditor necesita
    // todo lo que se decidió en el periodo, y la integridad es de la cadena
    // entera, no de los eventos que caen dentro.
    const eventosDelPeriodo = eventos.filter((e) => enPeriodo(e.registradoEn, filtro))

    const porSeveridad = { Crítica: 0, Alta: 0, Media: 0, Baja: 0 }
    const porEstado = { Abierto: 0, 'En remediación': 0, Excepción: 0, Cerrado: 0 }
    for (const h of delReporte) {
      porSeveridad[h.severidad] += 1
      porEstado[h.estado] += 1
    }

    const cobertura = calcularCobertura(catalogo, delReporte)
    return {
      generadoEn: new Date().toISOString(),
      catalogo: catalogo.version,
      filtros: {
        marco: marco ?? null,
        ambiente: ambiente ?? null,
        desde: filtro.desde ?? null,
        hasta: filtro.hasta ?? null,
      },
      totales: {
        hallazgos: delReporte.length,
        porSeveridad,
        porEstado,
        excepciones: excepcionesDelReporte.length,
        eventosEvidencia: eventosDelPeriodo.length,
      },
      coberturaPorMarco:
        marco === undefined ? cobertura : cobertura.filter((c) => c.marco === marco),
      hallazgos: delReporte,
      excepciones: excepcionesDelReporte,
      evidencia: { eventos: eventosDelPeriodo, integra },
    }
  }

  return async (app) => {
    app.get(
      '/reportes/cumplimiento',
      {
        onRequest: requiere('leer'),
        schema: {
          summary: 'Reporte de cumplimiento para auditoría',
          description:
            'Hallazgos detectados en el periodo, filtrados por marco y ambiente, con sus ' +
            'totales, la cobertura por marco, las excepciones vigentes en el periodo y los ' +
            'eventos de evidencia registrados en él. `integra` verifica la cadena completa. ' +
            'Con ?formato=csv responde una fila por hallazgo (UTF-8 con BOM) como adjunto.',
          tags: ['reportes'],
          querystring: FiltroReporte,
          response: {
            ...respuestasAuth,
            ...respuestaSinEvidencia,
            200: {
              description: 'El reporte, en JSON o en CSV según ?formato=',
              content: {
                'application/json': { schema: Reporte },
                'text/csv': { schema: z.string() },
              },
            },
          },
        },
      },
      async (peticion, respuesta) => {
        const reporte = await armar(peticion.query)
        if (peticion.query.formato === 'json') return reporte

        const nombre = `reporte-cumplimiento-${hoyIso()}.csv`
        // Texto con content-type propio: Fastify no lo pasa por el
        // serializador JSON, y el BOM llega intacto.
        return respuesta
          .header('content-type', 'text/csv; charset=utf-8')
          .header('content-disposition', `attachment; filename="${nombre}"`)
          .send(reporteCsv(catalogo, reporte))
      },
    )
  }
}
