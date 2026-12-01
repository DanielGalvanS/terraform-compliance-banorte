import { useState } from 'react'
import { can, useAuth } from '@/features/auth'
import { NewExceptionForm, erroresDeApi, useExcepcionesApi } from '@/features/exceptions'
import { ErrorValidacion, hayApi } from '@/shared/api'
import { useFilters, useToast } from '@/shared/hooks'
import { Button, Card, DataTable, Drawer, FuenteDeDatos, PageTitle, Toast } from '@/shared/ui'
import { defaultFindingFilters, findingsRepository } from '../api/findingsRepository'
import { useAnalisisAgente } from '../hooks/useAnalisisAgente'
import { useFindings } from '../hooks/useFindings'
import type { Finding } from '../model'
import { FindingActions } from './FindingActions'
import { FindingDrawer } from './FindingDrawer'
import { FindingFilters } from './FindingFilters'
import { findingColumns } from './findingColumns'
import { SeverityStats } from './SeverityStats'

export function FindingsPage() {
  const { carga, actualizar, actualizando } = useFindings()
  const { values, set, reset } = useFilters(defaultFindingFilters)
  const [selected, setSelected] = useState<Finding | null>(null)
  // El hallazgo para el que se está pidiendo una excepción, si hay alguno.
  const [excepcionPara, setExcepcionPara] = useState<Finding | null>(null)
  const toast = useToast()
  const { user } = useAuth()
  const analisis = useAnalisisAgente()
  const { crear } = useExcepcionesApi(user?.name ?? 'Equipo de cumplimiento')
  // La API vuelve a comprobarlo; esto solo evita ofrecer lo que va a rechazar.
  const puedeCambiar = can(user, 'cambiarEstadoHallazgo')
  const puedeSolicitar = can(user, 'solicitarExcepcion')

  const titulo = (
    <PageTitle
      eyebrow="RIESGO · CUMPLIMIENTO"
      title="Hallazgos y drift"
      description="Incumplimientos detectados en planes, eventos y estado real de GCP."
      // Sin «Exportar CSV»: no exportaba nada. El CSV real es el reporte de
      // cumplimiento de Evidencia y reportes, que incluye los hallazgos.
      action={
        carga.estado === 'listo' ? (
          <>
            <FuenteDeDatos fuente={carga.fuente} />
            {/* Vuelve a pedir los datos sin recargar la página, que cerraría
                la sesión. También se actualizan solos cada 30 s. */}
            {carga.fuente === 'api' && (
              <Button variant="secondary" icon="refresh" onClick={actualizar} disabled={actualizando}>
                {actualizando ? 'Actualizando…' : 'Actualizar'}
              </Button>
            )}
          </>
        ) : undefined
      }
    />
  )

  if (carga.estado === 'cargando') {
    return (
      <>
        {titulo}
        <Card>
          <p>Consultando la API de cumplimiento…</p>
        </Card>
      </>
    )
  }

  if (carga.estado === 'error') {
    // No se cae a los datos de ejemplo: eso aparentaría que la API responde.
    return (
      <>
        {titulo}
        <Card>
          <h2>No se pudieron cargar los hallazgos</h2>
          <p>{carga.mensaje}</p>
          <Button variant="secondary" onClick={() => window.location.reload()}>
            Reintentar
          </Button>
        </Card>
      </>
    )
  }

  const visible = findingsRepository.query(values, carga.hallazgos)

  return (
    <>
      {titulo}
      <FindingFilters
        values={values}
        options={findingsRepository.getFilterOptions(carga.hallazgos)}
        onChange={set}
        onClear={reset}
      />
      <SeverityStats summary={findingsRepository.getSummary(carga.hallazgos)} />
      <DataTable
        className="findings-table"
        columns={findingColumns}
        rows={visible}
        rowKey={(row) => row.id}
        onRowClick={setSelected}
        emptyMessage="Ningún hallazgo coincide con los filtros"
      />
      {selected && (
        <FindingDrawer
          finding={selected}
          analisis={analisis}
          onClose={() => setSelected(null)}
          // Sin API no hay acciones: antes había tres botones que solo
          // mostraban un aviso («Ticket COMP-472 creado») sin hacer nada.
          actions={
            hayApi ? (
              <FindingActions
                // Al cambiar de hallazgo, el formulario de cambio empieza limpio.
                key={selected.id}
                finding={selected}
                puedeCambiar={puedeCambiar}
                // Una excepción se pide sobre un control del catálogo; un
                // cambio hecho a mano no viola ninguno.
                puedeSolicitar={
                  puedeSolicitar &&
                  selected.catalogControl !== undefined &&
                  selected.state !== 'Cerrado' &&
                  !selected.exception
                }
                onCambiado={(mensaje) => {
                  setSelected(null)
                  toast.show(mensaje)
                  actualizar()
                }}
                onSolicitarExcepcion={() => {
                  setExcepcionPara(selected)
                  setSelected(null)
                }}
              />
            ) : undefined
          }
        />
      )}
      {excepcionPara && (
        <Drawer
          className="exception-drawer"
          onClose={() => setExcepcionPara(null)}
          header={
            <>
              <span className="eyebrow">NUEVA SOLICITUD</span>
              <h2>Excepción para este hallazgo</h2>
            </>
          }
        >
          <NewExceptionForm
            defaultEnvironment={excepcionPara.environment}
            initial={{
              control: excepcionPara.catalogControl ?? '',
              resource: excepcionPara.resource,
            }}
            onCancel={() => setExcepcionPara(null)}
            onSubmit={async (input) => {
              try {
                await crear({
                  control: input.control,
                  recurso: input.resource,
                  ambiente: input.environment,
                  justificacion: input.justification,
                  venceEl: input.expiresOn,
                  aprobador: input.approver,
                  ...(input.remediationPlan.trim()
                    ? { planRemediacion: input.remediationPlan.trim() }
                    : {}),
                })
                setExcepcionPara(null)
                toast.show('Excepción enviada para aprobación')
                actualizar()
              } catch (causa) {
                if (causa instanceof ErrorValidacion) return erroresDeApi(causa)
                toast.show(causa instanceof Error ? causa.message : 'No se pudo enviar la excepción')
                return
              }
            }}
          />
        </Drawer>
      )}
      <Toast message={toast.message} />
    </>
  )
}
