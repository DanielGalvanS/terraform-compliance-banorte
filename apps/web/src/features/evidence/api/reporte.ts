import { exceptionsRepository } from '@/features/exceptions'
import { findingsRepository } from '@/features/findings'
import { clienteApi, hayApi, type FiltroReporteApi } from '@/shared/api'

export type FormatoReporte = 'csv' | 'json'

/** Lo que elige el formulario; una cadena vacía significa «sin filtro». */
export type FiltroReporte = {
  marco: string
  ambiente: '' | 'Dev' | 'QA' | 'Prod'
  desde: string
  hasta: string
  formato: FormatoReporte
}

export type ArchivoReporte = {
  blob: Blob
  nombre: string
  /** Sin API el archivo sale de los datos de ejemplo, y hay que decirlo. */
  deEjemplo: boolean
}

const COLUMNAS = [
  'control',
  'marco',
  'severidad',
  'recurso',
  'ambiente',
  'estado',
  'detectadoEn',
  'excepcion',
]

/**
 * Igual que la API: RFC 4180 y un apóstrofo delante de lo que Excel tomaría
 * por fórmula. Si cambia allá, cambia aquí.
 */
function campoCsv(valor: string): string {
  const seguro = /^[=+\-@\t\r]/.test(valor) ? `'${valor}` : valor
  return /[",\r\n]/.test(seguro) ? `"${seguro.replaceAll('"', '""')}"` : seguro
}

const hoy = () => new Date().toISOString().slice(0, 10)

/**
 * El reporte sin API, armado con los datos de ejemplo. Respeta marco y
 * ambiente; el periodo no, porque los ejemplos solo traen una etiqueta
 * («Hoy, 10:34») y no una fecha con la que comparar.
 */
function reporteDeEjemplo(filtro: FiltroReporte): Blob {
  const hallazgos = findingsRepository
    .getFindings()
    .filter(
      (f) =>
        (filtro.marco === '' || f.framework === filtro.marco) &&
        (filtro.ambiente === '' || f.environment === filtro.ambiente),
    )
  const activas = exceptionsRepository.list().filter((e) => e.state === 'Activa')
  const filas = hallazgos.map((f) => {
    const excepcion =
      f.state === 'Excepción'
        ? activas.find(
            (e) =>
              e.controlCode === f.catalogControl &&
              e.resource === f.resource &&
              e.environment === f.environment,
          )
        : undefined
    return {
      control: f.catalogControl ?? '',
      marco: f.framework,
      severidad: f.severity,
      recurso: f.resource,
      ambiente: f.environment,
      estado: f.state,
      detectadoEn: f.detectedAtLabel,
      excepcion: excepcion?.id ?? '',
    }
  })

  if (filtro.formato === 'json') {
    const cuerpo = {
      generadoEn: new Date().toISOString(),
      datosDeEjemplo: true,
      filtros: {
        marco: filtro.marco || null,
        ambiente: filtro.ambiente || null,
        desde: filtro.desde || null,
        hasta: filtro.hasta || null,
      },
      hallazgos: filas,
    }
    return new Blob([`${JSON.stringify(cuerpo, null, 2)}\n`], { type: 'application/json' })
  }

  const lineas = [
    COLUMNAS.join(','),
    ...filas.map((fila) => COLUMNAS.map((c) => campoCsv(fila[c as keyof typeof fila])).join(',')),
  ]
  // BOM para que Excel lo abra como UTF-8, igual que el de la API.
  return new Blob([`﻿${lineas.join('\r\n')}\r\n`], { type: 'text/csv;charset=utf-8' })
}

/** Genera el reporte: de la API cuando la hay, de los ejemplos si no. */
export async function generarReporte(filtro: FiltroReporte): Promise<ArchivoReporte> {
  const nombre = `reporte-cumplimiento-${hoy()}.${filtro.formato}`
  if (!hayApi) return { blob: reporteDeEjemplo(filtro), nombre, deEjemplo: true }

  const consulta: FiltroReporteApi = {
    marco: filtro.marco || undefined,
    ambiente: filtro.ambiente || undefined,
    desde: filtro.desde || undefined,
    hasta: filtro.hasta || undefined,
    formato: filtro.formato,
  }
  return { blob: await clienteApi.descargarReporte(consulta), nombre, deEjemplo: false }
}

/**
 * Entrega el archivo al navegador con un enlace temporal. Todo ocurre en este
 * módulo, sin scripts en línea, así que la CSP (script-src 'self') no lo
 * bloquea. La URL se revoca después para no retener el Blob en memoria.
 */
export function descargarArchivo({ blob, nombre }: Pick<ArchivoReporte, 'blob' | 'nombre'>) {
  const url = URL.createObjectURL(blob)
  const enlace = document.createElement('a')
  enlace.href = url
  enlace.download = nombre
  document.body.append(enlace)
  enlace.click()
  enlace.remove()
  // Un respiro antes de revocar: algunos navegadores leen la URL después del clic.
  window.setTimeout(() => URL.revokeObjectURL(url), 1000)
}
