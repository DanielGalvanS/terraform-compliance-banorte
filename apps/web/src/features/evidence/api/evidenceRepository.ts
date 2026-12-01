import {
  evidenceLog,
  exportFormats,
  reportOptions,
} from '../data/evidence.fixture'
import type { EvidenceEntry, ExportFormat, ReportOptions } from '../model'

export const evidenceRepository = {
  getEvidenceLog: (): EvidenceEntry[] => evidenceLog,
  getReportOptions: (): ReportOptions => reportOptions,
  getExportFormats: (): ExportFormat[] => exportFormats,
}
