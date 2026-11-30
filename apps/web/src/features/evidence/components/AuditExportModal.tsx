import { useState } from 'react'
import { Button, Icon, Modal } from '@/shared/ui'
import type { ExportFormat } from '../model'

type AuditExportModalProps = {
  formats: ExportFormat[]
  onClose: () => void
  onExport: (formatId: ExportFormat['id']) => void
  /** Mientras se genera, el botón no acepta otro clic. */
  busy?: boolean
}

export function AuditExportModal({ formats, onClose, onExport, busy = false }: AuditExportModalProps) {
  const [selected, setSelected] = useState<ExportFormat['id']>(formats[0]?.id ?? 'csv')

  return (
    <Modal className="export-modal" onClose={onClose} showCloseButton>
      <div className="modal-brand">
        <Icon name="shield" size={26} />
      </div>
      <h2>Exportar paquete de auditoría</h2>
      <p>
        Todos los marcos, ambientes y fechas, con la integridad de la cadena de evidencia. Para
        acotar por marco, ambiente o periodo, usa «Generar reporte de cumplimiento».
      </p>
      <div className="export-options">
        {formats.map((format) => (
          <label key={format.id}>
            <input
              type="radio"
              name="format"
              checked={selected === format.id}
              onChange={() => setSelected(format.id)}
            />
            <span>
              <strong>{format.title}</strong>
              <small>{format.description}</small>
            </span>
          </label>
        ))}
      </div>
      <div className="modal-actions">
        <Button variant="secondary" onClick={onClose}>
          Cancelar
        </Button>
        <Button icon="download" onClick={() => onExport(selected)} disabled={busy}>
          {busy ? 'Generando…' : 'Generar exportación'}
        </Button>
      </div>
    </Modal>
  )
}
