import { useEffect, useRef } from 'react';
import { NavLink } from 'react-router-dom';
import '../../styles/components/sidebar.css';
import { Avatar } from '../ui/Avatar.jsx';
import { BrandMark } from '../ui/BrandMark.jsx';
import { Button } from '../ui/Button.jsx';
import { Icon } from '../ui/Icon.jsx';
import { NAV_ITEMS } from './navItems.js';

export function Sidebar({ parent, unreadAlertsCount = 0, mobileOpen, onCloseMobile, onLogout }) {
  const closeBtnRef = useRef(null);
  const onCloseMobileRef = useRef(onCloseMobile);

  useEffect(() => {
    onCloseMobileRef.current = onCloseMobile;
  }, [onCloseMobile]);

  useEffect(() => {
    if (!mobileOpen) return undefined;
    const previousFocus = document.activeElement;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    closeBtnRef.current?.focus();

    const onKeyDown = (e) => {
      if (e.key === 'Escape') onCloseMobileRef.current?.();
    };
    window.addEventListener('keydown', onKeyDown);

    return () => {
      window.removeEventListener('keydown', onKeyDown);
      document.body.style.overflow = previousOverflow;
      if (previousFocus && typeof previousFocus.focus === 'function') {
        previousFocus.focus();
      }
    };
  }, [mobileOpen]);

  return (
    <>
      {mobileOpen && (
        <div className="kds-sidebar__backdrop" onClick={onCloseMobile} role="presentation" />
      )}
      <aside
        id="kds-sidebar-nav"
        className={`kds-sidebar ${mobileOpen ? 'kds-sidebar--open' : ''}`}
      >
        <div className="kds-sidebar__brand">
          <div className="kds-sidebar__brand-left">
            <BrandMark size={28} />
            <div className="kds-sidebar__brand-copy">
              <div className="kds-sidebar__title">KidsGuard</div>
              <div className="kds-sidebar__tag">Theo dõi thiết bị gia đình</div>
            </div>
          </div>
          <Button
            ref={closeBtnRef}
            variant="ghost"
            iconOnly
            className="kds-sidebar__close-btn"
            onClick={onCloseMobile}
            aria-label="Đóng menu điều hướng"
          >
            <Icon name="x" size={18} />
          </Button>
        </div>

        <div className="kds-sidebar__section-label">Điều hướng</div>

        <nav className="kds-sidebar__nav" aria-label="Điều hướng chính">
          {NAV_ITEMS.map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.end}
              onClick={onCloseMobile}
              className={({ isActive }) =>
                `kds-sidebar__link ${isActive ? 'kds-sidebar__link--active' : ''}`
              }
            >
              <span className="kds-sidebar__link-main">
                <Icon name={item.icon} size={16} className="kds-sidebar__link-icon" />
                <span>{item.label}</span>
              </span>
              {item.to === '/alerts' && unreadAlertsCount > 0 && (
                <span className="kds-sidebar__count kds-num">{unreadAlertsCount}</span>
              )}
            </NavLink>
          ))}
        </nav>

        <div className="kds-sidebar__footer">
          <div className="kds-sidebar__user">
            <Avatar name={parent?.name || 'PH'} seed={parent?.email || parent?.name} size="sm" />
            <div className="kds-sidebar__user-meta">
              <div className="kds-sidebar__user-name">{parent?.name || 'Phụ huynh'}</div>
              <div className="kds-sidebar__user-email">{parent?.email || ''}</div>
            </div>
          </div>
          <Button variant="ghost" onClick={onLogout} className="kds-sidebar__logout">
            <Icon name="log-out" size={16} />
            <span>Đăng xuất</span>
          </Button>
        </div>
      </aside>
    </>
  );
}
