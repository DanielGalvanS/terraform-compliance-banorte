import { z } from 'zod'

/**
 * Esquemas del dominio.
 *
 * Son la única definición: validan la entrada en tiempo de ejecución, dan los
 * tipos en compilación y generan el OpenAPI del que sale el cliente del
 * frontend. Un campo nuevo se declara una vez.
 */

export const Severidad = z.enum(['Crítica', 'Alta', 'Media', 'Baja'])

/**
 * Roles de la plataforma. Los cuatro primeros son personas (el diseño de OIDC);
 * Agente y Pipeline son servicios con identidad propia, para que su acceso se
 * pueda acotar y auditar igual que el de una persona.
 */
export const Rol = z.enum([
  'Compliance Lead',
  'Aprobador',
  'Desarrollador',
  'Auditor',
  'Agente',
  'Pipeline',
])
export const Ambiente = z.enum(['Dev', 'QA', 'Prod'])
export const EstadoHallazgo = z.enum(['Abierto', 'En remediación', 'Excepción', 'Cerrado'])
export const Origen = z.enum(['Plan', 'Drift', 'Evento', 'Auditoría'])

/** Lo que se puede hacer en la API; `model/permisos.ts` dice qué rol puede qué. */
export const Accion = z.enum([
  'leer',
  'solicitarExcepcion',
  'decidirExcepcion',
  'revocarExcepcion',
  'cambiarEstadoHallazgo',
  'registrarHallazgo',
  'registrarDecision',
  'registrarEjecucion',
  'registrarInventario',
  'lanzarDrift',
  'registrarCambioNube',
])

/** Quién hace la petición, según el token. Nunca según el cuerpo. */
export const Identidad = z.object({
  sujeto: z.string().min(1).describe('Identificador estable de la persona o el servicio'),
  nombre: z.string().min(1).describe('Nombre que queda en la evidencia'),
  rol: Rol,
  email: z.string().optional().describe('Correo de la persona; los servicios no lo traen'),
})

export const Marco = z.object({
  clave: z.string().describe('Identificador interno, por ejemplo cis_gcp'),
  nombre: z.string(),
  nombreCorto: z.string().describe('El nombre que muestran las pantallas'),
  version: z.string().optional(),
  ambito: z.string().optional(),
})

export const ReferenciaMarco = z.object({
  marco: z.string(),
  referencia: z.string(),
  titulo: z.string(),
  porValidar: z.boolean().describe('Pendiente de validación por Cumplimiento'),
})

export const Control = z.object({
  codigo: z.string().describe('Identificador del catálogo, por ejemplo CO-NET-01'),
  titulo: z.string(),
  descripcion: z.string(),
  severidad: Severidad,
  casoDePrueba: z.string().optional(),
  mapeo: z.array(ReferenciaMarco),
})


/** El control violado, tal como lo explica el catálogo. */
export const ControlViolado = z.object({
  codigo: z.string(),
  enunciado: z.string(),
  equivalentes: z.array(z.string()).describe('Referencias del mismo control en otros marcos'),
})

export const ExplicacionAgente = z.object({
  texto: z.string(),
  confianza: z.number().int().min(0).max(100),
  motor: z.string().describe('Herramientas que produjeron el veredicto'),
})

/** Cambio de Terraform propuesto, como líneas quitadas y añadidas. */
export const Remediacion = z.object({
  quitadas: z.array(z.string()),
  anadidas: z.array(z.string()),
})

/**
 * Lo que el panel de detalle necesita para explicar un hallazgo.
 *
 * Va dentro del mismo objeto y no en otra llamada: son datos pequeños que
 * siempre se piden juntos, y una segunda petición solo añadiría latencia y un
 * estado de carga más que manejar.
 */
export const DetalleHallazgo = z.object({
  controlViolado: ControlViolado,
  evidencia: z.string().describe('Extracto del plan que prueba el hallazgo'),
  explicacion: ExplicacionAgente,
  remediacion: Remediacion,
})

/** La excepción que cubre a un hallazgo, para enlazarla desde la pantalla. */
export const ReferenciaExcepcion = z.object({
  id: z.uuid(),
  codigo: z.string(),
  venceEl: z.string().describe('Fecha yyyy-mm-dd'),
})

export const Hallazgo = z.object({
  id: z.uuid(),
  control: z.string().nullable().describe('Código del control; nulo si ninguna política lo cubre'),
  titulo: z.string(),
  recurso: z.string(),
  severidad: Severidad,
  ambiente: Ambiente,
  origen: Origen,
  estado: EstadoHallazgo,
  mensaje: z.string(),
  detectadoEn: z.string().describe('Fecha ISO 8601'),
  detalle: DetalleHallazgo.optional(),
  excepcion: ReferenciaExcepcion.nullable().describe(
    'La excepción activa y vigente que lo cubre; con ella el estado se muestra como Excepción',
  ),
})

/**
 * Lo que se guarda de un hallazgo. La excepción que lo cubre no se guarda: se
 * calcula al leer, para que vencer o revocar la excepción se refleje sola.
 */
export const HallazgoGuardado = Hallazgo.omit({ excepcion: true })

/** Lo que el pipeline envía al detectar un incumplimiento. */
export const NuevoHallazgo = z.object({
  control: z.string().nullable().default(null),
  titulo: z.string().min(1),
  recurso: z.string().min(1),
  severidad: Severidad,
  ambiente: Ambiente,
  origen: Origen,
  mensaje: z.string().min(1),
})

/**
 * Cambio de estado de un hallazgo. Quién lo cambia sale del token, nunca del
 * cuerpo. El comentario no lleva mínimo aquí para que la regla responda 422
 * con `motivos`.
 */
export const CambioEstadoHallazgo = z.object({
  estado: EstadoHallazgo,
  comentario: z.string().describe('Por qué cambia; queda en la evidencia'),
})

export const FiltroHallazgos = z.object({
  severidad: Severidad.optional(),
  ambiente: Ambiente.optional(),
  estado: EstadoHallazgo.optional(),
  control: z.string().optional(),
  recurso: z
    .string()
    .optional()
    .describe('Dirección de Terraform, corta o con módulo; ver coincideRecurso'),
})

/**
 * Cobertura de un marco: qué proporción de sus controles no tiene hallazgos
 * abiertos. Se calcula, no se declara: un porcentaje escrito a mano no
 * resiste la pregunta «¿de dónde sale ese número?».
 */
export const CoberturaMarco = z.object({
  marco: z.string(),
  controles: z.number().int().describe('Controles del catálogo mapeados a este marco'),
  conformes: z.number().int().describe('Controles sin hallazgos abiertos'),
  porcentaje: z.number().min(0).max(100),
})

export const Resumen = z.object({
  hallazgosAbiertos: z.number().int(),
  porSeveridad: z.record(Severidad, z.number().int()),
  controles: z.number().int(),
  marcos: z.number().int(),
  coberturaPorMarco: z.array(CoberturaMarco),
})

export const Error = z.object({
  error: z.string(),
  detalle: z.string().optional(),
})

export type Rol = z.infer<typeof Rol>
export type Identidad = z.infer<typeof Identidad>
export type Accion = z.infer<typeof Accion>
export type Marco = z.infer<typeof Marco>
export type Control = z.infer<typeof Control>
export type Hallazgo = z.infer<typeof Hallazgo>
export type HallazgoGuardado = z.infer<typeof HallazgoGuardado>
export type DetalleHallazgo = z.infer<typeof DetalleHallazgo>
export type NuevoHallazgo = z.infer<typeof NuevoHallazgo>
export type FiltroHallazgos = z.infer<typeof FiltroHallazgos>
export type EstadoHallazgo = z.infer<typeof EstadoHallazgo>
export type Resumen = z.infer<typeof Resumen>
export type CoberturaMarco = z.infer<typeof CoberturaMarco>

export const EstadoExcepcion = z.enum([
  'Pendiente',
  'Activa',
  'Vencida',
  'Rechazada',
  'Revocada',
])

export const Excepcion = z.object({
  id: z.uuid(),
  codigo: z.string().describe('Identificador legible, por ejemplo EXC-1048'),
  control: z.string().describe('Código del catálogo, por ejemplo CO-NET-01'),
  controlNombre: z.string(),
  marco: z.string(),
  severidad: Severidad,
  recurso: z.string(),
  ambiente: Ambiente,
  justificacion: z.string(),
  solicitadaPor: z.string(),
  aprobadorSolicitado: z
    .string()
    .describe('A quién se le pidió la aprobación; puede no ser quien termine decidiendo'),
  aprobadaPor: z
    .string()
    .nullable()
    .describe('Quién decidió, aprobando o rechazando; nulo mientras está pendiente'),
  comentarioDecision: z
    .string()
    .nullable()
    .describe('Fundamento de la decisión; nulo mientras está pendiente'),
  decididaEn: z.string().nullable().describe('Fecha ISO 8601; nula mientras está pendiente'),
  revocadaPor: z.string().nullable().describe('Quién la revocó; nulo si no se ha revocado'),
  revocadaEn: z.string().nullable().describe('Fecha ISO 8601 de la revocación'),
  motivoRevocacion: z.string().nullable(),
  solicitadaEn: z.string().describe('Fecha ISO 8601'),
  venceEl: z.string().describe('Fecha yyyy-mm-dd'),
  estado: EstadoExcepcion,
  planRemediacion: z.string().nullable(),
  diasRestantes: z
    .number()
    .int()
    .nullable()
    .describe('Días hasta el vencimiento; nulo si ya no está pendiente ni activa'),
  porVencer: z.boolean().describe('Activa y a 7 días o menos de vencer'),
  hallazgosAfectados: z
    .number()
    .int()
    .describe(
      'Hallazgos abiertos o en remediación del mismo control, recurso y ambiente: los que ' +
        'cubre si está activa, o cubriría si se aprueba',
    ),
})

/**
 * Solicitud de excepción.
 *
 * No incluye quién la solicita: sale del token. Si el cliente pudiera
 * declararlo, cualquiera solicitaría a nombre de otro.
 *
 * Tampoco incluye estado ni severidad: el estado siempre nace «Pendiente» —nada se
 * exceptúa sin que una persona lo apruebe— y la severidad la decide el
 * control, no quien la pide.
 */
export const NuevaExcepcion = z.object({
  control: z.string().min(1),
  recurso: z.string().min(1),
  ambiente: Ambiente,
  justificacion: z.string(),
  venceEl: z.string(),
  aprobador: z.string().min(1).describe('A quién se le pide la aprobación'),
  planRemediacion: z.string().optional(),
})

export const FiltroExcepciones = z.object({
  estado: EstadoExcepcion.optional(),
  // Texto y no booleano: en una query string todo llega como texto.
  porVencer: z.enum(['true', 'false']).optional(),
  ambiente: Ambiente.optional(),
  control: z.string().optional(),
  recurso: z
    .string()
    .optional()
    .describe('Dirección de Terraform, corta o con módulo; ver coincideRecurso'),
})

export type Excepcion = z.infer<typeof Excepcion>
export type NuevaExcepcion = z.infer<typeof NuevaExcepcion>
export type FiltroExcepciones = z.infer<typeof FiltroExcepciones>
export type EstadoExcepcion = z.infer<typeof EstadoExcepcion>

export const TipoEvento = z.enum([
  'excepcion.aprobada',
  'excepcion.rechazada',
  'excepcion.revocada',
  'hallazgo.estado',
  'agente.decision',
])

/**
 * Un evento del registro de evidencia.
 *
 * Cada uno guarda el hash del anterior: alterar uno intermedio rompe su hash y
 * el de todos los que siguen, así que la alteración se detecta en vez de pasar
 * desapercibida.
 */
export const EventoEvidencia = z.object({
  id: z.uuid(),
  secuencia: z.number().int().positive().describe('1, 2, 3… sin huecos'),
  tipo: TipoEvento,
  objetoId: z.string().describe('Id de la excepción o del hallazgo'),
  actor: z.string(),
  detalle: z
    .record(z.string(), z.string())
    .describe('Por ejemplo { de: "Abierto", a: "En remediación", comentario: "…" }'),
  registradoEn: z.string().describe('Fecha ISO 8601'),
  hashAnterior: z.string().describe('sha256 del evento anterior; el primero usa 64 ceros'),
  hash: z.string().describe('sha256 de hashAnterior más el JSON canónico del evento sin hash'),
})

export type TipoEvento = z.infer<typeof TipoEvento>
export type EventoEvidencia = z.infer<typeof EventoEvidencia>

export const ResultadoCompuerta = z.enum(['conforme', 'bloqueado', 'error'])
export const EstadoDecisionAgente = z.enum([
  'analizado',
  'sin_violaciones',
  'sin_analisis',
  'error_agente',
])
export const AccionSugerida = z.enum(['proponer_pr', 'escalar_jira', 'ninguna'])

/** Una violación tal como la clasificó el agente. */
export const ClasificacionAgente = z.object({
  violacion: z.string().min(1).max(20).describe('Id de la violación en esa ejecución, por ejemplo V01'),
  control: z.string().min(1),
  recurso: z.string().nullable(),
  // Texto y no Severidad: si el control no está en el catálogo, el agente
  // manda «Desconocida», y eso merece un 422 con su motivo, no un 400 genérico.
  severidad: z.string().max(20).describe('La del catálogo; la API comprueba que no se haya cambiado'),
  prioridad: z.number().int().min(1).max(5).describe('1 = atender ya'),
  accionSugerida: AccionSugerida,
  confianza: z.number().int().min(0).max(100),
  explicacion: z.string().max(2000),
  remediacion: z.string().max(2000),
})

/**
 * Lo que el agente envía al terminar una ejecución. Es un subconjunto de su
 * `decision.json`: el artefacto completo queda en el pipeline, y
 * `hashEntradas` liga las dos cosas.
 *
 * Los límites de tamaño son defensivos: parte del texto lo escribe un modelo
 * que lee planes que cualquiera puede editar en su PR.
 */
export const NuevaDecisionAgente = z.object({
  ejecucionId: z.string().min(1).max(100).describe('Id de la ejecución; repetirlo no duplica'),
  fecha: z.iso.datetime({ offset: true }),
  origen: Origen,
  ambiente: Ambiente,
  commit: z.string().min(1).max(100),
  resultadoCompuerta: ResultadoCompuerta.describe('Copiado de la compuerta; el agente no lo decide'),
  estado: EstadoDecisionAgente,
  resumen: z.string().max(4000),
  clasificaciones: z.array(ClasificacionAgente).max(200).default([]),
  herramientasUsadas: z.array(z.string().max(100)).max(50).default([]),
  ajustes: z
    .array(z.string().max(1000))
    .max(500)
    .default([])
    .describe('Correcciones que el código del agente hizo a la opinión del modelo'),
  modelo: z.string().max(100).nullable().default(null),
  versionPrompt: z.string().min(1).max(50),
  hashEntradas: z.string().regex(/^sha256:[0-9a-f]{64}$/),
  error: z.string().max(2000).nullable().default(null),
})

export const DecisionAgente = NuevaDecisionAgente.extend({
  id: z.uuid(),
  registradaEn: z.string().describe('Fecha ISO 8601 en que la API la recibió'),
  registradaPor: z.string().describe('Identidad del token que la envió'),
  clasificaciones: z.array(
    ClasificacionAgente.extend({
      hallazgoId: z.uuid().nullable().describe('Hallazgo del mismo control y recurso, si existe'),
    }),
  ),
})

export const FiltroDecisiones = z.object({
  ejecucionId: z.string().optional(),
  estado: EstadoDecisionAgente.optional(),
})

export type ClasificacionAgente = z.infer<typeof ClasificacionAgente>
export type NuevaDecisionAgente = z.infer<typeof NuevaDecisionAgente>
export type DecisionAgente = z.infer<typeof DecisionAgente>
export type FiltroDecisiones = z.infer<typeof FiltroDecisiones>

/**
 * Una corrida del pipeline: un plan con su veredicto, un apply, un despliegue
 * o una revisión de drift. Es el historial que consulta un auditor («¿el PR
 * 47 pasó la compuerta?», «¿quién aprobó el apply del 28?») sin ir a GitHub.
 *
 * La manda el propio pipeline al terminar. No decide nada: la compuerta y la
 * aprobación del environment ya decidieron; esto lo deja consultable.
 */
export const TipoEjecucion = z.enum(['plan', 'apply', 'despliegue', 'drift'])
export const ResultadoEjecucion = z.enum([
  'conforme',
  'bloqueado',
  'error',
  'aplicado',
  'desplegado',
  'fallido',
  'rechazado',
  'cancelado',
  'sin_drift',
  'drift',
])

export const NuevaEjecucion = z.object({
  clave: z
    .string()
    .min(1)
    .max(200)
    .describe('Única por corrida, por ejemplo github:<run_id>:<intento>:plan; repetirla no duplica'),
  tipo: TipoEjecucion,
  ambiente: Ambiente,
  resultado: ResultadoEjecucion,
  commit: z.string().min(1).max(100),
  pullRequest: z.number().int().positive().nullable().default(null),
  lanzadaPor: z.string().min(1).max(100).describe('Quién inició la corrida en GitHub'),
  aprobadaPor: z
    .string()
    .max(100)
    .nullable()
    .default(null)
    .describe('Quién aprobó en el environment; solo en apply y despliegue'),
  comentarioAprobacion: z.string().max(2000).nullable().default(null),
  huellaPlan: z
    .string()
    .regex(/^[0-9a-f]{64}$/)
    .nullable()
    .default(null)
    .describe('SHA-256 del plan; la misma que comprueba el apply'),
  violaciones: z.number().int().min(0).default(0).describe('Violaciones de política en el veredicto'),
  recursos: z
    .array(z.string().max(300))
    .max(200)
    .default([])
    .describe('Recursos implicados: con violaciones, o con drift'),
  url: z.url().max(500).describe('La corrida en GitHub Actions'),
  fecha: z.iso.datetime({ offset: true }).describe('Cuándo terminó la corrida'),
})

export const Ejecucion = NuevaEjecucion.extend({
  id: z.uuid(),
  registradaEn: z.string().describe('Fecha ISO 8601 en que la API la recibió'),
  registradaPor: z.string().describe('Identidad del token que la envió'),
})

export const FiltroEjecuciones = z.object({
  tipo: TipoEjecucion.optional(),
  ambiente: Ambiente.optional(),
  resultado: ResultadoEjecucion.optional(),
  pullRequest: z.coerce.number().int().positive().optional(),
})

export type TipoEjecucion = z.infer<typeof TipoEjecucion>
export type ResultadoEjecucion = z.infer<typeof ResultadoEjecucion>
export type NuevaEjecucion = z.infer<typeof NuevaEjecucion>
export type Ejecucion = z.infer<typeof Ejecucion>
export type FiltroEjecuciones = z.infer<typeof FiltroEjecuciones>
