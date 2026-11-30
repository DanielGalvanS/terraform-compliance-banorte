import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT, type JWTPayload } from 'jose'
import { beforeAll, describe, expect, it } from 'vitest'
import { construirApp, PREFIJO } from '../src/app.ts'
import { leerServicios, verificadorServicios } from '../src/auth/verificador.ts'
import { cargarConfig } from '../src/config.ts'
import type { NuevaEjecucion } from '../src/model/esquemas.ts'
import { validarEjecucion } from '../src/model/reglasEjecuciones.ts'
import { configDePrueba, conToken, tokenDe, USUARIOS } from './auth.ts'

const HUELLA = 'a'.repeat(64)

const corrida = (cambios: Partial<NuevaEjecucion> = {}): NuevaEjecucion => ({
  clave: 'github:123:1:plan',
  tipo: 'plan',
  ambiente: 'Dev',
  resultado: 'bloqueado',
  commit: 'abc1234',
  pullRequest: 47,
  lanzadaPor: 'juan',
  aprobadaPor: null,
  comentarioAprobacion: null,
  huellaPlan: null,
  violaciones: 2,
  recursos: ['google_compute_firewall.ssh'],
  url: 'https://github.com/org/repo/actions/runs/123',
  fecha: '2026-11-30T10:00:00-06:00',
  ...cambios,
})

describe('reglas de una corrida', () => {
  it('acepta una corrida coherente', () => {
    expect(validarEjecucion(corrida())).toEqual([])
    expect(
      validarEjecucion(
        corrida({ tipo: 'apply', resultado: 'aplicado', aprobadaPor: 'bernardo', huellaPlan: HUELLA }),
      ),
    ).toEqual([])
  })

  it('rechaza un resultado que no corresponde al tipo', () => {
    expect(validarEjecucion(corrida({ tipo: 'apply', resultado: 'conforme' })).map((m) => m.campo)).toEqual([
      'resultado',
    ])
    expect(validarEjecucion(corrida({ tipo: 'drift', resultado: 'aplicado' })).map((m) => m.campo)).toContain(
      'resultado',
    )
  })

  it('solo apply y despliegue llevan aprobación', () => {
    expect(validarEjecucion(corrida({ aprobadaPor: 'alguien' })).map((m) => m.campo)).toEqual(['aprobadaPor'])
  })

  it('un apply aplicado lleva la huella del plan', () => {
    expect(
      validarEjecucion(corrida({ tipo: 'apply', resultado: 'aplicado' })).map((m) => m.campo),
    ).toEqual(['huellaPlan'])
  })
})

describe('rutas de ejecuciones', () => {
  const pipeline = async () => tokenDe(USUARIOS.pipeline)

  it('el Pipeline registra; repetir la clave no duplica', async () => {
    const app = await construirApp({ config: configDePrueba() })
    const token = await pipeline()
    const primera = await app.inject(conToken({ method: 'POST', url: `${PREFIJO}/ejecuciones`, payload: corrida() }, token))
    expect(primera.statusCode).toBe(201)
    expect(primera.json()).toMatchObject({ resultado: 'bloqueado', pullRequest: 47, registradaPor: 'Pipeline' })

    const repetida = await app.inject(conToken({ method: 'POST', url: `${PREFIJO}/ejecuciones`, payload: corrida() }, token))
    expect(repetida.statusCode).toBe(200)
    expect(repetida.json().id).toBe(primera.json().id)

    const lista = await app.inject(conToken({ method: 'GET', url: `${PREFIJO}/ejecuciones?pullRequest=47` }))
    expect(lista.json().ejecuciones).toHaveLength(1)
    const una = await app.inject(conToken({ method: 'GET', url: `${PREFIJO}/ejecuciones/${primera.json().id}` }))
    expect(una.statusCode).toBe(200)
    await app.close()
  })

  it('el Auditor lee pero no registra; una persona no registra corridas', async () => {
    const app = await construirApp({ config: configDePrueba() })
    const auditor = await tokenDe(USUARIOS.auditor)
    const lead = await tokenDe(USUARIOS.lead)
    expect((await app.inject(conToken({ method: 'GET', url: `${PREFIJO}/ejecuciones` }, auditor))).statusCode).toBe(200)
    for (const token of [auditor, lead]) {
      const r = await app.inject(conToken({ method: 'POST', url: `${PREFIJO}/ejecuciones`, payload: corrida() }, token))
      expect(r.statusCode).toBe(403)
    }
    await app.close()
  })

  it('una corrida incoherente responde 422 con motivos', async () => {
    const app = await construirApp({ config: configDePrueba() })
    const r = await app.inject(
      conToken(
        { method: 'POST', url: `${PREFIJO}/ejecuciones`, payload: corrida({ tipo: 'apply', resultado: 'conforme' }) },
        await pipeline(),
      ),
    )
    expect(r.statusCode).toBe(422)
    expect(r.json().motivos[0].campo).toBe('resultado')
    await app.close()
  })

  it('lista de la más reciente a la más antigua y filtra por tipo', async () => {
    const app = await construirApp({ config: configDePrueba() })
    const token = await pipeline()
    await app.inject(conToken({ method: 'POST', url: `${PREFIJO}/ejecuciones`, payload: corrida() }, token))
    await app.inject(
      conToken(
        {
          method: 'POST',
          url: `${PREFIJO}/ejecuciones`,
          payload: corrida({ clave: 'github:124:1:drift', tipo: 'drift', resultado: 'drift', pullRequest: null }),
        },
        token,
      ),
    )
    const todas = (await app.inject(conToken({ method: 'GET', url: `${PREFIJO}/ejecuciones` }))).json().ejecuciones
    expect(todas.map((e: { tipo: string }) => e.tipo)).toEqual(['drift', 'plan'])
    const drift = (await app.inject(conToken({ method: 'GET', url: `${PREFIJO}/ejecuciones?tipo=drift` }))).json()
    expect(drift.ejecuciones).toHaveLength(1)
    await app.close()
  })
})

describe('tokens de cuentas de servicio de Google', () => {
  const CI_PLAN = 'ci-plan@proyecto.iam.gserviceaccount.com'
  const AUDIENCIA = 'compliance-ops-api'
  let firmar: (claims: JWTPayload, opciones?: { emisor?: string; audiencia?: string }) => Promise<string>
  let llaves: ReturnType<typeof createLocalJWKSet>

  beforeAll(async () => {
    const par = await generateKeyPair('RS256')
    const publica = { ...(await exportJWK(par.publicKey)), kid: 'k1', alg: 'RS256' }
    llaves = createLocalJWKSet({ keys: [publica] })
    firmar = (claims, { emisor = 'https://accounts.google.com', audiencia = AUDIENCIA } = {}) =>
      new SignJWT(claims)
        .setProtectedHeader({ alg: 'RS256', kid: 'k1' })
        .setIssuer(emisor)
        .setAudience(audiencia)
        .setSubject('1234567890')
        .setIssuedAt()
        .setExpirationTime('1h')
        .sign(par.privateKey)
  })

  const verificador = () =>
    verificadorServicios({ cuentas: leerServicios(`${CI_PLAN}=Pipeline`), audiencia: AUDIENCIA, llaves })

  it('una cuenta de la lista entra con el rol de la lista', async () => {
    const token = await firmar({ email: CI_PLAN, email_verified: true })
    expect(await verificador().verificar(token)).toEqual({
      sujeto: '1234567890',
      nombre: CI_PLAN,
      rol: 'Pipeline',
      email: CI_PLAN,
    })
  })

  it('ignora un rol pedido en el token', async () => {
    const token = await firmar({ email: CI_PLAN, email_verified: true, rol: 'Compliance Lead' })
    expect((await verificador().verificar(token))?.rol).toBe('Pipeline')
  })

  it('rechaza cuentas fuera de la lista, correo sin verificar, otra audiencia u otro emisor', async () => {
    const v = verificador()
    expect(await v.verificar(await firmar({ email: 'otra@proyecto.iam.gserviceaccount.com', email_verified: true }))).toBeNull()
    expect(await v.verificar(await firmar({ email: CI_PLAN, email_verified: false }))).toBeNull()
    expect(await v.verificar(await firmar({ email: CI_PLAN, email_verified: true }, { audiencia: 'otro-servicio' }))).toBeNull()
    expect(
      await v.verificar(await firmar({ email: CI_PLAN, email_verified: true }, { emisor: 'https://securetoken.google.com/x' })),
    ).toBeNull()
    expect(await v.verificar('no-es-un-token')).toBeNull()
  })

  it('la lista solo admite roles de servicio y correos de cuenta de servicio', () => {
    expect(leerServicios(`${CI_PLAN}=Pipeline, agente@p.iam.gserviceaccount.com=Agente`).size).toBe(2)
    expect(() => leerServicios(`${CI_PLAN}=Compliance Lead`)).toThrow(/solo puede ser/)
    expect(() => leerServicios('persona@banorte.mx=Pipeline')).toThrow(/no es correo/)
    expect(() => leerServicios(CI_PLAN)).toThrow(/no es correo/)
  })

  it('la API no arranca con AUTH_SERVICIOS mal escrita', () => {
    expect(() => cargarConfig({ AUTH_SERVICIOS: `${CI_PLAN}=Aprobador` })).toThrow(/AUTH_SERVICIOS/)
  })
})
