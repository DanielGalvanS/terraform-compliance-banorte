import { Card, Icon } from '@/shared/ui'
import type { Kpi } from '../model'

export function KpiGrid({ kpis }: { kpis: Kpi[] }) {
  return (
    <div className="kpi-grid">
      {kpis.map((kpi) => (
        <Card key={kpi.id} className={`kpi ${kpi.featured ? 'featured' : ''}`.trim()}>
          <div className="kpi-top">
            <span>{kpi.label}</span>
            <Icon name={kpi.icon} />
          </div>
          <strong>{kpi.value ?? '—'}</strong>
          {kpi.severityBreakdown && (
            <div className="severity-row" aria-label="Críticos, altos y medios">
              <i className="critical" title="Críticos">{kpi.severityBreakdown.critical}</i>
              <i className="high" title="Altos">{kpi.severityBreakdown.high}</i>
              <i className="medium" title="Medios">{kpi.severityBreakdown.medium}</i>
            </div>
          )}
          {kpi.footnote && <small className={kpi.value === null ? 'red-text' : undefined}>{kpi.footnote}</small>}
        </Card>
      ))}
    </div>
  )
}
