import { Suspense, useCallback, useState } from 'react';
import { Outlet } from 'react-router-dom';
import '../../styles/components/app-layout.css';
import { Header } from './Header.jsx';
import { Sidebar } from './Sidebar.jsx';

const PAGE_LOADING_FALLBACK = (
  <div className="kds-banner" role="status">
    Đang tải trang...
  </div>
);

export function AppLayout({ parent, childrenList, unreadAlertsCount, onLogout }) {
  const [mobileOpen, setMobileOpen] = useState(false);

  const openMobileNav = useCallback(() => setMobileOpen(true), []);
  const closeMobileNav = useCallback(() => setMobileOpen(false), []);

  return (
    <div className="kds-shell">
      <Header
        parent={parent}
        childrenList={childrenList}
        unreadAlertsCount={unreadAlertsCount}
        mobileOpen={mobileOpen}
        onOpenMobileNav={openMobileNav}
        onLogout={onLogout}
      />

      {/* Mobile slide-over navigation drawer (hidden on desktop > 1040px) */}
      <Sidebar
        parent={parent}
        unreadAlertsCount={unreadAlertsCount}
        mobileOpen={mobileOpen}
        onCloseMobile={closeMobileNav}
        onLogout={onLogout}
      />

      <main className="kds-shell__content">
        <Suspense fallback={PAGE_LOADING_FALLBACK}>
          <Outlet />
        </Suspense>
      </main>
    </div>
  );
}
