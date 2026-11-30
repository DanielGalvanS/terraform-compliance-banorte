export type MetricaMedida = {
  name: string
  /** La media de las corridas, con su unidad; «—» si no se midió. */
  value: string
  /** Cada corrida tal como la dio `resumir.py`. Vacío si no se midió. */
  runs: string[]
  targetLabel: string
  /** null: todavía sin medir. */
  cumple: boolean | null
  /** Qué tan cerca queda la media del objetivo, 0–100. */
  achievedPercent: number
}

export type Condicion = {
  label: string
  value: string
}

/** Una ejecución real de las pruebas, copiada de docs/rendimiento.md. */
export type ResultadosMedidos = {
  fecha: string
  contexto: string
  metricas: MetricaMedida[]
  condiciones: Condicion[]
}
