import type { IconName } from '@/shared/ui'

export type Kpi = {
  id: string
  label: string
  icon: IconName
  /** `null` cuando la API no pudo responder esa cifra: se dice, no se inventa. */
  value: string | null
  /** Highlights the primary metric of the page. */
  featured?: boolean
  footnote?: string
  /** Replaces the footnote with a critical / high / medium count row. */
  severityBreakdown?: { critical: number; high: number; medium: number }
}

export type FrameworkScore = {
  framework: string
  /** Percentage of controls currently covered. */
  score: number
}

export type FindingsTrend = {
  /** Hallazgos detectados cada día, del más antiguo al de hoy. */
  points: number[]
  /** Labels keyed by index, so only milestone days are annotated. */
  labels: Record<number, string>
  /** Suma de la ventana. */
  total: number
}
