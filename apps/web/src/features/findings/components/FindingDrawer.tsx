import type { ReactNode } from 'react'
import { Badge, DetailGrid, DetailSection, Drawer, Icon, TagList } from '@/shared/ui'
import { severityTone } from '@/shared/model'
import type { EstadoAnalisis } from '../hooks/useAnalisisAgente'
import type { Finding } from '../model'
import { AgentAnalysis } from './AgentAnalysis'

type FindingDrawerProps = {
  finding: Finding
  /** Las decisiones del agente, para mostrar la que explica este hallazgo. */
  analisis: EstadoAnalisis
  /**
   * Acciones reales sobre el hallazgo (cambiar estado, pedir excepción). Sin
   * API no hay ninguna: el prototipo no finge que un botón hizo algo.
   */
  actions?: ReactNode
  onClose: () => void
}

export function FindingDrawer({ finding, analisis, actions, onClose }: FindingDrawerProps) {
  const diff = finding.remediation
  const hayDiff = diff !== undefined && diff.removed.length + diff.added.length > 0

  return (
    <Drawer
      onClose={onClose}
      header={
        <>
          <Badge tone={severityTone(finding.severity)}>{finding.severity}</Badge>
          <h2>{finding.title}</h2>
          <code title={finding.id}>Hallazgo {finding.id.slice(0, 8)}</code>
        </>
      }
      footer={actions}
    >
      <div className="drawer-body">
        <DetailGrid
          items={[
            { label: 'RECURSO AFECTADO', value: <code>{finding.resource}</code> },
            { label: 'AMBIENTE', value: <strong>{finding.environment}</strong> },
            { label: 'ORIGEN', value: <strong>{finding.origin}</strong> },
            { label: 'DETECTADO', value: <strong>{finding.detectedAtLabel}</strong> },
            {
              label: 'ESTADO',
              value: <strong>{finding.state}</strong>,
              ...(finding.exception
                ? { hint: `${finding.exception.code}, vence ${finding.exception.expiresOn}` }
                : {}),
            },
          ]}
        />
        <DetailSection title={finding.catalogControl ? 'Control violado' : 'Qué se detectó'}>
          <div className="control-box">
            <Icon name="shield" />
            <div>
              <strong>
                {finding.catalogControl && finding.catalogControl !== finding.violatedControl.code
                  ? `${finding.catalogControl} · ${finding.violatedControl.code}`
                  : finding.violatedControl.code}
              </strong>
              <p>{finding.violatedControl.statement}</p>
              <TagList
                tags={[
                  ...(finding.catalogControl
                    ? []
                    : [{ text: 'sin política codificada', missing: true }]),
                  ...finding.violatedControl.equivalents.map((text) => ({ text })),
                ]}
              />
            </div>
          </div>
        </DetailSection>
        <DetailSection title="Evidencia">
          <pre>{finding.evidence}</pre>
        </DetailSection>
        <AgentAnalysis finding={finding} analisis={analisis} />
        {hayDiff && (
          <DetailSection title="Remediación propuesta">
            <div className="diff">
              {diff.removed.map((line) => (
                <code className="remove" key={line}>
                  {line}
                </code>
              ))}
              {diff.added.map((line) => (
                <code className="add" key={line}>
                  {line}
                </code>
              ))}
            </div>
          </DetailSection>
        )}
      </div>
    </Drawer>
  )
}
