import type {
  FindingsTrend,
  FrameworkScore,
  Kpi,
  PostureSummary,
} from '../model'

export const posture: PostureSummary = {
  headline: 'Todos los sistemas operativos',
  lastAssessment: 'Última evaluación global: hoy, 10:42',
  badge: 'Prod conforme',
}

export const kpis: Kpi[] = [
  {
    id: 'pre-apply',
    label: 'Validación pre-apply',
    icon: 'shield',
    value: '100%',
    featured: true,
    footnote: [
      { text: '+2,1%', emphasis: true },
      { text: ' vs. periodo anterior' },
    ],
  },
  {
    id: 'open-findings',
    label: 'Hallazgos abiertos',
    icon: 'findings',
    value: '12',
    severityBreakdown: { critical: 2, high: 4, medium: 6 },
  },
  {
    id: 'drift-detection',
    label: 'Detección media de drift',
    icon: 'clock',
    value: '42',
    unit: 'min',
    footnote: [{ text: '−8 min', emphasis: true }, { text: ' este mes' }],
  },
  {
    id: 'critical-remediation',
    label: 'Remediación de críticos',
    icon: 'performance',
    value: '6',
    unit: 'h',
    footnote: [{ text: 'Objetivo: ' }, { text: '< 8 h', emphasis: true }],
  },
  {
    id: 'unmanaged',
    label: 'Fuera de Terraform',
    icon: 'inventory',
    value: '0',
    footnote: [{ text: '184 recursos gestionados' }],
  },
]

export const frameworkScores: FrameworkScore[] = [
  { framework: 'CIS GCP', score: 88 },
  { framework: 'LFPDPPP', score: 98 },
  { framework: 'NIST 800-53', score: 93 },
  { framework: 'SOC 2', score: 95 },
]

export const findingsTrend: FindingsTrend = {
  points: [18, 16, 19, 15, 14, 16, 13, 12, 14, 11, 10, 12, 9, 8],
  labels: { 0: '1 Jun', 7: '15 Jun', 13: 'Hoy' },
  openToday: 12,
  changeLabel: '−33%',
}
