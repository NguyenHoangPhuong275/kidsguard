import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { api, setCsrfToken, setOnUnauthorized } from './api/client.js';
import { AppLayout } from './components/layout/AppLayout.jsx';

const Alerts = lazy(() => import('./pages/Alerts.jsx').then((m) => ({ default: m.Alerts })));
const ChildDetail = lazy(() =>
  import('./pages/ChildDetail.jsx').then((m) => ({ default: m.ChildDetail }))
);
const Children = lazy(() => import('./pages/Children.jsx').then((m) => ({ default: m.Children })));
const Login = lazy(() => import('./pages/Login.jsx').then((m) => ({ default: m.Login })));
const Overview = lazy(() => import('./pages/Overview.jsx').then((m) => ({ default: m.Overview })));
const Rules = lazy(() => import('./pages/Rules.jsx').then((m) => ({ default: m.Rules })));
const Settings = lazy(() => import('./pages/Settings.jsx').then((m) => ({ default: m.Settings })));

const PAGE_LOADING_FALLBACK = (
  <div className="kds-banner" role="status">
    Đang tải trang...
  </div>
);

export function App() {
  const [parent, setParent] = useState(null);
  const [checkingAuth, setCheckingAuth] = useState(true);
  const [childrenList, setChildrenList] = useState([]);
  const [unreadAlertsCount, setUnreadAlertsCount] = useState(0);

  const sharedControllerRef = useRef(null);
  const unreadControllerRef = useRef(null);

  const clearAuthState = useCallback(() => {
    sharedControllerRef.current?.abort();
    sharedControllerRef.current = null;
    unreadControllerRef.current?.abort();
    unreadControllerRef.current = null;
    setCsrfToken(null);
    setParent(null);
    setChildrenList([]);
    setUnreadAlertsCount(0);
  }, []);

  const refreshSharedState = useCallback(
    async ({ includeChildren = true, includeUnread = true } = {}) => {
      if (!includeChildren && !includeUnread) return;
      sharedControllerRef.current?.abort();
      const controller = new AbortController();
      sharedControllerRef.current = controller;
      const { signal } = controller;

      try {
        const [childrenRes, alertsRes] = await Promise.all([
          includeChildren ? api.getChildren({ signal }) : null,
          includeUnread ? api.getAlerts({ isRead: 'false', page: 1, limit: 1, signal }) : null,
        ]);
        if (signal.aborted) return;
        if (childrenRes) setChildrenList(childrenRes.data || []);
        if (alertsRes) setUnreadAlertsCount(alertsRes.pagination?.total ?? 0);
      } catch {
        // Handled by unauthorized interceptor or page error states
      } finally {
        if (sharedControllerRef.current === controller) {
          sharedControllerRef.current = null;
        }
      }
    },
    []
  );

  const refreshUnreadCount = useCallback(async () => {
    unreadControllerRef.current?.abort();
    const controller = new AbortController();
    unreadControllerRef.current = controller;
    const { signal } = controller;

    try {
      const alertsRes = await api.getAlerts({ isRead: 'false', page: 1, limit: 1, signal });
      if (signal.aborted) return;
      setUnreadAlertsCount(alertsRes.pagination?.total ?? 0);
    } catch {
      // Handled by unauthorized interceptor or page error states
    } finally {
      if (unreadControllerRef.current === controller) {
        unreadControllerRef.current = null;
      }
    }
  }, []);

  const handleSharedStateMutated = useCallback(() => {
    refreshSharedState();
  }, [refreshSharedState]);

  useEffect(() => {
    const controller = new AbortController();
    setOnUnauthorized(clearAuthState);

    async function bootstrap() {
      try {
        const res = await api.getMe({ signal: controller.signal });
        if (controller.signal.aborted) return;
        setCsrfToken(res.csrf_token);
        setParent(res.parent);
        setCheckingAuth(false);

        const pathname = window.location.pathname;
        refreshSharedState({
          includeChildren: pathname !== '/children',
          includeUnread: pathname !== '/' && pathname !== '/alerts',
        });
      } catch (err) {
        if (err?.name === 'AbortError' || controller.signal.aborted) return;
        clearAuthState();
        setCheckingAuth(false);
      }
    }

    bootstrap();
    return () => {
      controller.abort();
      sharedControllerRef.current?.abort();
      unreadControllerRef.current?.abort();
      setOnUnauthorized(null);
    };
  }, [clearAuthState, refreshSharedState]);

  const handleLogout = useCallback(async () => {
    try {
      await api.logout();
    } catch {
      // Clear local session state even if network/server logout fails
    } finally {
      clearAuthState();
    }
  }, [clearAuthState]);

  if (checkingAuth) {
    return (
      <div className="kds-app-loading">
        <div className="kds-banner" role="status" aria-live="polite">
          Đang kiểm tra phiên đăng nhập...
        </div>
      </div>
    );
  }

  return (
    <BrowserRouter>
      <Suspense fallback={PAGE_LOADING_FALLBACK}>
        <Routes>
          <Route path="/login" element={parent ? <Navigate to="/" replace /> : <Login />} />

          <Route
            element={
              parent ? (
                <AppLayout
                  parent={parent}
                  childrenList={childrenList}
                  unreadAlertsCount={unreadAlertsCount}
                  onLogout={handleLogout}
                />
              ) : (
                <Navigate to="/login" replace />
              )
            }
          >
            <Route path="/" element={<Overview onUnreadCountChange={setUnreadAlertsCount} />} />
            <Route
              path="/children"
              element={
                <Children
                  onChildrenChanged={setChildrenList}
                  onDataMutated={refreshUnreadCount}
                />
              }
            />
            <Route path="/children/:id" element={<ChildDetail />} />
            <Route
              path="/rules"
              element={
                <Rules childrenList={childrenList} onDataMutated={refreshUnreadCount} />
              }
            />
            <Route
              path="/alerts"
              element={
                <Alerts
                  parent={parent}
                  childrenList={childrenList}
                  onUnreadCountChange={setUnreadAlertsCount}
                />
              }
            />
            <Route
              path="/settings"
              element={
                <Settings
                  parent={parent}
                  onParentUpdated={setParent}
                  onDataMutated={handleSharedStateMutated}
                  onAccountDeleted={clearAuthState}
                />
              }
            />
          </Route>

          <Route path="*" element={<Navigate to={parent ? '/' : '/login'} replace />} />
        </Routes>
      </Suspense>
    </BrowserRouter>
  );
}
