import { Card, CardHeader, Icon } from '@/shared/ui'
import { ALL_MODULES, type TerraformModule } from '../model'

type ModuleFilterCardProps = {
  modules: TerraformModule[]
  /** Filas de la tabla por módulo; el número sale de ahí, no de una lista aparte. */
  counts: Map<string, number>
  selected: string
  onSelect: (module: string) => void
}

export function ModuleFilterCard({ modules, counts, selected, onSelect }: ModuleFilterCardProps) {
  return (
    <Card className="modules">
      <CardHeader
        title="Módulos Terraform"
        subtitle={`${modules.filter((m) => !m.ajeno).length} aprobados en infra/modules · selecciona para filtrar`}
      />
      <div className="module-list">
        <button
          type="button"
          onClick={() => onSelect(ALL_MODULES)}
          className={selected === ALL_MODULES ? 'active' : ''}
          aria-pressed={selected === ALL_MODULES}
        >
          <span className="module-icon">
            <Icon name="inventory" size={16} />
          </span>
          <span className="module-name">Todos</span>
          <strong>{counts.get(ALL_MODULES) ?? 0}</strong>
        </button>
        {modules.map((module) => (
          <button
            key={module.name}
            type="button"
            onClick={() => onSelect(module.name)}
            className={selected === module.name ? 'active' : ''}
            aria-pressed={selected === module.name}
          >
            <span className="module-icon">
              <Icon name={module.icon} size={16} />
            </span>
            <span className="module-name">
              <code>{module.name}</code>
              <small>{module.description}</small>
            </span>
            <strong title="Recursos de este módulo en la tabla">{counts.get(module.name) ?? 0}</strong>
          </button>
        ))}
      </div>
    </Card>
  )
}
