import { Badge, TagList, type Column } from '@/shared/ui'
import { environmentTone } from '@/shared/model'
import { complianceTone, type Resource } from '../model'

/** Column definitions for the managed-resource table. */
export const resourceColumns: Column<Resource>[] = [
  {
    id: 'name',
    header: 'Recurso',
    render: (row) => (
      <span className="resource-name" title={row.address}>
        <code>{row.name}</code>
        <small>{row.type}</small>
      </span>
    ),
  },
  { id: 'module', header: 'Módulo', render: (row) => <code>{row.module}</code> },
  { id: 'location', header: 'Ubicación', render: (row) => row.location ?? '—' },
  {
    id: 'environment',
    header: 'Ambiente',
    render: (row) => <Badge tone={environmentTone(row.environment)}>{row.environment}</Badge>,
  },
  {
    id: 'state',
    header: 'Estado',
    render: (row) => <Badge tone={complianceTone(row.state)}>{row.state}</Badge>,
  },
  {
    id: 'tags',
    header: 'Etiquetas obligatorias',
    render: (row) => <TagList tags={row.tags} />,
  },
]
