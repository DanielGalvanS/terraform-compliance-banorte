import { describe, expect, it } from 'vitest'
import { configDePrueba, conToken, tokenDe, USUARIOS } from './auth.ts'
import { construirApp, PREFIJO } from '../src/app.ts'
import type { HallazgoGuardado } from '../src/model/esquemas.ts'
import { evidenciaEnMemoria } from '../src/repositorios/evidenciaRepositorio.ts'
import { repositorioEnMemoria } from '../src/repositorios/hallazgosRepositorio.ts'
import { campoCsv, COLUMNAS_CSV } from '../src/rutas/reportes.ts'

const RUTA = `${PREFIJO}/reportes/cumplimiento`

const hallazgo = (datos: Partial<HallazgoGuardado>): HallazgoGuardado => ({
  id: crypto.randomUUID(),
  control: 'CO-NET-01',
  titulo: 'SSH abierto a internet',
  recurso: 'google_compute_firewall.ssh',
  severidad: 'Crítica',
  ambiente: 'Prod',
  origen: 'Plan',
  estado: 'Abierto',
  mensaje: 'source_ranges incluye 0.0.0.0/0',
  detectadoEn: '2026-06-15T10:00:00.000Z',
  ...datos,
})

/** Hallazgos con fechas fijas, para que el periodo dé siempre lo mismo. */
const SEMILLA = [
  hallazgo({}),
  hallazgo({
    control: 'CO-DB-02',
    recurso: 'google_sql_database_instance.núcleo',
    severidad: 'Alta',
    ambiente: 'QA',
    estado: 'En remediación',
    detectadoEn: '2026-07-02T08:30:00.000Z',
  }),
  hallazgo({
    control: 'CO-TAG-01',
    // Comillas y coma: el CSV debe escaparlas.
    recurso: 'google_storage_bucket.logs, "archivo"',
    severidad: 'Media',
    ambiente: 'Dev',
    detectadoEn: '2026-05-20T23:59:59.000Z',
  }),
]

async function app() {
  const evidencia = evidenciaEnMemoria()
  await evidencia.registrar({
    tipo: 'hallazgo.estado',
    objetoId: SEMILLA[1]!.id,
    actor: 'Roberto Silva',
    detalle: { de: 'Abierto', a: 'En remediación', comentario: 'Se asigna al equipo de datos' },
  })
  return construirApp({
    config: configDePrueba(),
    hallazgos: repositorioEnMemoria(SEMILLA),
    evidencia,
  })
}

describe('GET /reportes/cumplimiento', () => {
  it('sin token responde 401', async () => {
    const respuesta = await (await app()).inject({ method: 'GET', url: RUTA })
    expect(respuesta.statusCode).toBe(401)
  })

  it('el Auditor puede exportarlo', async () => {
    const token = await tokenDe(USUARIOS.auditor)
    const respuesta = await (await app()).inject(conToken({ method: 'GET', url: RUTA }, token))
    expect(respuesta.statusCode).toBe(200)
    const cuerpo = respuesta.json()
    expect(cuerpo.totales.hallazgos).toBe(3)
    expect(cuerpo.evidencia.integra).toBe(true)
    expect(cuerpo.evidencia.eventos).toHaveLength(1)
    expect(cuerpo.coberturaPorMarco.length).toBeGreaterThan(0)
  })

  it('filtra por ambiente', async () => {
    const respuesta = await (await app()).inject(
      conToken({ method: 'GET', url: `${RUTA}?ambiente=Prod` }),
    )
    const cuerpo = respuesta.json()
    expect(cuerpo.hallazgos.map((h: HallazgoGuardado) => h.ambiente)).toEqual(['Prod'])
    expect(cuerpo.filtros.ambiente).toBe('Prod')
    expect(cuerpo.totales.porSeveridad).toEqual({ Crítica: 1, Alta: 0, Media: 0, Baja: 0 })
  })

  it('filtra por marco con los mapeos del catálogo', async () => {
    const respuesta = await (await app()).inject(
      conToken({ method: 'GET', url: `${RUTA}?marco=${encodeURIComponent('CIS GCP')}` }),
    )
    const cuerpo = respuesta.json()
    expect(cuerpo.coberturaPorMarco.map((c: { marco: string }) => c.marco)).toEqual(['CIS GCP'])
    // CO-TAG-01 no mapea a CIS GCP en el catálogo: queda fuera.
    expect(cuerpo.hallazgos.map((h: HallazgoGuardado) => h.control).sort()).toEqual([
      'CO-DB-02',
      'CO-NET-01',
    ])
    expect(cuerpo.totales.hallazgos).toBe(2)
  })

  it('un marco que no existe da un reporte vacío, no un error', async () => {
    const respuesta = await (await app()).inject(
      conToken({ method: 'GET', url: `${RUTA}?marco=Inventado` }),
    )
    expect(respuesta.statusCode).toBe(200)
    expect(respuesta.json().hallazgos).toEqual([])
  })

  it('filtra por periodo de detección, con ambos extremos incluidos', async () => {
    const respuesta = await (await app()).inject(
      conToken({ method: 'GET', url: `${RUTA}?desde=2026-06-01&hasta=2026-07-02` }),
    )
    const cuerpo = respuesta.json()
    expect(cuerpo.hallazgos.map((h: HallazgoGuardado) => h.control).sort()).toEqual([
      'CO-DB-02',
      'CO-NET-01',
    ])
    // La evidencia de prueba se registró hoy, fuera del periodo.
    expect(cuerpo.evidencia.eventos).toEqual([])
    expect(cuerpo.totales.porEstado).toMatchObject({ Abierto: 1, 'En remediación': 1 })
  })

  it.each(['2026-13-01', '15/06/2026', 'ayer'])('rechaza la fecha inválida %s', async (fecha) => {
    const respuesta = await (await app()).inject(
      conToken({ method: 'GET', url: `${RUTA}?desde=${encodeURIComponent(fecha)}` }),
    )
    expect(respuesta.statusCode).toBe(400)
  })

  it('rechaza un periodo invertido', async () => {
    const respuesta = await (await app()).inject(
      conToken({ method: 'GET', url: `${RUTA}?desde=2026-07-01&hasta=2026-06-01` }),
    )
    expect(respuesta.statusCode).toBe(400)
  })

  it('rechaza un formato desconocido', async () => {
    const respuesta = await (await app()).inject(
      conToken({ method: 'GET', url: `${RUTA}?formato=pdf` }),
    )
    expect(respuesta.statusCode).toBe(400)
  })

  describe('en CSV', () => {
    const pedirCsv = async (query = '') =>
      (await app()).inject(conToken({ method: 'GET', url: `${RUTA}?formato=csv${query}` }))

    it('responde como adjunto con la fecha en el nombre', async () => {
      const respuesta = await pedirCsv()
      expect(respuesta.statusCode).toBe(200)
      expect(respuesta.headers['content-type']).toBe('text/csv; charset=utf-8')
      expect(respuesta.headers['content-disposition']).toMatch(
        /^attachment; filename="reporte-cumplimiento-\d{4}-\d{2}-\d{2}\.csv"$/,
      )
    })

    it('empieza con BOM y la fila de encabezados', async () => {
      const { body } = await pedirCsv()
      expect(body.startsWith('﻿')).toBe(true)
      const lineas = body.slice(1).trimEnd().split('\r\n')
      expect(lineas[0]).toBe(COLUMNAS_CSV.join(','))
      expect(lineas).toHaveLength(1 + SEMILLA.length)
    })

    it('una fila por hallazgo, con acentos y campos escapados', async () => {
      const { body } = await pedirCsv('&ambiente=Dev')
      const [, fila] = body.slice(1).trimEnd().split('\r\n')
      expect(fila).toContain('"google_storage_bucket.logs, ""archivo"""')
      expect(fila).toContain(',Dev,Abierto,2026-05-20T23:59:59.000Z,')
      // Cada marco una vez, aunque el control tenga varias referencias suyas.
      expect(fila!.startsWith('CO-TAG-01,NIST 800-53; SOC 2; LFPDPPP,Media,')).toBe(true)
      const { body: qa } = await pedirCsv('&ambiente=QA')
      expect(qa).toContain('google_sql_database_instance.núcleo')
      expect(qa).toContain('En remediación')
    })

    it('respeta los mismos filtros que el JSON', async () => {
      const { body } = await pedirCsv('&desde=2026-07-01')
      const lineas = body.slice(1).trimEnd().split('\r\n')
      expect(lineas).toHaveLength(2)
      expect(lineas[1]!.startsWith('CO-DB-02,')).toBe(true)
    })
  })
})

describe('campoCsv', () => {
  it('deja tal cual lo que no necesita comillas', () => {
    expect(campoCsv('CO-NET-01')).toBe('CO-NET-01')
  })

  it('escapa comas, comillas y saltos de línea', () => {
    expect(campoCsv('a,b')).toBe('"a,b"')
    expect(campoCsv('dice "hola"')).toBe('"dice ""hola"""')
    expect(campoCsv('dos\nlíneas')).toBe('"dos\nlíneas"')
  })

  it('neutraliza lo que Excel tomaría por fórmula', () => {
    expect(campoCsv('=HYPERLINK("x")')).toBe(`"'=HYPERLINK(""x"")"`)
    expect(campoCsv('+1')).toBe("'+1")
    expect(campoCsv('@SUM(A1)')).toBe("'@SUM(A1)")
  })
})
