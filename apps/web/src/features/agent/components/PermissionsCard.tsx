import { Card, CardHeader, Icon } from '@/shared/ui'
import type { Permission } from '../model'

export function PermissionsCard({ permissions }: { permissions: Permission[] }) {
  return (
    <Card>
      <CardHeader title="Qué puede hacer" subtitle="Rol Agente: lee y opina, no decide" />
      <ul className="permission-list">
        {permissions.map((permission) => (
          <li key={permission.text} className={permission.granted ? undefined : 'denied'}>
            <Icon name={permission.granted ? 'check' : 'close'} />
            <span>
              <span className="sr-only">{permission.granted ? 'Permitido: ' : 'No permitido: '}</span>
              {permission.text}
            </span>
          </li>
        ))}
      </ul>
    </Card>
  )
}
