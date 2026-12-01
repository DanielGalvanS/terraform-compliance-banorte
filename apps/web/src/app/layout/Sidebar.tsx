import complianceLogo from '@/assets/compliance-logo.jpeg'
import { VERSION_APP } from '@/shared/model'
import { useNavigation } from '@/shared/navigation'
import { Icon } from '@/shared/ui'
import { routes } from '../routes'

const APP_VERSION = VERSION_APP

export function Sidebar() {
  const { current, navigate } = useNavigation()

  return (
    <aside className="sidebar">
      <div className="brand">
        <div className="brand-mark">
          <img src={complianceLogo} alt="" />
        </div>
        <div>
          <strong>Compliance</strong>
          <small>OPS</small>
        </div>
      </div>
      <div className="org-label">PLATAFORMA</div>
      <nav>
        {routes.map((route) => (
          <button
            key={route.id}
            type="button"
            className={current === route.id ? 'active' : ''}
            aria-current={current === route.id ? 'page' : undefined}
            onClick={() => navigate(route.id)}
          >
            <Icon name={route.icon} />
            <span>{route.label}</span>
          </button>
        ))}
      </nav>
      <div className="sidebar-bottom">
        <div className="version">{APP_VERSION}</div>
      </div>
    </aside>
  )
}
