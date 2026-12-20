import { Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import { Outlet, useLocation, useParams } from 'react-router-dom';
import { useOnlineStatus } from '../../hooks/useOnlineStatus.js';
import '../../styles/components/app-layout.css';
import { ErrorBoundary } from '../ui/ErrorBoundary.jsx';
import { Icon } from '../ui/Icon.jsx';
import { PAGE_LOADING_FALLBACK } from '../ui/PageLoadingFallback.jsx';
import { BottomNav } from './BottomNav.jsx';
import { Header } from './Header.jsx';
import { Sidebar } from './Sidebar.jsx';

function getRouteMeta(pathname, childName) {
  if (pathname === '/') {
    return { title: 'Tổng quan — KidsGuard', label: 'Tổng quan' };
  }
  if (pathname === '/children') {
    return { title: 'Hồ sơ trẻ — KidsGuard', label: 'Hồ sơ trẻ' };
  }
  if (pathname.startsWith('/children/')) {
    const label = childName || 'Chi tiết hồ sơ trẻ';
    return { title: `${label} — KidsGuard`, label };
  }
  if (pathname.startsWith('/rules')) {
    return { title: 'Quy tắc cảnh báo — KidsGuard', label: 'Quy tắc cảnh báo' };
  }
  if (pathname.startsWith('/alerts')) {
    return { title: 'Cảnh báo — KidsGuard', label: 'Cảnh báo' };
  }
  if (pathname.startsWith('/settings')) {
    return { title: 'Cài đặt — KidsGuard', label: 'Cài đặt' };
  }
  return { title: 'KidsGuard', label: 'KidsGuard' };
}

export function AppLayout({ parent, childrenList = [], unreadAlertsCount = 0, onLogout }) {
  const location = useLocation();
  const params = useParams();
  const isOnline = useOnlineStatus();
  const [mobileOpen, setMobileOpen] = useState(false);

  const openMobileNav = useCallback(() => setMobileOpen(true), []);
  const closeMobileNav = useCallback(() => setMobileOpen(false), []);

  const activeChildName = useMemo(() => {
    if (!params.id || !location.pathname.startsWith('/children/')) return '';
    const match = childrenList.find((child) => String(child.id) === String(params.id));
    return match?.display_name || '';
  }, [childrenList, location.pathname, params.id]);

  const routeMeta = useMemo(
    () => getRouteMeta(location.pathname, activeChildName),
    [location.pathname, activeChildName]
  );

  useEffect(() => {
    setMobileOpen(false);
    if (typeof window !== 'undefined' && typeof window.scrollTo === 'function') {
      window.scrollTo({ top: 0, behavior: 'auto' });
    }
  }, [location.pathname]);

  useEffect(() => {
    if (typeof document !== 'undefined') {
      document.title = routeMeta.title;
    }
  }, [routeMeta.title]);

  return (
    <div className="kds-shell">
      <a href="#main-content" className="kds-skip-link">
        Bỏ qua tới nội dung chính
      </a>

      <div className="kds-sr-only" aria-live="polite" aria-atomic="true">
        {routeMeta.label}
      </div>

      <div className="kds-shell__mist" aria-hidden="true" />

      <Sidebar
        parent={parent}
        childrenList={childrenList}
        unreadAlertsCount={unreadAlertsCount}
        mobileOpen={mobileOpen}
        onCloseMobile={closeMobileNav}
        onLogout={onLogout}
      />

      <div className="kds-shell__main">
        <Header
          parent={parent}
          childrenList={childrenList}
          unreadAlertsCount={unreadAlertsCount}
          mobileOpen={mobileOpen}
          onOpenMobileNav={openMobileNav}
          onLogout={onLogout}
        />

        {!isOnline && (
          <div className="kds-offline-banner" role="alert">
            <Icon name="alert-triangle" size={15} />
            <span>
              Đang ngoại tuyến — dữ liệu sẽ tự động cập nhật khi có kết nối mạng trở lại.
            </span>
          </div>
        )}

        <main id="main-content" className="kds-shell__content" tabIndex={-1}>
          <ErrorBoundary resetKey={location.pathname}>
            <Suspense fallback={PAGE_LOADING_FALLBACK}>
              <div key={location.pathname} className="kds-page-stage">
                <Outlet />
              </div>
            </Suspense>
          </ErrorBoundary>
        </main>
      </div>

      <BottomNav unreadAlertsCount={unreadAlertsCount} />
    </div>
  );
}
