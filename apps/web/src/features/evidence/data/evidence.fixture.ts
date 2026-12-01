import { ENVIRONMENTS, FRAMEWORKS_IN_SCOPE } from '@/shared/model'
import type { EvidenceEntry, ExportFormat, ReportOptions } from '../model'

/** Solo para el prototipo sin API; la pantalla lo marca como «Datos de ejemplo». */
export const evidenceLog: EvidenceEntry[] = [
  {
    id: 'EV-2025-0628-890',
    kind: 'otro',
    description: 'Evaluación pre-apply PR #142',
    dateLabel: '28 Jun, 10:34',
    hash: 'sha256:8ac41…f29e',
    source: 'OPA / Checkov',
  },
  {
    id: 'EV-2025-0628-889',
    kind: 'otro',
    description: 'Snapshot de inventario GCP',
    dateLabel: '28 Jun, 10:30',
    hash: 'sha256:2bd87…91ca',
    source: 'Asset Inventory',
  },
  {
    id: 'EV-2025-0628-888',
    kind: 'otro',
    description: 'Verificación post-apply PR #139',
    dateLabel: '28 Jun, 09:48',
    hash: 'sha256:f903e…a172',
    source: 'Terraform',
  },
  {
    id: 'EV-2025-0627-887',
    kind: 'excepcion',
    description: 'Aprobación humana APR-876',
    dateLabel: '27 Jun, 17:12',
    hash: 'sha256:71ca4…0bd2',
    source: 'Compliance Ops',
  },
]

export const reportOptions: ReportOptions = {
  frameworks: [...FRAMEWORKS_IN_SCOPE],
  environments: ENVIRONMENTS,
}

export const exportFormats: ExportFormat[] = [
  { id: 'csv', title: 'CSV', description: 'Una fila por hallazgo; abre en Excel con acentos' },
  {
    id: 'json',
    title: 'JSON',
    description: 'Totales, cobertura, excepciones y evidencia con su integridad',
  },
]
