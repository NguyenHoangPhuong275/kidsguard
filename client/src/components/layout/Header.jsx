import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Link, NavLink, useLocation, useNavigate, useParams } from 'react-router-dom';
import '../../styles/components/header.css';
import { DEFAULT_TIMEZONE } from '../../utils/format.js';
import { BrandMark } from '../ui/BrandMark.jsx';
import { Button } from '../ui/Button.jsx';
import { Icon } from '../ui/Icon.jsx';
import { AccountMenu } from './AccountMenu.jsx';
import { ChildSwitcher } from './ChildSwitcher.jsx';
import { NAV_ITEMS, preloadRoute } from './navItems.js';

const FAMILY_DATE_FORMATTERS = new Map();
const CLOCK_PARTS_FORMATTERS = new Map();
let fallbackDateFormatter = null;

function getFamilyDateFormatter(timeZone) {
  let formatter = FAMILY_DATE_FORMATTERS.get(timeZone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat('vi-VN', {
      weekday: 'short',
      day: '2-digit',
      month: '2-digit',
      timeZone,
    });
    FAMILY_DATE_FORMATTERS.set(timeZone, formatter);
  }
  return formatter;
}

function getFallbackDateFormatter() {
  if (!fallbackDateFormatter) {
    fallbackDateFormatter = new Intl.DateTimeFormat('vi-VN', {
      weekday: 'short',
      day: '2-digit',
      month: '2-digit',
    });
  }
  return fallbackDateFormatter;
}

function formatFamilyDate(timezone) {
  const tz = timezone || DEFAULT_TIMEZONE;
  const now = new Date();
  try {
    return getFamilyDateFormatter(tz).format(now);
  } catch {
    return getFallbackDateFormatter().format(now);
  }
}

function getMsUntilNextMidnight(timezone) {
  const tz = timezone || DEFAULT_TIMEZONE;
  const now = new Date();
  try {
    let clockFormatter = CLOCK_PARTS_FORMATTERS.get(tz);
    if (!clockFormatter) {
      clockFormatter = new Intl.DateTimeFormat('en-GB', {
        timeZone: tz,
        hour12: false,
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      });
      CLOCK_PARTS_FORMATTERS.set(tz, clockFormatter);
    }
    const parts = clockFormatter.formatToParts(now);
    const hour = Number(parts.find((p) => p.type === 'hour')?.value ?? 0) % 24;
    const minute = Number(parts.find((p) => p.type === 'minute')?.value ?? 0);
    const second = Number(parts.find((p) => p.type === 'second')?.value ?? 0);
    const elapsedMs = (hour * 3600 + minute * 60 + second) * 1000 + now.getMilliseconds();
    return Math.max(1000, 86_400_000 - elapsedMs + 250);
  } catch {
    const next = new Date(now);
    next.setHours(24, 0, 0, 250);
    return Math.max(1000, next.getTime() - now.getTime());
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
  const [dayKey, setDayKey] = useState(0);

  const familyTimezone = parent?.timezone || DEFAULT_TIMEZONE;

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
    () => formatFamilyDate(familyTimezone),
    // dayKey forces recalculation across midnight or tab wakeups
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [familyTimezone, dayKey]
  );

  const lastLabelRef = useRef(familyDateLabel);
  useLayoutEffect(() => {
    lastLabelRef.current = familyDateLabel;
  }, [familyDateLabel]);

  useEffect(() => {
    if (typeof window === 'undefined') return undefined;

    let timerId = null;
    const refreshIfChanged = () => {
      const nextLabel = formatFamilyDate(familyTimezone);
      if (nextLabel !== lastLabelRef.current) {
        setDayKey((prev) => prev + 1);
      }
    };

    const scheduleMidnightRefresh = () => {
      if (timerId !== null) window.clearTimeout(timerId);
      timerId = window.setTimeout(() => {
        refreshIfChanged();
        scheduleMidnightRefresh();
      }, getMsUntilNextMidnight(familyTimezone));
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        refreshIfChanged();
        scheduleMidnightRefresh();
      }
    };

    scheduleMidnightRefresh();
    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => {
      if (timerId !== null) window.clearTimeout(timerId);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [familyTimezone]);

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
              <nav className="kds-header__crumb" aria-label="Đường dẫn">
                <Link
                  to="/children"
                  className="kds-header__crumb-link"
                  onMouseEnter={() => preloadRoute('/children')}
                  onFocus={() => preloadRoute('/children')}
                >
                  Hồ sơ trẻ
                </Link>
                <Icon name="chevron-right" size={14} className="kds-header__crumb-sep" />
                <span className="kds-header__crumb-current" aria-current="page">
                  {activeChild?.display_name || 'Chi tiết hồ sơ'}
                </span>
              </nav>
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
              title={`Múi giờ gia đình: ${familyTimezone}`}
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
