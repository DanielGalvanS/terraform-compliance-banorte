import { beforeAll, describe, expect, it } from 'vitest'
import { configDePrueba, conToken, tokenDe, USUARIOS } from './auth.ts'
import { construirApp, PREFIJO } from '../src/app.ts'
import { coincideRecurso, estadoDeRecurso, etiquetasFaltantes } from '../src/model/recursos.ts'
import { excepcionesEnMemoria } from '../src/repositorios/excepcionesRepositorio.ts'
import { repositorioEnMemoria, type HallazgosRepositorio } from '../src/repositorios/hallazgosRepositorio.ts'
import { inventarioEnMemoria } from '../src/repositorios/inventarioRepositorio.ts'
import type { NuevaFotoInventario } from '../src/model/inventario.ts'

const OBLIGATORIAS = ['duenio', 'ambiente', 'clasificacion_datos', 'centro_costos', 'marco_aplicable']
const completas = Object.fromEntries(OBLIGATORIAS.map((c) => [c, 'x']))
const ETIQUETABLES = ['google_storage_bucket', 'google_secret_manager_secret']

describe('etiquetas faltantes', () => {
  it('ninguna cuando están todas', () => {
    expect(etiquetasFaltantes(completas, OBLIGATORIAS)).toEqual([])
  })

  it('detecta la ausente', () => {
    const { centro_costos: _, ...parciales } = completas
    expect(etiquetasFaltantes(parciales, OBLIGATORIAS)).toEqual(['centro_costos'])
  })

  // Una etiqueta vacía no cumple: el campo existe pero no dice nada.
  it('una etiqueta en blanco cuenta como ausente', () => {
    expect(etiquetasFaltantes({ ...completas, duenio: '   ' }, OBLIGATORIAS)).toEqual(['duenio'])
  })

  it('las etiquetas extra no estorban', () => {
    expect(etiquetasFaltantes({ ...completas, equipo: 'pagos' }, OBLIGATORIAS)).toEqual([])
  })

  // Una VPC no admite labels en GCP: exigírselas marcaría como incumplidor un
  // recurso que nadie puede arreglar.
  it('no exige etiquetas a un tipo que no las admite', () => {
    expect(
      etiquetasFaltantes({}, OBLIGATORIAS, 'google_compute_network', ETIQUETABLES),
    ).toEqual([])
  })

  it('sí las exige a un tipo que las admite', () => {
    expect(
      etiquetasFaltantes({}, OBLIGATORIAS, 'google_storage_bucket', ETIQUETABLES),
    ).toEqual(OBLIGATORIAS)
  })
})

describe('estado derivado', () => {
  it('sin hallazgos y con etiquetas, conforme', () => {
    expect(estadoDeRecurso([], [])).toBe('Conforme')
  })

  it('un hallazgo abierto manda sobre todo lo demás', () => {
    expect(estadoDeRecurso(['centro_costos'], [{ estado: 'Abierto' }])).toBe('No conforme')
  })

  it('sin hallazgos pero con etiquetas faltantes', () => {
    expect(estadoDeRecurso(['centro_costos'], [])).toBe('Sin etiqueta')
  })

  it('en remediación es advertencia, no incumplimiento', () => {
    expect(estadoDeRecurso([], [{ estado: 'En remediación' }])).toBe('Advertencia')
  })

  it('un hallazgo cerrado ya no afecta', () => {
    expect(estadoDeRecurso([], [{ estado: 'Cerrado' }])).toBe('Conforme')
  })

  it('una excepción vigente tampoco', () => {
    expect(estadoDeRecurso([], [{ estado: 'Excepción' }])).toBe('Conforme')
  })
})

describe('coincidencia de recursos', () => {
  const corta = 'google_compute_firewall.allow_ssh'

  it('la misma dirección coincide', () => {
    expect(coincideRecurso(corta, corta)).toBe(true)
  })

  it('la dirección con módulo coincide con la corta, en los dos sentidos', () => {
    const larga = `module.firewall.${corta}`
    expect(coincideRecurso(corta, larga)).toBe(true)
    expect(coincideRecurso(larga, corta)).toBe(true)
  })

  it('el mismo nombre con otro tipo no coincide', () => {
    expect(
      coincideRecurso('google_sql_database_instance.main', 'google_compute_instance.main'),
    ).toBe(false)
  })

  it('un nombre que solo contiene al otro no coincide', () => {
    expect(coincideRecurso(corta, 'google_compute_firewall.allow_ssh_extra')).toBe(false)
    expect(coincideRecurso(corta, 'ssh')).toBe(false)
  })

  it('vacío no coincide con nada', () => {
    expect(coincideRecurso(corta, '')).toBe(false)
  })
})

describe('ruta de recursos', () => {
  let app: Awaited<ReturnType<typeof construirApp>>

  beforeAll(async () => {
    app = await construirApp({ config: configDePrueba() })
    await app.ready()
  })

  const pedir = async (query = '') =>
    (await app.inject(conToken({ method: 'GET', url: `${PREFIJO}/recursos${query}` }))).json()

  it('a la VPC no se le exigen etiquetas', async () => {
    const { recursos } = await pedir()
    const vpc = recursos.find((r: { nombre: string }) => r.nombre === 'vpc-mdc-prod')
    expect(vpc.etiquetasFaltantes).toEqual([])
    expect(vpc.estado).toBe('Conforme')
  })

  it('la cobertura se mide sobre los recursos etiquetables', async () => {
    const { recursos, resumen } = await pedir()
    expect(resumen.etiquetables).toBeLessThan(recursos.length)
    expect(resumen.coberturaEtiquetas).toBeGreaterThan(50)
  })

  it('marca no conforme el recurso con hallazgo abierto', async () => {
    // Sin excepciones: en la semilla, EXC-1048 cubre este firewall.
    const sinExcepciones = await construirApp({
      config: configDePrueba(),
      excepciones: excepcionesEnMemoria([]),
    })
    const { recursos } = (
      await sinExcepciones.inject(conToken({ method: 'GET', url: `${PREFIJO}/recursos` }))
    ).json()
    const firewall = recursos.find((r: { nombre: string }) => r.nombre === 'fw-allow-ssh')
    expect(firewall.estado).toBe('No conforme')
    await sinExcepciones.close()
  })

  it('con una excepción vigente, el hallazgo deja de contar como incumplimiento', async () => {
    const { recursos } = await pedir()
    const firewall = recursos.find((r: { nombre: string }) => r.nombre === 'fw-allow-ssh')
    expect(firewall.estado).not.toBe('No conforme')
  })

  it('marca sin etiqueta al que le falta una clave', async () => {
    const { recursos } = await pedir()
    const secreto = recursos.find((r: { nombre: string }) => r.nombre === 'sm-app-secrets')
    expect(secreto.estado).toBe('Sin etiqueta')
    expect(secreto.etiquetasFaltantes).toEqual(['centro_costos'])
  })

  it('el que está en remediación sale como advertencia', async () => {
    const { recursos } = await pedir()
    const sql = recursos.find((r: { nombre: string }) => r.nombre === 'sql-mdc-qa-01')
    expect(sql.estado).toBe('Advertencia')
  })

  it('filtra por módulo', async () => {
    const { recursos } = await pedir('?modulo=network')
    expect(recursos.length).toBeGreaterThan(0)
    for (const r of recursos) expect(r.modulo).toBe('network')
  })

  it('busca por nombre', async () => {
    const { recursos } = await pedir('?buscar=ssh')
    expect(recursos.map((r: { nombre: string }) => r.nombre)).toEqual(['fw-allow-ssh'])
  })

  // Una búsqueda no debe cambiar la cobertura del ambiente.
  it('el resumen no depende del filtro', async () => {
    const sinFiltro = await pedir()
    const filtrado = await pedir('?buscar=ssh')
    expect(filtrado.resumen).toEqual(sinFiltro.resumen)
    expect(filtrado.recursos.length).toBeLessThan(sinFiltro.recursos.length)
  })

  // La cobertura se mide sobre los etiquetables, así que la comprobación es
  // la coherencia aritmética del propio resumen.
  it('la cobertura concuerda con las cifras que la acompañan', async () => {
    const { resumen } = await pedir()
    expect(resumen.conEtiquetasCompletas).toBeLessThanOrEqual(resumen.etiquetables)
    expect(resumen.etiquetables).toBeLessThanOrEqual(resumen.total)
    const esperada =
      Math.round((resumen.conEtiquetasCompletas / resumen.etiquetables) * 1000) / 10
    expect(resumen.coberturaEtiquetas).toBe(esperada)
  })
})

describe('foto del inventario', () => {
  const foto = (cambios: Partial<NuevaFotoInventario> = {}): NuevaFotoInventario => ({
    origen: 'drift',
    commit: 'abc1234',
    url: 'https://github.com/org/repo/actions/runs/123',
    tomadaEn: '2026-11-30T10:00:00+00:00',
    recursos: [
      {
        direccion: 'module.compute.google_compute_instance.estas["vm-mdc-dev-01"]',
        nombre: 'vm-mdc-dev-01',
        tipo: 'google_compute_instance',
        modulo: 'compute',
        proveedor: 'google',
        ubicacion: 'us-central1-a',
        etiquetas: completas,
      },
      {
        direccion: 'module.logging.google_storage_bucket.evidencia',
        nombre: 'mdc-dev-evidencia',
        tipo: 'google_storage_bucket',
        modulo: 'logging',
        proveedor: 'google',
        ubicacion: 'US-CENTRAL1',
        etiquetas: { duenio: 'plataforma' },
      },
      {
        direccion: 'module.firewall.google_compute_firewall.ssh_iap',
        nombre: 'mdc-dev-permitir-ssh-iap',
        tipo: 'google_compute_firewall',
        modulo: 'firewall',
        proveedor: 'google',
        ubicacion: null,
        etiquetas: {},
      },
    ],
    ...cambios,
  })

  const nueva = async (hallazgos?: HallazgosRepositorio) => {
    const app = await construirApp({
      config: configDePrueba(),
      inventario: inventarioEnMemoria(),
      excepciones: excepcionesEnMemoria([]),
      ...(hallazgos === undefined ? {} : { hallazgos }),
    })
    await app.ready()
    return app
  }
  const mandar = async (
    app: Awaited<ReturnType<typeof construirApp>>,
    cuerpo: unknown,
    identidad: (typeof USUARIOS)[keyof typeof USUARIOS] = USUARIOS.pipeline,
    ambiente = 'Dev',
  ) =>
    app.inject(
      conToken(
        { method: 'PUT', url: `${PREFIJO}/inventario/${ambiente}`, payload: cuerpo as object },
        await tokenDe(identidad),
      ),
    )
  const leer = async (app: Awaited<ReturnType<typeof construirApp>>, query = '') =>
    (await app.inject(conToken({ method: 'GET', url: `${PREFIJO}/recursos${query}` }))).json()

  it('sin foto y sin base, sirve los recursos de ejemplo y lo dice', async () => {
    const app = await nueva()
    const cuerpo = await leer(app)
    expect(cuerpo.fuente).toBe('ejemplo')
    expect(cuerpo.fotos).toEqual([])
    expect(cuerpo.recursos.length).toBeGreaterThan(0)
    await app.close()
  })

  it('con foto, sirve solo lo que trae la foto y dice de qué corrida salió', async () => {
    const app = await nueva()
    const respuesta = await mandar(app, foto())
    expect(respuesta.statusCode).toBe(200)
    expect(respuesta.json()).toMatchObject({
      ambiente: 'Dev',
      origen: 'drift',
      commit: 'abc1234',
      total: 3,
      registradaPor: 'Pipeline',
    })

    const cuerpo = await leer(app)
    expect(cuerpo.fuente).toBe('estado')
    expect(cuerpo.fotos).toHaveLength(1)
    expect(cuerpo.fotos[0]).toMatchObject({ url: 'https://github.com/org/repo/actions/runs/123', total: 3 })
    expect(cuerpo.recursos.map((r: { nombre: string }) => r.nombre)).toEqual([
      'vm-mdc-dev-01',
      'mdc-dev-evidencia',
      'mdc-dev-permitir-ssh-iap',
    ])
    for (const recurso of cuerpo.recursos) expect(recurso.ambiente).toBe('Dev')
    await app.close()
  })

  it('deriva etiquetas faltantes y cobertura de la foto, con el catálogo', async () => {
    const app = await nueva()
    await mandar(app, foto())
    const { recursos, resumen } = await leer(app)
    const porNombre = Object.fromEntries(recursos.map((r: { nombre: string }) => [r.nombre, r]))
    expect(porNombre['vm-mdc-dev-01'].estado).toBe('Conforme')
    expect(porNombre['mdc-dev-evidencia'].estado).toBe('Sin etiqueta')
    expect(porNombre['mdc-dev-evidencia'].etiquetasFaltantes).toContain('centro_costos')
    // Un firewall no admite etiquetas: no se le exigen.
    expect(porNombre['mdc-dev-permitir-ssh-iap'].etiquetasFaltantes).toEqual([])
    expect(resumen).toMatchObject({ total: 3, modulos: 3, etiquetables: 2, conEtiquetasCompletas: 1 })
    expect(resumen.coberturaEtiquetas).toBe(50)
    await app.close()
  })

  it('un hallazgo abierto de la compuerta marca no conforme al recurso de esa dirección', async () => {
    const hallazgos = repositorioEnMemoria()
    await hallazgos.crear({
      control: 'CO-NET-01',
      titulo: 'Administración remota expuesta a internet',
      recurso: 'module.firewall.google_compute_firewall.ssh_iap',
      severidad: 'Crítica',
      ambiente: 'Dev',
      origen: 'Plan',
      mensaje: 'CO-NET-01: expone el puerto 22',
    })
    const app = await nueva(hallazgos)
    await mandar(app, foto())
    const { recursos, resumen } = await leer(app)
    const firewall = recursos.find((r: { nombre: string }) => r.nombre === 'mdc-dev-permitir-ssh-iap')
    expect(firewall.estado).toBe('No conforme')
    expect(resumen.noConformes).toBe(1)
    await app.close()
  })

  // Los cambios a mano llegan por el registro de auditoría con la ruta del
  // recurso en GCP, no con su dirección de Terraform.
  it('un cambio hecho a mano se cruza por el nombre del recurso en GCP', async () => {
    const hallazgos = repositorioEnMemoria()
    await hallazgos.crear({
      control: null,
      titulo: 'Cambio fuera de Terraform: setLabels',
      recurso: 'zones/us-central1-a/instances/vm-mdc-dev-01',
      severidad: 'Media',
      ambiente: 'Dev',
      origen: 'Evento',
      mensaje: 'Alguien cambió las etiquetas a mano',
    })
    const app = await nueva(hallazgos)
    await mandar(app, foto())
    const { recursos } = await leer(app)
    const vm = recursos.find((r: { nombre: string }) => r.nombre === 'vm-mdc-dev-01')
    expect(vm.estado).toBe('No conforme')
    await app.close()
  })

  it('mandar otra foto reemplaza el inventario del ambiente', async () => {
    const app = await nueva()
    await mandar(app, foto())
    await mandar(app, foto({ commit: 'def5678', origen: 'apply', recursos: foto().recursos.slice(0, 1) }))
    const cuerpo = await leer(app)
    expect(cuerpo.recursos).toHaveLength(1)
    expect(cuerpo.fotos).toHaveLength(1)
    expect(cuerpo.fotos[0]).toMatchObject({ commit: 'def5678', origen: 'apply', total: 1 })
    await app.close()
  })

  it('cada ambiente tiene su foto y se puede filtrar', async () => {
    const app = await nueva()
    await mandar(app, foto())
    await mandar(app, foto({ recursos: foto().recursos.slice(0, 1) }), USUARIOS.pipeline, 'QA')
    const todo = await leer(app)
    expect(todo.fotos.map((f: { ambiente: string }) => f.ambiente)).toEqual(['Dev', 'QA'])
    expect(todo.recursos).toHaveLength(4)
    const soloQa = await leer(app, '?ambiente=QA')
    expect(soloQa.recursos.map((r: { ambiente: string }) => r.ambiente)).toEqual(['QA'])
    await app.close()
  })

  it('solo el Pipeline puede mandar la foto', async () => {
    const app = await nueva()
    for (const identidad of [USUARIOS.lead, USUARIOS.auditor, USUARIOS.agente, USUARIOS.desarrollador]) {
      expect((await mandar(app, foto(), identidad)).statusCode).toBe(403)
    }
    const sinToken = await app.inject({ method: 'PUT', url: `${PREFIJO}/inventario/Dev`, payload: foto() })
    expect(sinToken.statusCode).toBe(401)
    expect((await leer(app)).fuente).toBe('ejemplo')
    await app.close()
  })

  it('rechaza una foto mal formada o con direcciones repetidas', async () => {
    const app = await nueva()
    const base = foto()
    expect((await mandar(app, { ...base, origen: 'inventado' })).statusCode).toBe(400)
    expect((await mandar(app, base, USUARIOS.pipeline, 'Marte')).statusCode).toBe(400)
    const repetida = await mandar(app, { ...base, recursos: [base.recursos[0], base.recursos[0]] })
    expect(repetida.statusCode).toBe(422)
    expect(repetida.json().motivos[0].campo).toBe('recursos.1')
    await app.close()
  })

  // El esquema es la última barrera: aunque el script se equivocara, un
  // atributo del estado no tiene dónde entrar.
  it('descarta cualquier campo que no sea metadato de inventario', async () => {
    const app = await nueva()
    const conExtra = foto()
    Object.assign(conExtra.recursos[0]!, { private_key: 'no-deberia-guardarse', ip_address: '10.0.0.5' })
    expect((await mandar(app, conExtra)).statusCode).toBe(200)
    const texto = JSON.stringify(await leer(app))
    expect(texto).not.toContain('no-deberia-guardarse')
    expect(texto).not.toContain('10.0.0.5')
    await app.close()
  })
})
