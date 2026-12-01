import { resources } from '../data/inventory.fixture'
import { ALL_MODULES, MODULOS, TOPOLOGIA_DEV } from '../model'
import type { InventorySummary, NetworkTopology, Resource, TerraformModule } from '../model'

export type ResourceQuery = {
  /** Module name, or `ALL_MODULES` for no module filter. */
  module: string
  search: string
}

export const inventoryRepository = {
  /**
   * Los módulos aprobados, más cualquier otro origen que aparezca en las
   * filas: los recursos que el ambiente declara fuera de un módulo llegan
   * como «raíz», y esconderlos de la lista los dejaría sin forma de filtrarse.
   */
  getModules(rows: Resource[] = []): TerraformModule[] {
    const conocidos = new Set(MODULOS.map((modulo) => modulo.name))
    const otros = [...new Set(rows.map((row) => row.module))]
      .filter((nombre) => !conocidos.has(nombre))
      .sort()
      .map(
        (nombre): TerraformModule => ({
          name: nombre,
          description:
            nombre === 'raíz'
              ? 'Declarados en el ambiente, fuera de un módulo'
              : 'No corresponde a una carpeta de infra/modules',
          icon: 'inventory',
          ajeno: true,
        }),
      )
    return [...MODULOS, ...otros]
  },
  getTopology: (): NetworkTopology => TOPOLOGIA_DEV,
  /** Recursos de ejemplo para el prototipo sin API. */
  getResources: (): Resource[] => resources,

  /**
   * Las tarjetas de arriba, contadas sobre las mismas filas que muestra la
   * tabla: así no pueden decir una cosa y la tabla otra.
   */
  getSummaries(rows: Resource[]): InventorySummary[] {
    const etiquetables = rows.filter((row) => row.tags.length > 0)
    const completos = etiquetables.filter((row) => row.tags.every((tag) => !tag.missing))
    const incompletos = etiquetables.length - completos.length
    const noConformes = rows.filter((row) => row.state === 'No conforme').length
    return [
      {
        label: 'Recursos gestionados',
        value: String(rows.length),
        footnote: 'Declarados en Terraform',
      },
      {
        label: 'Módulos activos',
        // Solo carpetas de infra/modules: «raíz» no es un módulo aprobado.
        value: String(
          new Set(
            rows.map((row) => row.module).filter((nombre) => MODULOS.some((m) => m.name === nombre)),
          ).size,
        ),
        footnote: 'Módulos aprobados en uso',
      },
      {
        label: 'Cobertura de etiquetas',
        value:
          etiquetables.length === 0
            ? '—'
            : `${Math.round((completos.length / etiquetables.length) * 100)}%`,
        footnote: `${incompletos} ${incompletos === 1 ? 'recurso incompleto' : 'recursos incompletos'}`,
        alert: incompletos > 0,
      },
      {
        label: 'No conformes',
        value: String(noConformes),
        footnote: 'Con hallazgos abiertos',
        alert: noConformes > 0,
      },
    ]
  },

  /** Cuántas filas tiene cada módulo; `ALL_MODULES` son todas. */
  countByModule(rows: Resource[]): Map<string, number> {
    const cuenta = new Map<string, number>([[ALL_MODULES, rows.length]])
    for (const row of rows) cuenta.set(row.module, (cuenta.get(row.module) ?? 0) + 1)
    return cuenta
  },

  /** Filtering lives next to the data so pages stay declarative. */
  queryResources({ module, search }: ResourceQuery, rows: Resource[]): Resource[] {
    const needle = search.trim().toLowerCase()
    // Primero lo que vive en un módulo aprobado, por módulo y nombre; al final
    // lo que el ambiente declara suelto (las APIs habilitadas son la mayoría).
    const orden = (item: Resource) => (MODULOS.some((m) => m.name === item.module) ? 0 : 1)
    const ordenadas = [...rows].sort(
      (a, b) =>
        orden(a) - orden(b) || a.module.localeCompare(b.module) || a.name.localeCompare(b.name),
    )
    return ordenadas.filter(
      (item) =>
        (module === ALL_MODULES || item.module === module) &&
        (item.name.toLowerCase().includes(needle) || item.type.toLowerCase().includes(needle)),
    )
  },
}

export { ALL_MODULES }
