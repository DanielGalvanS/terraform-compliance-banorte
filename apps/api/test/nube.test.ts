import { describe, expect, it, vi } from 'vitest'
import { construirApp, PREFIJO } from '../src/app.ts'
import { cargarConfig } from '../src/config.ts'
import {
  hallazgoDeCambio,
  leerCambio,
  recursoLegible,
  severidadDe,
  type CambioNube,
  type EnvioPubSub,
} from '../src/model/cambiosNube.ts'
import { repositorioEnMemoria } from '../src/repositorios/hallazgosRepositorio.ts'
import { avisadorSlack, lanzadorGithub, type Avisador, type LanzadorDrift } from '../src/servicios/avisos.ts'
import { configDePrueba, conToken, tokenDe, USUARIOS } from './auth.ts'

/** Recorte de una entrada real de Admin Activity: cambiar etiquetas de una VM. */
const ENTRADA = {
  insertId: 'abc123',
  timestamp: '2026-11-30T18:04:11.123Z',
  logName: 'projects/p/logs/cloudaudit.googleapis.com%2Factivity',
  protoPayload: {
    '@type': 'type.googleapis.com/google.cloud.audit.AuditLog',
    authenticationInfo: { principalEmail: 'persona@banorte.mx' },
    methodName: 'v1.compute.instances.setLabels',
    serviceName: 'compute.googleapis.com',
    resourceName: 'projects/p/zones/us-central1-a/instances/vm-mdc-dev-01',
  },
}

const envio = (entrada: object = ENTRADA, id = '1'): EnvioPubSub => ({
  message: { data: Buffer.from(JSON.stringify(entrada)).toString('base64'), messageId: id },
  subscription: 'projects/p/subscriptions/cambios-gcp-api',
})

const cambio = (cambios: Partial<CambioNube> = {}): CambioNube => ({
  ...leerCambio(envio())!,
  ...cambios,
})

describe('leer un cambio del audit log', () => {
  it('saca quién, qué, sobre qué y cuándo', () => {
    expect(leerCambio(envio())).toEqual({
      quien: 'persona@banorte.mx',
      accion: 'setLabels',
      metodo: 'v1.compute.instances.setLabels',
      servicio: 'compute.googleapis.com',
      recurso: 'zones/us-central1-a/instances/vm-mdc-dev-01',
      cuando: '2026-11-30T18:04:11.123Z',
      clave: 'gcp-auditoria-abc123',
    })
  })

  it('ignora lo que no es una entrada de auditoría', () => {
    expect(leerCambio(envio({ hola: 'mundo' }))).toBeNull()
    expect(leerCambio({ ...envio(), message: { data: '%%%no-base64', messageId: '1' } })).toBeNull()
  })

  it('quita el proyecto del nombre del recurso', () => {
    expect(recursoLegible('projects/p/global/firewalls/regla')).toBe('global/firewalls/regla')
    expect(recursoLegible('//storage.googleapis.com/projects/_/buckets/b')).toBe('buckets/b')
  })

  it('IAM es lo más grave; red, datos, llaves y borrados después', () => {
    expect(severidadDe(cambio({ metodo: 'SetIamPolicy', servicio: 'cloudresourcemanager.googleapis.com' }))).toBe('Crítica')
    expect(severidadDe(cambio({ metodo: 'v1.compute.firewalls.insert' }))).toBe('Alta')
    expect(severidadDe(cambio({ metodo: 'v1.compute.instances.delete' }))).toBe('Alta')
    expect(severidadDe(cambio({ metodo: 'cloudsql.instances.update', servicio: 'sqladmin.googleapis.com' }))).toBe('Alta')
    expect(severidadDe(cambio())).toBe('Media')
  })

  it('el hallazgo dice quién, no tiene control y su origen es Evento', () => {
    const h = hallazgoDeCambio(cambio(), 'Dev')
    expect(h).toMatchObject({ control: null, origen: 'Evento', ambiente: 'Dev', severidad: 'Media' })
    expect(h.titulo).toBe('Cambio fuera de Terraform: setLabels')
    expect(h.mensaje).toContain('persona@banorte.mx')
  })
})

describe('POST /eventos-gcp', () => {
  const preparar = async () => {
    const avisador: Avisador = { cambioFueraDeTerraform: vi.fn(async () => true) }
    const lanzador: LanzadorDrift = { lanzar: vi.fn(async () => true) }
    const hallazgos = repositorioEnMemoria()
    const app = await construirApp({ config: configDePrueba(), hallazgos, avisador, lanzador })
    return { app, avisador, lanzador, hallazgos, token: await tokenDe(USUARIOS.pipeline) }
  }

  it('registra el cambio, avisa y lanza el drift; una reentrega no repite nada', async () => {
    const { app, avisador, lanzador, hallazgos, token } = await preparar()
    const r = await app.inject(conToken({ method: 'POST', url: `${PREFIJO}/eventos-gcp`, payload: envio() }, token))
    expect(r.statusCode).toBe(201)
    expect(r.json().registrado).toBe(true)
    const [h] = await hallazgos.listar({})
    expect(h).toMatchObject({ origen: 'Evento', recurso: 'zones/us-central1-a/instances/vm-mdc-dev-01' })
    expect(avisador.cambioFueraDeTerraform).toHaveBeenCalledOnce()
    expect(lanzador.lanzar).toHaveBeenCalledOnce()

    const otra = await app.inject(conToken({ method: 'POST', url: `${PREFIJO}/eventos-gcp`, payload: envio(ENTRADA, '2') }, token))
    expect(otra.statusCode).toBe(200)
    expect(otra.json()).toMatchObject({ registrado: false, hallazgoId: h!.id })
    expect(await hallazgos.listar({})).toHaveLength(1)
    expect(avisador.cambioFueraDeTerraform).toHaveBeenCalledOnce()
    await app.close()
  })

  it('no registra cambios de cuentas de servicio ni mensajes ilegibles, pero los confirma', async () => {
    const { app, avisador, hallazgos, token } = await preparar()
    const delPipeline = {
      ...ENTRADA,
      protoPayload: { ...ENTRADA.protoPayload, authenticationInfo: { principalEmail: 'ci-apply@p.iam.gserviceaccount.com' } },
    }
    for (const payload of [envio(delPipeline), envio({ nada: true })]) {
      const r = await app.inject(conToken({ method: 'POST', url: `${PREFIJO}/eventos-gcp`, payload }, token))
      expect(r.statusCode).toBe(200)
      expect(r.json().registrado).toBe(false)
    }
    expect(await hallazgos.listar({})).toEqual([])
    expect(avisador.cambioFueraDeTerraform).not.toHaveBeenCalled()
    await app.close()
  })

  it('solo el rol Pipeline lo puede llamar', async () => {
    const { app } = await preparar()
    const r = await app.inject(conToken({ method: 'POST', url: `${PREFIJO}/eventos-gcp`, payload: envio() }, await tokenDe(USUARIOS.lead)))
    expect(r.statusCode).toBe(403)
    expect((await app.inject({ method: 'POST', url: `${PREFIJO}/eventos-gcp`, payload: envio() })).statusCode).toBe(401)
    await app.close()
  })

  it('sin avisador ni lanzador, igual registra', async () => {
    const app = await construirApp({ config: configDePrueba() })
    const r = await app.inject(conToken({ method: 'POST', url: `${PREFIJO}/eventos-gcp`, payload: envio() }, await tokenDe(USUARIOS.pipeline)))
    expect(r.statusCode).toBe(201)
    await app.close()
  })
})

describe('POST /drift/lanzar', () => {
  it('lanza con el rol Pipeline; 503 si no hay cómo o GitHub no acepta', async () => {
    const token = await tokenDe(USUARIOS.pipeline)
    const conLanzador = await construirApp({ config: configDePrueba(), lanzador: { lanzar: async () => true } })
    expect((await conLanzador.inject(conToken({ method: 'POST', url: `${PREFIJO}/drift/lanzar` }, token))).statusCode).toBe(202)
    const desarrollador = await tokenDe(USUARIOS.desarrollador)
    expect((await conLanzador.inject(conToken({ method: 'POST', url: `${PREFIJO}/drift/lanzar` }, desarrollador))).statusCode).toBe(403)
    await conLanzador.close()

    const rechaza = await construirApp({ config: configDePrueba(), lanzador: { lanzar: async () => false } })
    expect((await rechaza.inject(conToken({ method: 'POST', url: `${PREFIJO}/drift/lanzar` }, token))).statusCode).toBe(503)
    await rechaza.close()

    const sin = await construirApp({ config: configDePrueba() })
    expect((await sin.inject(conToken({ method: 'POST', url: `${PREFIJO}/drift/lanzar` }, token))).statusCode).toBe(503)
    await sin.close()
  })
})

describe('servicios de salida', () => {
  const log = { warn: vi.fn() }

  it('Slack recibe el aviso escapado, y un fallo no lanza ni filtra el webhook', async () => {
    const pedir = vi.fn(async () => new Response(null, { status: 200 }))
    const ok = await avisadorSlack('https://hooks.slack.test/x', log, pedir as unknown as typeof fetch).cambioFueraDeTerraform(
      { ...hallazgoDeCambio(cambio({ quien: '<!channel>' }), 'Dev'), id: crypto.randomUUID(), estado: 'Abierto', detectadoEn: '', excepcion: null },
      cambio({ quien: '<!channel>' }),
    )
    expect(ok).toBe(true)
    const cuerpo = JSON.parse((pedir.mock.calls[0] as unknown as [string, RequestInit])[1].body as string)
    expect(cuerpo.text).toContain('&lt;!channel&gt;')
    expect(cuerpo.text).not.toContain('<!channel>')

    const falla = vi.fn(async () => {
      throw new TypeError('red caída')
    })
    const h = { ...hallazgoDeCambio(cambio(), 'Dev'), id: crypto.randomUUID(), estado: 'Abierto' as const, detectadoEn: '', excepcion: null }
    expect(await avisadorSlack('https://hooks.slack.test/secreto', log, falla as unknown as typeof fetch).cambioFueraDeTerraform(h, cambio())).toBe(false)
    expect(JSON.stringify(log.warn.mock.calls)).not.toContain('secreto')
  })

  it('GitHub recibe el dispatch de drift.yml en main, y una ráfaga lanza solo uno', async () => {
    let reloj = 0
    const pedir = vi.fn(async () => new Response(null, { status: 204 }))
    const lanzador = lanzadorGithub(
      { token: 'tkn-de-prueba-suficientemente-largo', repositorio: 'org/repo' },
      log,
      pedir as unknown as typeof fetch,
      () => reloj,
    )
    expect(await lanzador.lanzar('a')).toBe(true)
    expect(await lanzador.lanzar('b')).toBe(true)
    expect(pedir).toHaveBeenCalledOnce()
    const [url, init] = pedir.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe('https://api.github.com/repos/org/repo/actions/workflows/drift.yml/dispatches')
    expect(JSON.parse(init.body as string)).toEqual({ ref: 'main' })
    reloj += 3 * 60_000
    await lanzador.lanzar('c')
    expect(pedir).toHaveBeenCalledTimes(2)
  })

  it('si GitHub no acepta, reporta false y no cuenta como lanzado', async () => {
    const pedir = vi.fn(async () => new Response('{}', { status: 403 }))
    const lanzador = lanzadorGithub({ token: 'tkn-de-prueba-suficientemente-largo', repositorio: 'org/repo' }, log, pedir as unknown as typeof fetch)
    expect(await lanzador.lanzar('a')).toBe(false)
    expect(await lanzador.lanzar('b')).toBe(false)
    expect(pedir).toHaveBeenCalledTimes(2)
  })

  it('la API no arranca con token de GitHub y sin repositorio', () => {
    expect(() => cargarConfig({ GITHUB_TOKEN_DRIFT: 'x'.repeat(30) })).toThrow(/GITHUB_REPOSITORIO/)
  })
})
