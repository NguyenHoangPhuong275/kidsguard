import { useMemo } from 'react';
import { Link, NavLink, useLocation, useNavigate, useParams } from 'react-router-dom';
import '../../styles/components/header.css';
import { BrandMark } from '../ui/BrandMark.jsx';
import { Button } from '../ui/Button.jsx';
import { Icon } from '../ui/Icon.jsx';
import { AccountMenu } from './AccountMenu.jsx';
import { ChildSwitcher } from './ChildSwitcher.jsx';
import { NAV_ITEMS, preloadRoute } from './navItems.js';

function formatFamilyDate(timezone) {
  const tz = timezone || 'Asia/Ho_Chi_Minh';
  try {
    return new Intl.DateTimeFormat('vi-VN', {
      weekday: 'short',
      day: '2-digit',
      month: '2-digit',
      timeZone: tz,
    }).format(new Date());
  } catch {
    return new Intl.DateTimeFormat('vi-VN', {
      weekday: 'short',
      day: '2-digit',
      month: '2-digit',
    }).format(new Date());
  }
}

export function Header({
  parent,
  childrenList = [],
  unreadAlertsCount = 0,
  mobileOpen = false,
  onOpenMobileNav,
  onLogout,
}) {
  const location = useLocation();
  const navigate = useNavigate();
  const params = useParams();

  const isChildDetail = Boolean(params.id) && location.pathname.startsWith('/children/');
  const activeChild = useMemo(() => {
    if (!isChildDetail) return null;
    return childrenList.find((child) => String(child.id) === String(params.id)) || null;
  }, [childrenList, isChildDetail, params.id]);

  const activeNavItem = useMemo(() => {
    if (location.pathname === '/') return NAV_ITEMS[0];
    return (
      NAV_ITEMS.find((item) => item.to !== '/' && location.pathname.startsWith(item.to)) ||
      NAV_ITEMS[0]
    );
  }, [location.pathname]);

  const familyDateLabel = useMemo(
    () => formatFamilyDate(parent?.timezone),
    [parent?.timezone]
  );

  const isAlertsRoute = location.pathname.startsWith('/alerts');
  const bellLabel =
    unreadAlertsCount > 0 ? `Cảnh báo (${unreadAlertsCount} chưa đọc)` : 'Cảnh báo';

  return (
    <header className="kds-header">
      <div className="kds-header__inner">
        <div className="kds-header__left">
          <Button
            variant="ghost"
            iconOnly
            className="kds-header__menu-btn"
            onClick={onOpenMobileNav}
            aria-expanded={mobileOpen}
            aria-controls="kds-sidebar-nav"
            aria-label="Mở menu điều hướng"
          >
            <Icon name="menu" size={18} />
          </Button>

          <NavLink
            to="/"
            className="kds-header__brand"
            aria-label="KidsGuard - Tổng quan"
            onMouseEnter={() => preloadRoute('/')}
            onFocus={() => preloadRoute('/')}
          >
            <BrandMark size={26} />
            <span className="kds-header__brand-name">KidsGuard</span>
          </NavLink>

          <div className="kds-header__context">
            {isChildDetail ? (
              <div className="kds-header__crumb">
                <Link
                  to="/children"
                  className="kds-header__crumb-link"
                  onMouseEnter={() => preloadRoute('/children')}
                  onFocus={() => preloadRoute('/children')}
                >
                  Hồ sơ trẻ
                </Link>
                <Icon name="chevron-right" size={14} className="kds-header__crumb-sep" />
                <span className="kds-header__crumb-current">
                  {activeChild?.display_name || 'Chi tiết hồ sơ'}
                </span>
              </div>
            ) : (
              <div className="kds-header__route">
                <span className="kds-header__route-badge" aria-hidden="true">
                  <Icon name={activeNavItem.icon} size={14} />
                </span>
                <span className="kds-header__route-title">{activeNavItem.headerTitle}</span>
              </div>
            )}

            <span
              className="kds-header__date-pill kds-num"
              title={`Múi giờ gia đình: ${parent?.timezone || 'Asia/Ho_Chi_Minh'}`}
            >
              <Icon name="clock" size={12} className="kds-header__date-icon" />
              <span>{familyDateLabel}</span>
            </span>
          </div>
        </div>

        <div className="kds-header__right">
          <ChildSwitcher
            childrenList={childrenList}
            selectedId={params.id || ''}
            onSelect={(childId) => navigate(`/children/${childId}`)}
          />

          <Link
            to="/alerts"
            className={`kds-header__bell ${isAlertsRoute ? 'kds-header__bell--active' : ''}`.trim()}
            aria-label={bellLabel}
            onMouseEnter={() => preloadRoute('/alerts')}
            onFocus={() => preloadRoute('/alerts')}
          >
            <Icon name="bell" size={17} />
            {unreadAlertsCount > 0 && (
              <span className="kds-header__bell-badge kds-num">
                {unreadAlertsCount > 99 ? '99+' : unreadAlertsCount}
              </span>
            )}
          </Link>

          <span className="kds-header__divider" aria-hidden="true" />

          <AccountMenu parent={parent} onLogout={onLogout} />
        </div>
      </div>
    </header>
  );
}
