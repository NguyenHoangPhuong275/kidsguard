import { useEffect, useState } from 'react';
import { NavLink } from 'react-router-dom';
import '../../styles/components/bottom-nav.css';
import { Icon } from '../ui/Icon.jsx';
import { NAV_ITEMS, preloadRoute } from './navItems.js';

const BOTTOM_NAV_MEDIA_QUERY = '(max-width: 640px) and (min-height: 501px)';

function getInitialVisible() {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false;
  }
  return Boolean(window.matchMedia(BOTTOM_NAV_MEDIA_QUERY)?.matches);
}

export function BottomNav({ unreadAlertsCount = 0 }) {
  const [visible, setVisible] = useState(getInitialVisible);

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return undefined;
    }

    const mql = window.matchMedia(BOTTOM_NAV_MEDIA_QUERY);
    if (!mql) return undefined;

    const sync = (matches) => setVisible(Boolean(matches));
    const handleChange = (event) => sync(event.matches);
    const handleResize = () => sync(mql.matches);

    sync(mql.matches);
    window.addEventListener('resize', handleResize);

    if (typeof mql.addEventListener === 'function') {
      mql.addEventListener('change', handleChange);
      return () => {
        window.removeEventListener('resize', handleResize);
        mql.removeEventListener('change', handleChange);
      };
    }

    mql.addListener?.(handleChange);
    return () => {
      window.removeEventListener('resize', handleResize);
      mql.removeListener?.(handleChange);
    };
  }, []);

  if (!visible) return null;

  return (
    <nav className="kds-bottom-nav" aria-label="Thanh điều hướng nhanh">
      <ul className="kds-bottom-nav__list">
        {NAV_ITEMS.map((item) => {
          const isAlerts = item.to === '/alerts';
          const showBadge = isAlerts && unreadAlertsCount > 0;
          const badgeText = unreadAlertsCount > 99 ? '99+' : String(unreadAlertsCount);
          const linkAriaLabel = showBadge
            ? `${item.label} (${unreadAlertsCount} chưa đọc)`
            : undefined;

          return (
            <li key={item.to}>
              <NavLink
                to={item.to}
                end={item.end}
                aria-label={linkAriaLabel}
                onMouseEnter={() => preloadRoute(item.to)}
                onFocus={() => preloadRoute(item.to)}
                onTouchStart={() => preloadRoute(item.to)}
                className={({ isActive }) =>
                  `kds-bottom-nav__item ${isActive ? 'kds-bottom-nav__item--active' : ''}`.trim()
                }
              >
                <span className="kds-bottom-nav__icon-wrap" aria-hidden="true">
                  <Icon name={item.icon} size={18} />
                  {showBadge && <span className="kds-bottom-nav__badge kds-num">{badgeText}</span>}
                </span>
                <span className="kds-bottom-nav__label">{item.label}</span>
              </NavLink>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
