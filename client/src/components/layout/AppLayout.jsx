import { Suspense, useCallback, useEffect, useState } from 'react';
import { Outlet, useLocation } from 'react-router-dom';
import '../../styles/components/app-layout.css';
import '../../styles/components/page-header.css';
import { Header } from './Header.jsx';
import { Sidebar } from './Sidebar.jsx';

const PAGE_LOADING_FALLBACK = (
  <div className="kds-banner" role="status">
    Đang tải trang...
  </div>
);

export function AppLayout({ parent, childrenList, unreadAlertsCount, onLogout }) {
  const location = useLocation();
  const [mobileOpen, setMobileOpen] = useState(false);

  const openMobileNav = useCallback(() => setMobileOpen(true), []);
  const closeMobileNav = useCallback(() => setMobileOpen(false), []);

  useEffect(() => {
    setMobileOpen(false);
  }, [location.pathname]);

  return (
    <div className="kds-shell">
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

        <main className="kds-shell__content">
          <Suspense fallback={PAGE_LOADING_FALLBACK}>
            <div key={location.pathname} className="kds-page-stage">
              <Outlet />
            </div>
          </Suspense>
        </main>
      </div>
    </div>
  );
}
