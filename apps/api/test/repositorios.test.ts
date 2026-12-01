/**
 * El contrato de los repositorios: las mismas pruebas corren contra la versión
 * en memoria y contra Postgres. Si las dos pasan, las rutas no notan cuál usan.
 *
 * Postgres necesita PRUEBAS_DATABASE_URL, una base que se puede borrar entera
 * (cada prueba la deja vacía). En CI la pone aplicaciones.yml con un Postgres
 * de servicio; ahí, si falta, la prueba falla en vez de saltarse en silencio.
 *
 *   PRUEBAS_DATABASE_URL=postgres://postgres@127.0.0.1:5432/pruebas npm test
 */
import { randomUUID } from 'node:crypto'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { construirApp, PREFIJO } from '../src/app.ts'
import { verificadorLocal } from '../src/auth/verificador.ts'
import { conectar, migrar, type Base } from '../src/db/conexion.ts'
import type { DecisionAgente, NuevaEjecucion, NuevoHallazgo } from '../src/model/esquemas.ts'
import {
  decisionesEnMemoria,
  type DecisionesRepositorio,
} from '../src/repositorios/decisionesRepositorio.ts'
import {
  excepcionesEnMemoria,
  type ExcepcionesRepositorio,
  type ExcepcionGuardada,
} from '../src/repositorios/excepcionesRepositorio.ts'
import {
  ejecucionesEnMemoria,
  ejecucionesEnPostgres,
  type EjecucionesRepositorio,
} from '../src/repositorios/ejecucionesRepositorio.ts'
import {
  repositorioEnMemoria,
  type HallazgosRepositorio,
} from '../src/repositorios/hallazgosRepositorio.ts'
import {
  inventarioEnMemoria,
  inventarioEnPostgres,
  type InventarioRepositorio,
} from '../src/repositorios/inventarioRepositorio.ts'
import type { NuevaFotoInventario } from '../src/model/inventario.ts'
import {
  decisionesEnPostgres,
  excepcionesEnPostgres,
  hallazgosEnPostgres,
} from '../src/repositorios/postgres.ts'
import { configDePrueba, conToken, SECRETO_PRUEBAS, tokenDe, USUARIOS } from './auth.ts'

type Repositorios = {
  hallazgos: HallazgosRepositorio
  excepciones: ExcepcionesRepositorio
  decisiones: DecisionesRepositorio
  ejecuciones: EjecucionesRepositorio
  inventario: InventarioRepositorio
}

const URL_PRUEBAS = process.env['PRUEBAS_DATABASE_URL']
if (process.env['CI'] === 'true' && URL_PRUEBAS === undefined) {
  throw new Error('En CI hace falta PRUEBAS_DATABASE_URL: sin ella no se prueba Postgres')
}

const enDias = (dias: number) => new Date(Date.now() + dias * 86_400_000).toISOString().slice(0, 10)

const nuevoHallazgo = (cambios: Partial<NuevoHallazgo> = {}): NuevoHallazgo => ({
  control: 'CO-NET-01',
  titulo: 'SSH abierto a internet',
  recurso: 'module.firewall.google_compute_firewall.ssh',
  severidad: 'Crítica',
  ambiente: 'Dev',
  origen: 'Plan',
  mensaje: 'CO-NET-01: el puerto 22 admite 0.0.0.0/0',
  ...cambios,
})

type DatosExcepcion = Parameters<ExcepcionesRepositorio['crear']>[0]
const nuevaExcepcion = (cambios: Partial<DatosExcepcion> = {}): DatosExcepcion => ({
  control: 'CO-NET-01',
  recurso: 'module.firewall.google_compute_firewall.ssh',
  ambiente: 'Dev',
  justificacion: 'Migración acotada del clúster legado, con ventana definida.',
  solicitadaPor: 'Carlos Vega',
  solicitanteSujeto: 'carlos.vega',
  aprobadorSolicitado: 'Roberto Silva',
  aprobadaPor: null,
  solicitadaEn: new Date().toISOString(),
  venceEl: enDias(30),
  planRemediacion: null,
  ...cambios,
})

const nuevaDecision = (cambios: Partial<DecisionAgente> = {}): Omit<DecisionAgente, 'registradaEn'> => ({
  id: randomUUID(),
  ejecucionId: `ejecucion-${randomUUID()}`,
  fecha: '2026-11-30T10:15:00-06:00',
  origen: 'Plan',
  ambiente: 'Dev',
  commit: 'abc1234',
  resultadoCompuerta: 'bloqueado',
  estado: 'analizado',
  resumen: 'Una violación de red.',
  clasificaciones: [
    {
      violacion: 'V01',
      control: 'CO-NET-01',
      recurso: 'module.firewall.google_compute_firewall.ssh',
      severidad: 'Crítica',
      prioridad: 1,
      accionSugerida: 'proponer_pr',
      confianza: 90,
      explicacion: 'SSH abierto.',
      remediacion: 'Limitar al rango de IAP.',
      hallazgoId: null,
    },
  ],
  herramientasUsadas: ['catalogo'],
  ajustes: [],
  modelo: null,
  versionPrompt: 'v1',
  hashEntradas: `sha256:${'a'.repeat(64)}`,
  error: null,
  registradaPor: 'agente',
  ...cambios,
})

const nuevaFoto = (cambios: Partial<NuevaFotoInventario> = {}): NuevaFotoInventario => ({
  origen: 'drift',
  commit: 'abc1234',
  url: 'https://github.com/org/repo/actions/runs/123',
  tomadaEn: '2026-11-30T10:00:00+00:00',
  recursos: [
    {
      direccion: 'module.compute.google_compute_instance.estas["vm-01"]',
      nombre: 'vm-01',
      tipo: 'google_compute_instance',
      modulo: 'compute',
      proveedor: 'google',
      ubicacion: 'us-central1-a',
      etiquetas: { duenio: 'plataforma', ambiente: 'dev' },
    },
    {
      direccion: 'module.red.google_compute_network.esta',
      nombre: 'mdc-dev',
      tipo: 'google_compute_network',
      modulo: 'network',
      proveedor: 'google',
      ubicacion: null,
      etiquetas: {},
    },
  ],
  ...cambios,
})

const nuevaEjecucion = (cambios: Partial<NuevaEjecucion> = {}): NuevaEjecucion => ({
  clave: `github:${randomUUID()}:1:plan`,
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
  url: 'https://github.com/org/repo/actions/runs/1',
  fecha: '2026-11-30T10:00:00-06:00',
  ...cambios,
})

function contrato(nombre: string, preparar: () => Promise<Repositorios>) {
  describe(`repositorios en ${nombre}`, () => {
    let r: Repositorios
    beforeEach(async () => {
      r = await preparar()
    })

    describe('hallazgos', () => {
      it('crea uno abierto y lo devuelve por id', async () => {
        const { hallazgo, yaExistia } = await r.hallazgos.crear(nuevoHallazgo())
        expect(yaExistia).toBe(false)
        expect(hallazgo.estado).toBe('Abierto')
        expect(hallazgo).not.toHaveProperty('detalle')
        expect(Number.isNaN(Date.parse(hallazgo.detectadoEn))).toBe(false)
        expect(await r.hallazgos.obtener(hallazgo.id)).toEqual(hallazgo)
      })

      it('con la misma clave no duplica', async () => {
        const primero = await r.hallazgos.crear(nuevoHallazgo(), 'clave-1')
        const segundo = await r.hallazgos.crear(nuevoHallazgo({ titulo: 'otro' }), 'clave-1')
        expect(segundo.yaExistia).toBe(true)
        expect(segundo.hallazgo).toEqual(primero.hallazgo)
        expect(await r.hallazgos.listar({})).toHaveLength(1)
      })

      it('lista en orden de llegada y filtra', async () => {
        await r.hallazgos.crear(nuevoHallazgo({ titulo: 'uno', severidad: 'Alta' }))
        await r.hallazgos.crear(nuevoHallazgo({ titulo: 'dos', control: 'CO-DB-02', ambiente: 'Prod' }))
        await r.hallazgos.crear(nuevoHallazgo({ titulo: 'tres', recurso: 'google_sql_database_instance.main' }))
        expect((await r.hallazgos.listar({})).map((h) => h.titulo)).toEqual(['uno', 'dos', 'tres'])
        expect((await r.hallazgos.listar({ severidad: 'Alta' })).map((h) => h.titulo)).toEqual(['uno'])
        expect((await r.hallazgos.listar({ control: 'CO-DB-02' })).map((h) => h.titulo)).toEqual(['dos'])
        expect((await r.hallazgos.listar({ ambiente: 'Prod' })).map((h) => h.titulo)).toEqual(['dos'])
      })

      it('filtra por recurso con dirección corta o con módulo', async () => {
        await r.hallazgos.crear(nuevoHallazgo())
        expect(await r.hallazgos.listar({ recurso: 'google_compute_firewall.ssh' })).toHaveLength(1)
        expect(
          await r.hallazgos.listar({ recurso: 'module.firewall.google_compute_firewall.ssh' }),
        ).toHaveLength(1)
        expect(await r.hallazgos.listar({ recurso: 'google_compute_firewall.otra' })).toHaveLength(0)
      })

      it('cambia el estado y responde null si no existe', async () => {
        const { hallazgo } = await r.hallazgos.crear(nuevoHallazgo())
        const cambiado = await r.hallazgos.cambiarEstado(hallazgo.id, 'En remediación')
        expect(cambiado?.estado).toBe('En remediación')
        expect((await r.hallazgos.obtener(hallazgo.id))?.estado).toBe('En remediación')
        expect(await r.hallazgos.listar({ estado: 'Abierto' })).toHaveLength(0)
        expect(await r.hallazgos.cambiarEstado(randomUUID(), 'Cerrado')).toBeNull()
        expect(await r.hallazgos.obtener(randomUUID())).toBeNull()
      })
    })

    describe('excepciones', () => {
      it('nace pendiente, con código propio y sin decisión', async () => {
        const datos = nuevaExcepcion()
        const creada = await r.excepciones.crear(datos)
        expect(creada.estadoGuardado).toBe('Pendiente')
        expect(creada.codigo).toMatch(/^EXC-\d+$/)
        expect(creada).toMatchObject({
          comentarioDecision: null,
          decididaEn: null,
          revocadaPor: null,
          revocadaEn: null,
          motivoRevocacion: null,
          solicitadaEn: datos.solicitadaEn,
          venceEl: datos.venceEl,
          solicitanteSujeto: 'carlos.vega',
        })
        expect(await r.excepciones.obtener(creada.id)).toEqual(creada)
      })

      it('cada una lleva un código distinto', async () => {
        const a = await r.excepciones.crear(nuevaExcepcion())
        const b = await r.excepciones.crear(nuevaExcepcion())
        expect(a.codigo).not.toBe(b.codigo)
      })

      it('lista la más reciente primero y filtra', async () => {
        await r.excepciones.crear(nuevaExcepcion({ justificacion: 'primera solicitud de prueba' }))
        await r.excepciones.crear(nuevaExcepcion({ justificacion: 'segunda solicitud de prueba', control: 'CO-DB-02' }))
        expect((await r.excepciones.listar({})).map((e) => e.justificacion)).toEqual([
          'segunda solicitud de prueba',
          'primera solicitud de prueba',
        ])
        expect(await r.excepciones.listar({ control: 'CO-DB-02' })).toHaveLength(1)
        expect(await r.excepciones.listar({ recurso: 'google_compute_firewall.ssh' })).toHaveLength(2)
        expect(await r.excepciones.listar({ ambiente: 'Prod' })).toHaveLength(0)
      })

      it('decide, revoca y conserva quién la había aprobado', async () => {
        const creada = await r.excepciones.crear(nuevaExcepcion())
        const decididaEn = new Date().toISOString()
        const aprobada = await r.excepciones.decidir(creada.id, {
          estado: 'Activa',
          decididaPor: 'Roberto Silva',
          comentario: 'Acotada a la ventana de migración.',
          decididaEn,
        })
        expect(aprobada).toMatchObject({
          estadoGuardado: 'Activa',
          aprobadaPor: 'Roberto Silva',
          comentarioDecision: 'Acotada a la ventana de migración.',
          decididaEn,
        })
        expect(await r.excepciones.listar({ estado: 'Activa' })).toHaveLength(1)

        const revocadaEn = new Date().toISOString()
        const revocada = await r.excepciones.revocar(creada.id, {
          revocadaPor: 'Ana Martínez',
          motivo: 'Terminó la migración.',
          revocadaEn,
        })
        expect(revocada).toMatchObject({
          estadoGuardado: 'Revocada',
          aprobadaPor: 'Roberto Silva',
          revocadaPor: 'Ana Martínez',
          motivoRevocacion: 'Terminó la migración.',
          revocadaEn,
        })
        expect(await r.excepciones.decidir(randomUUID(), {
          estado: 'Rechazada',
          decididaPor: 'x',
          comentario: 'x',
          decididaEn,
        })).toBeNull()
      })

      it('una activa con fecha pasada se lista como vencida', async () => {
        const creada = await r.excepciones.crear(nuevaExcepcion({ venceEl: enDias(-1) }))
        await r.excepciones.decidir(creada.id, {
          estado: 'Activa',
          decididaPor: 'Roberto Silva',
          comentario: 'Aprobada antes de vencer.',
          decididaEn: new Date().toISOString(),
        })
        expect(await r.excepciones.listar({ estado: 'Activa' })).toHaveLength(0)
        expect(await r.excepciones.listar({ estado: 'Vencida' })).toHaveLength(1)
      })
    })

    describe('ejecuciones del pipeline', () => {
      it('registra una corrida completa y no la duplica con la misma clave', async () => {
        const datos = nuevaEjecucion()
        const { ejecucion, yaExistia } = await r.ejecuciones.registrar(datos, 'Pipeline')
        expect(yaExistia).toBe(false)
        expect(ejecucion).toMatchObject({ ...datos, registradaPor: 'Pipeline' })
        expect(await r.ejecuciones.obtener(ejecucion.id)).toEqual(ejecucion)
        const otra = await r.ejecuciones.registrar({ ...datos, resultado: 'conforme' }, 'Pipeline')
        expect(otra).toEqual({ ejecucion, yaExistia: true })
        expect(await r.ejecuciones.obtener(randomUUID())).toBeNull()
      })

      it('lista de la más reciente a la más antigua y filtra', async () => {
        const plan = (await r.ejecuciones.registrar(nuevaEjecucion(), 'Pipeline')).ejecucion
        const apply = (
          await r.ejecuciones.registrar(
            nuevaEjecucion({
              tipo: 'apply',
              resultado: 'aplicado',
              pullRequest: null,
              aprobadaPor: 'bernardo',
              huellaPlan: 'a'.repeat(64),
            }),
            'Pipeline',
          )
        ).ejecucion
        expect((await r.ejecuciones.listar({})).map((e) => e.id)).toEqual([apply.id, plan.id])
        expect((await r.ejecuciones.listar({ tipo: 'apply' })).map((e) => e.aprobadaPor)).toEqual(['bernardo'])
        expect((await r.ejecuciones.listar({ pullRequest: 47 })).map((e) => e.id)).toEqual([plan.id])
        expect(await r.ejecuciones.listar({ resultado: 'drift' })).toEqual([])
      })
    })

    describe('inventario', () => {
      it('guarda una foto por ambiente y la devuelve tal cual', async () => {
        expect(await r.inventario.obtener('Dev')).toBeNull()
        expect(await r.inventario.listar()).toEqual([])
        const foto = nuevaFoto()
        const guardada = await r.inventario.guardar('Dev', foto, 'Pipeline')
        expect(guardada).toMatchObject({ ...foto, ambiente: 'Dev', registradaPor: 'Pipeline' })
        expect(await r.inventario.obtener('Dev')).toEqual(guardada)
        expect(await r.inventario.obtener('Prod')).toBeNull()
      })

      // El inventario es lo que hay ahora: la foto nueva sustituye a la vieja.
      it('una foto nueva reemplaza a la anterior del mismo ambiente', async () => {
        await r.inventario.guardar('Dev', nuevaFoto(), 'Pipeline')
        const otra = nuevaFoto({ commit: 'def5678', origen: 'apply', recursos: [] })
        await r.inventario.guardar('Dev', otra, 'Pipeline')
        const fotos = await r.inventario.listar()
        expect(fotos).toHaveLength(1)
        expect(fotos[0]).toMatchObject({ commit: 'def5678', origen: 'apply', recursos: [] })
      })

      it('lista las fotos en orden de ambiente', async () => {
        await r.inventario.guardar('Prod', nuevaFoto(), 'Pipeline')
        await r.inventario.guardar('Dev', nuevaFoto(), 'Pipeline')
        expect((await r.inventario.listar()).map((f) => f.ambiente)).toEqual(['Dev', 'Prod'])
      })
    })

    describe('decisiones del agente', () => {
      it('guarda una decisión completa y la encuentra por id y por ejecución', async () => {
        const datos = nuevaDecision()
        const guardada = await r.decisiones.crear(datos)
        expect(guardada).toMatchObject(datos)
        expect(Number.isNaN(Date.parse(guardada.registradaEn))).toBe(false)
        expect(await r.decisiones.obtener(datos.id)).toEqual(guardada)
        expect(await r.decisiones.porEjecucion(datos.ejecucionId)).toEqual(guardada)
        expect(await r.decisiones.porEjecucion('no-existe')).toBeNull()
      })

      it('lista de la más reciente a la más antigua y filtra', async () => {
        const vieja = await r.decisiones.crear(nuevaDecision({ estado: 'sin_violaciones' }))
        const nueva = await r.decisiones.crear(nuevaDecision())
        expect((await r.decisiones.listar({})).map((d) => d.id)).toEqual([nueva.id, vieja.id])
        expect((await r.decisiones.listar({ estado: 'sin_violaciones' })).map((d) => d.id)).toEqual([vieja.id])
        expect((await r.decisiones.listar({ ejecucionId: nueva.ejecucionId })).map((d) => d.id)).toEqual([nueva.id])
      })
    })
  })
}

contrato('memoria', async () => ({
  hallazgos: repositorioEnMemoria(),
  excepciones: excepcionesEnMemoria([] as ExcepcionGuardada[]),
  decisiones: decisionesEnMemoria(),
  ejecuciones: ejecucionesEnMemoria(),
  inventario: inventarioEnMemoria(),
}))

if (URL_PRUEBAS !== undefined) {
  let base: Base | undefined
  afterAll(async () => {
    await base?.cerrar()
  })

  contrato('Postgres', async () => {
    base ??= conectar(URL_PRUEBAS)
    // Base vacía en cada prueba: borra todo y vuelve a migrar.
    await base.sql`drop schema public cascade`
    await base.sql`create schema public`
    await migrar(base.sql)
    return {
      hallazgos: hallazgosEnPostgres(base.db),
      excepciones: excepcionesEnPostgres(base.db),
      decisiones: decisionesEnPostgres(base.db),
      ejecuciones: ejecucionesEnPostgres(base.db),
      inventario: inventarioEnPostgres(base.db),
    }
  })

  describe('migraciones', () => {
    it('aplicarlas dos veces no hace nada la segunda', async () => {
      base ??= conectar(URL_PRUEBAS)
      await base.sql`drop schema public cascade`
      await base.sql`create schema public`
      expect(await migrar(base.sql)).toEqual([
        '0001_inicial.sql',
        '0002_ejecuciones.sql',
        '0003_inventario.sql',
      ])
      expect(await migrar(base.sql)).toEqual([])
    })

    it('se niega a seguir si una migración aplicada cambió', async () => {
      base ??= conectar(URL_PRUEBAS)
      await base.sql`update migraciones set contenido = 'otro' where nombre = '0001_inicial.sql'`
      await expect(migrar(base.sql)).rejects.toThrow(/cambió después de aplicarse/)
    })
  })

  describe('la API con DATABASE_URL', () => {
    // Modo jwks porque la API no arranca con base real y usuarios de
    // demostración; los tokens se verifican con el verificador local inyectado.
    const config = () =>
      configDePrueba({
        DATABASE_URL: URL_PRUEBAS,
        AUTH_MODO: 'jwks',
        AUTH_JWKS_URL: 'https://identidad.invalid/jwks',
        AUTH_EMISOR: 'pruebas',
        AUTH_AUDIENCIA: 'pruebas',
      })
    const arrancar = () => construirApp({ config: config(), verificador: verificadorLocal(SECRETO_PRUEBAS) })

    it('migra al arrancar, empieza sin datos de ejemplo y conserva lo guardado al reiniciar', async () => {
      base ??= conectar(URL_PRUEBAS)
      await base.sql`drop schema public cascade`
      await base.sql`create schema public`

      const primera = await arrancar()
      const salud = await primera.inject({ method: 'GET', url: '/salud' })
      expect(salud.json()).toMatchObject({ persistencia: true })
      const vacia = await primera.inject(conToken({ method: 'GET', url: `${PREFIJO}/hallazgos` }))
      expect(vacia.json().hallazgos).toEqual([])

      // Con base de datos nunca se sirven los recursos de ejemplo.
      const sinFoto = await primera.inject(conToken({ method: 'GET', url: `${PREFIJO}/recursos` }))
      expect(sinFoto.json()).toMatchObject({ recursos: [], fuente: 'sin_foto', fotos: [] })

      const tokenPipeline = await tokenDe(USUARIOS.pipeline)
      const foto = await primera.inject(
        conToken({ method: 'PUT', url: `${PREFIJO}/inventario/Dev`, payload: nuevaFoto() }, tokenPipeline),
      )
      expect(foto.statusCode).toBe(200)
      const creado = await primera.inject(
        conToken({ method: 'POST', url: `${PREFIJO}/hallazgos`, payload: nuevoHallazgo() }, tokenPipeline),
      )
      expect(creado.statusCode).toBe(201)
      await primera.close()

      // Otra instancia, como cuando Cloud Run recicla la anterior.
      const segunda = await arrancar()
      const despues = await segunda.inject(conToken({ method: 'GET', url: `${PREFIJO}/hallazgos` }))
      expect(despues.json().hallazgos.map((h: { id: string }) => h.id)).toEqual([creado.json().id])
      const inventario = await segunda.inject(conToken({ method: 'GET', url: `${PREFIJO}/recursos` }))
      expect(inventario.json().fuente).toBe('estado')
      expect(inventario.json().recursos.map((x: { nombre: string }) => x.nombre)).toEqual(['vm-01', 'mdc-dev'])
      await segunda.close()
    })
  })
}
