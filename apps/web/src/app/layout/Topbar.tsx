import { useNavigation } from '@/shared/navigation'
import { Icon } from '@/shared/ui'
import { findRoute } from '../routes'
import { UserMenu } from './UserMenu'

const ORGANIZATION = 'Banco Nacional'

export function Topbar() {
  const { current } = useNavigation()
  const route = findRoute(current)

  return (
    <header className="topbar">
      <div className="breadcrumb">
        <span>{ORGANIZATION}</span>
        <Icon name="chevron" size={13} />
        <strong>{route?.label}</strong>
      </div>
      {/* Sin buscador, campana ni selector de ambiente: no hacían nada (el
          único ambiente desplegado es dev). Vuelven cuando tengan detrás
          una consulta real. */}
      <div className="top-actions">
        <UserMenu />
      </div>
    </header>
  )
}
