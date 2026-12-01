import type { ClasificacionAgenteApi, DecisionAgenteApi } from '@/shared/api'

/** Una decisión del agente tal como la guarda la API. */
export type Decision = DecisionAgenteApi

export type Clasificacion = ClasificacionAgenteApi

export type Permission = {
  text: string
  granted: boolean
}

/**
 * Lo que el agente puede y no puede hacer. No es configuración: describe lo
 * que conceden el rol Agente de la API (`apps/api/src/model/permisos.ts`) y la
 * cuenta app-agente (`infra/environments/dev/main.tf`).
 */
export const PERMISOS: Permission[] = [
  { text: 'Leer el veredicto, el catálogo y el plan sin datos sensibles', granted: true },
  { text: 'Consultar hallazgos y excepciones en la API', granted: true },
  { text: 'Registrar su decisión, que queda en la evidencia', granted: true },
  { text: 'Cambiar el veredicto de la compuerta', granted: false },
  { text: 'Aprobar o rechazar excepciones', granted: false },
  { text: 'Fusionar un pull request o aplicar cambios', granted: false },
]

/**
 * Reglas que el código impone sobre la respuesta del modelo
 * (`apps/agent/agente/ejecutar.py`). La API las vuelve a comprobar al
 * registrar la decisión.
 */
export const LIMITES: string[] = [
  'El resultado se copia del veredicto; el modelo no lo produce.',
  'La severidad y los marcos salen del catálogo de controles.',
  'La prioridad nunca es menos urgente que la severidad.',
  '«Ninguna acción» solo se acepta con una excepción activa.',
  'Si falta o sobra una clasificación, o el modelo falla, el cambio queda bloqueado.',
]
