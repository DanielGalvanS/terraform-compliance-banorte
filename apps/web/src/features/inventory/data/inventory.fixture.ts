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
  type: string,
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
    address: `module.${module}.${type}.${name}`,
    name,
    type,
    module,
    location: 'us-central1',
    environment: AMBIENTE,
    state,
    tags: etiquetable ? tagsFromValues(valores) : [],
  }
}

export const resources: Resource[] = [
  resource('mdc-dev', 'google_compute_network', 'network', 'Conforme', false),
  resource('mdc-dev-privada', 'google_compute_subnetwork', 'network', 'Conforme', false),
  resource('mdc-dev-permitir-ssh-iap', 'google_compute_firewall', 'firewall', 'Conforme', false),
  resource('vm-mdc-dev-01', 'google_compute_instance', 'compute', 'Conforme'),
  resource('vm-mdc-dev-02', 'google_compute_instance', 'compute', 'Sin etiqueta', true, ['centro_costos']),
  resource('sql-mdc-dev-01', 'google_sql_database_instance', 'sql', 'Conforme'),
  resource('api-mdc-dev', 'google_cloud_run_v2_service', 'cloud_run', 'Conforme'),
  resource('web-mdc-dev', 'google_cloud_run_v2_service', 'cloud_run', 'Conforme'),
]
