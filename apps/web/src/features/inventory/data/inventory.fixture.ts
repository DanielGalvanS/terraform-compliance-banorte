import type { Environment } from '@/shared/model'
import { tagsFromValues } from '../model'
import type { ComplianceState, Resource, TagValues } from '../model'

/**
 * Recursos de ejemplo para el prototipo sin API. Llevan los nombres del
 * ambiente dev para no contradecir al resto de la pantalla, pero no salen del
 * estado de Terraform: la pantalla los marca como «Datos de ejemplo».
 */
const AMBIENTE: Environment = 'Dev'

const ETIQUETAS: TagValues = {
  duenio: 'plataforma',
  ambiente: 'dev',
  clasificacion_datos: 'interno',
  centro_costos: 'cc-ejemplo',
  marco_aplicable: 'cis-gcp',
}

function resource(
  name: string,
  module: string,
  state: ComplianceState,
  /** `false` para los tipos que GCP no deja etiquetar (red, firewall). */
  etiquetable = true,
  /** Claves que al recurso le faltan; cada una se dibuja como incumplimiento. */
  etiquetasFaltantes: (keyof TagValues)[] = [],
): Resource {
  const valores = { ...ETIQUETAS }
  for (const clave of etiquetasFaltantes) delete valores[clave]

  return {
    name,
    module,
    // Los módulos son carpetas del repositorio, sin versión propia.
    moduleVersion: 'local',
    environment: AMBIENTE,
    state,
    tags: etiquetable ? tagsFromValues(valores) : [],
  }
}

export const resources: Resource[] = [
  resource('mdc-dev', 'network', 'Conforme', false),
  resource('mdc-dev-privada', 'network', 'Conforme', false),
  resource('mdc-dev-permitir-ssh-iap', 'firewall', 'Conforme', false),
  resource('vm-mdc-dev-01', 'compute', 'Conforme'),
  resource('vm-mdc-dev-02', 'compute', 'Sin etiqueta', true, ['centro_costos']),
  resource('sql-mdc-dev-01', 'sql', 'Conforme'),
  resource('api-mdc-dev', 'cloud_run', 'Conforme'),
  resource('web-mdc-dev', 'cloud_run', 'Conforme'),
]
