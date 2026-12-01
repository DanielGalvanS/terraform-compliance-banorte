import { useState } from 'react'
import { useExcepcionesApi } from '@/features/exceptions'
import { ErrorApi } from '@/shared/api'
import { useDisclosure, useToast } from '@/shared/hooks'
import { Button, Card, PageTitle, Toast } from '@/shared/ui'
import { evidenceRepository } from '../api/evidenceRepository'
import { descargarArchivo, generarReporte, type FiltroReporte } from '../api/reporte'
import { useEvidenciaApi } from '../hooks/useEvidenciaApi'
import { ActiveExceptionsCard } from './ActiveExceptionsCard'
import { AuditExportModal } from './AuditExportModal'
import { EvidenceLogCard } from './EvidenceLogCard'
import { LogSummaryCard } from './LogSummaryCard'
import { ReportBuilder } from './ReportBuilder'

export function EvidencePage() {
  const exportDialog = useDisclosure()
  const toast = useToast()
  const evidencia = useEvidenciaApi()
  const [generando, setGenerando] = useState(false)

  /** Pide el reporte y lo descarga; el aviso dice de dónde salieron los datos. */
  const exportar = async (filtro: FiltroReporte) => {
    setGenerando(true)
    try {
      const archivo = await generarReporte(filtro)
      descargarArchivo(archivo)
      toast.show(
        archivo.deEjemplo
          ? `${archivo.nombre} descargado con datos de ejemplo (sin API)`
          : `${archivo.nombre} descargado`,
      )
      return true
    } catch (causa) {
      toast.show(
        causa instanceof ErrorApi
          ? `No se pudo generar el reporte: ${causa.message}`
          : 'No se pudo generar el reporte',
      )
      return false
    } finally {
      setGenerando(false)
    }
  }
  // El mismo registro que la pantalla de excepciones: la API cuando la hay.
  // Aquí no se da de alta nada, así que el solicitante no importa.
  const { estado: excepciones } = useExcepcionesApi('')

  return (
    <>
      <PageTitle
        eyebrow="AUDITORÍA · TRAZABILIDAD"
        title="Evidencia y reportes"
        description="Registro verificable de controles, decisiones y cambios de infraestructura."
        action={
          <Button icon="download" onClick={exportDialog.open}>
            Exportar para auditoría
          </Button>
        }
      />
      {evidencia.estado === 'error' && (
        // Se avisa, pero no se inventa un registro: una pantalla de evidencia
        // vacía es preferible a una que muestre algo que nadie respalda.
        <Card>
          <strong>No se pudo consultar el registro de evidencia: {evidencia.mensaje}</strong>
          <p>Vuelve a cargar la página cuando la API esté disponible.</p>
        </Card>
      )}
      <ReportBuilder
        options={evidenceRepository.getReportOptions()}
        onGenerate={(filtro) => void exportar(filtro)}
        busy={generando}
      />
      <div className="evidence-grid">
        {evidencia.estado === 'listo' && (
          <EvidenceLogCard
            entries={evidencia.entradas}
            integra={evidencia.integra}
            fuente={evidencia.fuente}
          />
        )}
        {evidencia.estado === 'listo' && (
          <LogSummaryCard
            entries={evidencia.entradas}
            integra={evidencia.integra}
            fuente={evidencia.fuente}
          />
        )}
      </div>
      {excepciones.estado === 'listo' && (
        <ActiveExceptionsCard
          exceptions={excepciones.items.filter((exception) => exception.state === 'Activa')}
          fuente={excepciones.fuente}
        />
      )}
      {excepciones.estado === 'error' && (
        <Card>
          <strong>No se pudieron consultar las excepciones: {excepciones.mensaje}</strong>
        </Card>
      )}
      {exportDialog.isOpen && (
        <AuditExportModal
          formats={evidenceRepository.getExportFormats()}
          onClose={exportDialog.close}
          busy={generando}
          onExport={(formato) => {
            // Sin filtros: el paquete completo. Se cierra solo si salió bien.
            void exportar({ marco: '', ambiente: '', desde: '', hasta: '', formato }).then(
              (ok) => ok && exportDialog.close(),
            )
          }}
        />
      )}
      <Toast message={toast.message} />
    </>
  )
}
