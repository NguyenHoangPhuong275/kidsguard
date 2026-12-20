import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { BrowserRouter, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { api, setCsrfToken, setOnUnauthorized } from './api/client.js';
import { AppLayout } from './components/layout/AppLayout.jsx';
import { ToastProvider } from './components/ui/Toast.jsx';
import { routeLoaders } from './routes/loaders.js';

const Alerts = lazy(routeLoaders['/alerts']);
const ChildDetail = lazy(routeLoaders['/children/:id']);
const Children = lazy(routeLoaders['/children']);
const Login = lazy(routeLoaders['/login']);
const Overview = lazy(routeLoaders['/']);
const Rules = lazy(routeLoaders['/rules']);
const Settings = lazy(routeLoaders['/settings']);

const PAGE_LOADING_FALLBACK = (
  <div className="kds-banner" role="status">
    Đang tải trang...
  </div>
);

function SharedStateGuard({ active, onPathChange }) {
  const { pathname } = useLocation();

  useEffect(() => {
    if (!active) return;
    onPathChange(pathname);
  }, [active, pathname, onPathChange]);

  return null;
}

export function App() {
  const [parent, setParent] = useState(null);
  const [checkingAuth, setCheckingAuth] = useState(true);
  const [childrenList, setChildrenList] = useState([]);
  const [unreadAlertsCount, setUnreadAlertsCount] = useState(0);

  const childrenControllerRef = useRef(null);
  const unreadControllerRef = useRef(null);
  const childrenLoadedRef = useRef(false);
  const unreadLoadedRef = useRef(false);

  const clearAuthState = useCallback(() => {
    childrenControllerRef.current?.abort();
    childrenControllerRef.current = null;
    unreadControllerRef.current?.abort();
    unreadControllerRef.current = null;
    childrenLoadedRef.current = false;
    unreadLoadedRef.current = false;
    setCsrfToken(null);
    setParent(null);
    setChildrenList([]);
    setUnreadAlertsCount(0);
  }, []);

  const refreshChildren = useCallback(async () => {
    childrenControllerRef.current?.abort();
    const controller = new AbortController();
    childrenControllerRef.current = controller;
    const { signal } = controller;

    try {
      const childrenRes = await api.getChildren({ signal });
      if (signal.aborted) return;
      childrenLoadedRef.current = true;
      setChildrenList(childrenRes.data || []);
    } catch {
      // Handled by unauthorized interceptor or page error states
    } finally {
      if (childrenControllerRef.current === controller) {
        childrenControllerRef.current = null;
      }
    }
  }, []);

  const refreshUnreadCount = useCallback(async () => {
    unreadControllerRef.current?.abort();
    const controller = new AbortController();
    unreadControllerRef.current = controller;
    const { signal } = controller;

    try {
      const alertsRes = await api.getAlerts({ isRead: 'false', page: 1, limit: 1, signal });
      if (signal.aborted) return;
      unreadLoadedRef.current = true;
      setUnreadAlertsCount(alertsRes.pagination?.total ?? 0);
    } catch {
      // Handled by unauthorized interceptor or page error states
    } finally {
      if (unreadControllerRef.current === controller) {
        unreadControllerRef.current = null;
      }
    }
  }, []);

  const refreshSharedState = useCallback(
    ({ includeChildren = true, includeUnread = true } = {}) => {
      if (includeChildren) refreshChildren();
      if (includeUnread) refreshUnreadCount();
    },
    [refreshChildren, refreshUnreadCount]
  );

  const handleChildrenChanged = useCallback((nextChildren) => {
    childrenLoadedRef.current = true;
    setChildrenList(Array.isArray(nextChildren) ? nextChildren : []);
  }, []);

  const handleUnreadCountChange = useCallback((nextCount) => {
    unreadLoadedRef.current = true;
    setUnreadAlertsCount(Number(nextCount) || 0);
  }, []);

  const ensureSharedStateForPath = useCallback(
    (pathname) => {
      if (
        !childrenLoadedRef.current &&
        pathname !== '/children' &&
        !childrenControllerRef.current
      ) {
        refreshChildren();
      }
      if (
        !unreadLoadedRef.current &&
        pathname !== '/' &&
        pathname !== '/alerts' &&
        !unreadControllerRef.current
      ) {
        refreshUnreadCount();
      }
    },
    [refreshChildren, refreshUnreadCount]
  );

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
      childrenControllerRef.current?.abort();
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
    <ToastProvider>
      <BrowserRouter>
        <SharedStateGuard active={Boolean(parent)} onPathChange={ensureSharedStateForPath} />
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
              <Route
                path="/"
                element={<Overview onUnreadCountChange={handleUnreadCountChange} />}
              />
              <Route
                path="/children"
                element={
                  <Children
                    onChildrenChanged={handleChildrenChanged}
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
                    onUnreadCountChange={handleUnreadCountChange}
                  />
                }
              />
              <Route
                path="/settings"
                element={
                  <Settings
                    parent={parent}
                    childrenList={childrenList}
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
    </ToastProvider>
  );
}
