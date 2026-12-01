import { useState } from 'react'
import {
  Button,
  Card,
  CardHeader,
  DataTable,
  FuenteDeDatos,
  PageTitle,
  SearchInput,
  StatCard,
} from '@/shared/ui'
import { ALL_MODULES, inventoryRepository } from '../api/inventoryRepository'
import { useInventario } from '../hooks/useInventario'
import type { InventoryPhoto } from '../model'
import { ModuleFilterCard } from './ModuleFilterCard'
import { NetworkTopologyCard } from './NetworkTopologyCard'
import { resourceColumns } from './resourceColumns'

const ORIGENES: Record<string, string> = {
  drift: 'la revisión de drift',
  apply: 'el último apply',
  manual: 'una carga manual',
}

const FECHA = new Intl.DateTimeFormat('es-MX', {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
})

/** «estado de Terraform leído por la revisión de drift el 30 nov, commit abc1234». */
function origenDe(fotos: InventoryPhoto[]): string {
  const foto = fotos[0]
  if (foto === undefined) return 'estado de Terraform'
  const cuando = new Date(foto.takenAt)
  const fecha = Number.isNaN(cuando.getTime()) ? foto.takenAt : FECHA.format(cuando)
  return `estado de Terraform leído por ${ORIGENES[foto.origin] ?? foto.origin} el ${fecha}, commit ${foto.commit.slice(0, 8)}`
}

export function InventoryPage() {
  const carga = useInventario()
  const [module, setModule] = useState(ALL_MODULES)
  const [search, setSearch] = useState('')

  const titulo = (
    <PageTitle
      eyebrow="GCP · INVENTARIO"
      title="Inventario del mini data center"
      description="Recursos que declara el estado de Terraform y su postura de cumplimiento."
      action={carga.estado === 'listo' ? <FuenteDeDatos fuente={carga.fuente} /> : undefined}
    />
  )

  if (carga.estado === 'cargando') {
    return (
      <>
        {titulo}
        <Card>
          <p>Consultando el inventario…</p>
        </Card>
      </>
    )
  }

  if (carga.estado === 'error') {
    return (
      <>
        {titulo}
        <Card>
          <h2>No se pudo cargar el inventario</h2>
          <p>{carga.mensaje}</p>
          <Button variant="secondary" onClick={() => window.location.reload()}>
            Reintentar
          </Button>
        </Card>
      </>
    )
  }

  if (carga.estado === 'sin_foto') {
    return (
      <>
        {titulo}
        <div className="inventory-grid">
          <NetworkTopologyCard topology={inventoryRepository.getTopology()} />
          <Card className="inventory-vacio">
            <h2>Todavía no hay inventario</h2>
            <p>
              El inventario es la foto del estado de Terraform que manda el pipeline. Se llena al
              correr el workflow <strong>Drift</strong> (a mano o en su horario) o al terminar{' '}
              <strong>Aplicar cambios</strong>. Aquí no se muestran recursos de ejemplo.
            </p>
          </Card>
        </div>
      </>
    )
  }

  const visible = inventoryRepository.queryResources({ module, search }, carga.recursos)
  const modulos = inventoryRepository.getModules(carga.recursos)

  return (
    <>
      {titulo}
      <div className="inventory-summary">
        {inventoryRepository.getSummaries(carga.recursos).map((summary) => (
          <StatCard
            key={summary.label}
            label={summary.label}
            value={summary.value}
            footnote={summary.footnote}
            footnoteClassName={summary.alert ? 'red-text' : undefined}
          />
        ))}
      </div>
      <div className="inventory-grid">
        <NetworkTopologyCard topology={inventoryRepository.getTopology()} />
        <ModuleFilterCard
          modules={modulos}
          counts={inventoryRepository.countByModule(carga.recursos)}
          selected={module}
          onSelect={setModule}
        />
      </div>
      <DataTable
        columns={resourceColumns}
        rows={visible}
        rowKey={(row) => `${row.environment}:${row.address}`}
        emptyMessage="Ningún recurso coincide con la búsqueda"
        header={
          <CardHeader
            title="Recursos"
            subtitle={
              carga.fuente === 'ejemplo'
                ? `${visible.length} de ${carga.recursos.length} recursos de ejemplo: no salen del estado de Terraform`
                : `${visible.length} de ${carga.recursos.length} recursos · ${origenDe(carga.fotos)}`
            }
            aside={
              <div className="card-aside">
                {carga.fotos[0] !== undefined && (
                  <a
                    className="button secondary"
                    href={carga.fotos[0].url}
                    target="_blank"
                    rel="noreferrer"
                  >
                    Ver la corrida
                  </a>
                )}
                <SearchInput
                label="Buscar recursos"
                placeholder="Buscar recurso…"
                value={search}
                onChange={setSearch}
                />
              </div>
            }
          />
        }
      />
    </>
  )
}
