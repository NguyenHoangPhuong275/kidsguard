import { NavLink, useNavigate, useParams } from 'react-router-dom';
import '../../styles/components/header.css';
import { Avatar } from '../ui/Avatar.jsx';
import { BrandMark } from '../ui/BrandMark.jsx';
import { Button } from '../ui/Button.jsx';
import { Icon } from '../ui/Icon.jsx';
import { ChildSwitcher } from './ChildSwitcher.jsx';
import { NAV_ITEMS } from './navItems.js';

export function Header({
  parent,
  childrenList = [],
  unreadAlertsCount = 0,
  mobileOpen,
  onOpenMobileNav,
  onLogout,
}) {
  const navigate = useNavigate();
  const params = useParams();
  const hasChildren = childrenList.length > 0;

  return (
    <header className="kds-header">
      <div className="kds-header__inner">
        <div className="kds-header__left">
          <Button
            variant="secondary"
            size="compact"
            className="kds-header__menu-btn"
            onClick={onOpenMobileNav}
            aria-expanded={mobileOpen}
            aria-controls="kds-sidebar-nav"
            aria-label="Mở menu điều hướng"
          >
            <Icon name="menu" size={16} />
            <span>Menu</span>
          </Button>

          <NavLink to="/" className="kds-header__brand" aria-label="KidsGuard - Tổng quan">
            <BrandMark size={28} />
            <span className="kds-header__brand-name">KidsGuard</span>
          </NavLink>

          <span className="kds-header__divider" aria-hidden="true" />

          <nav className="kds-header__nav" aria-label="Điều hướng chính">
            {NAV_ITEMS.map((item) => (
              <NavLink
                key={item.to}
                to={item.to}
                end={item.end}
                className={({ isActive }) =>
                  `kds-header__tab ${isActive ? 'kds-header__tab--active' : ''}`
                }
              >
                <span>{item.label}</span>
                {item.to === '/alerts' && unreadAlertsCount > 0 && (
                  <span className="kds-header__count kds-num">{unreadAlertsCount}</span>
                )}
              </NavLink>
            ))}
          </nav>
        </div>

        <div className="kds-header__right">
          <ChildSwitcher
            childrenList={childrenList}
            selectedId={params.id || ''}
            onSelect={(childId) => navigate(`/children/${childId}`)}
          />

          {hasChildren && <span className="kds-header__divider" aria-hidden="true" />}

          <div className="kds-header__account">
            <Avatar
              name={parent?.name || 'PH'}
              seed={parent?.email || parent?.name}
              size="sm"
            />
            <span className="kds-header__account-name">{parent?.name || 'Phụ huynh'}</span>
            <Button
              variant="ghost"
              iconOnly
              onClick={onLogout}
              aria-label="Đăng xuất"
              className="kds-header__logout"
            >
              <Icon name="log-out" size={16} />
            </Button>
          </div>
        </div>
      </div>
    </header>
  );
}
