import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { BrowserRouter, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { api, setCsrfToken, setOnUnauthorized } from './api/client.js';
import { ErrorBoundary } from './components/ui/ErrorBoundary.jsx';
import { PAGE_LOADING_FALLBACK } from './components/ui/PageLoadingFallback.jsx';
import { PageSkeleton } from './components/ui/Skeleton.jsx';
import { ToastProvider, useToast } from './components/ui/Toast.jsx';
import { useOnlineStatus } from './hooks/useOnlineStatus.js';
import { routeLoaders } from './routes/loaders.js';

function createRetryableLazy(loader) {
  let LazyComponent;
  const reset = () => {
    LazyComponent = lazy(() =>
      loader().catch((err) => {
        reset();
        throw err;
      })
    );
  };
  reset();

  return function RetryableLazy(props) {
    const Current = LazyComponent;
    return <Current {...props} />;
  };
}

const AppLayout = createRetryableLazy(() =>
  import('./components/layout/AppLayout.jsx').then((m) => ({ default: m.AppLayout }))
);
const Alerts = createRetryableLazy(routeLoaders['/alerts']);
const ChildDetail = createRetryableLazy(routeLoaders['/children/:id']);
const Children = createRetryableLazy(routeLoaders['/children']);
const Login = createRetryableLazy(routeLoaders['/login']);
const Overview = createRetryableLazy(routeLoaders['/']);
const Rules = createRetryableLazy(routeLoaders['/rules']);
const Settings = createRetryableLazy(routeLoaders['/settings']);

function SharedStateGuard({ active, onPathChange }) {
  const { pathname } = useLocation();

  useEffect(() => {
    if (!active) return;
    onPathChange(pathname);
  }, [active, pathname, onPathChange]);

  return null;
}

function OnlineReconnectWatcher({ active, onReconnect }) {
  const { showToast } = useToast();
  const { pathname } = useLocation();
  const pathnameRef = useRef(pathname);

  useLayoutEffect(() => {
    pathnameRef.current = pathname;
  }, [pathname]);

  const handleReconnect = useCallback(() => {
    showToast('Đã kết nối lại mạng.', 'success');
    if (active) {
      onReconnect(pathnameRef.current);
    }
  }, [active, onReconnect, showToast]);

  useOnlineStatus(handleReconnect);
  return null;
}

function RoutedErrorBoundary({ children }) {
  const { pathname } = useLocation();
  return (
    <ErrorBoundary resetKey={pathname} fullScreen>
      {children}
    </ErrorBoundary>
  );
}

export function App() {
  const [parent, setParent] = useState(null);
  const [checkingAuth, setCheckingAuth] = useState(true);
  const [sessionExpired, setSessionExpired] = useState(false);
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

  const handleAuthExpired = useCallback(() => {
    clearAuthState();
    setSessionExpired(true);
  }, [clearAuthState]);

  const handleAccountDeleted = useCallback(() => {
    clearAuthState();
    setSessionExpired(false);
  }, [clearAuthState]);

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
        pathname !== '/login' &&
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
    setOnUnauthorized(handleAuthExpired);

    async function bootstrap() {
      try {
        const res = await api.getMe({ signal: controller.signal });
        if (controller.signal.aborted) return;
        setSessionExpired(false);
        setCsrfToken(res.csrf_token);
        setParent(res.parent);
        setCheckingAuth(false);

        const pathname = window.location.pathname;
        refreshSharedState({
          includeChildren: pathname !== '/children',
          includeUnread: pathname !== '/' && pathname !== '/alerts' && pathname !== '/login',
        });
      } catch (err) {
        if (err?.name === 'AbortError' || controller.signal.aborted) return;
        clearAuthState();
        setSessionExpired(false);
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
  }, [clearAuthState, handleAuthExpired, refreshSharedState]);

  const handleLogout = useCallback(async () => {
    try {
      await api.logout();
    } catch {
      // Clear local session state even if network/server logout fails
    } finally {
      clearAuthState();
      setSessionExpired(false);
    }
  }, [clearAuthState]);

  if (checkingAuth) {
    return (
      <div className="kds-app-loading">
        <PageSkeleton label="Đang kiểm tra phiên đăng nhập..." variant="default" />
      </div>
    );
  }

  const loginRedirectTarget = sessionExpired ? '/login?error=session_expired' : '/login';

  return (
    <ToastProvider>
      <BrowserRouter>
        <SharedStateGuard active={Boolean(parent)} onPathChange={ensureSharedStateForPath} />
        <OnlineReconnectWatcher
          active={Boolean(parent)}
          onReconnect={ensureSharedStateForPath}
        />
        <RoutedErrorBoundary>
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
                    <Navigate to={loginRedirectTarget} replace />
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
                      onAccountDeleted={handleAccountDeleted}
                    />
                  }
                />
              </Route>

              <Route
                path="*"
                element={<Navigate to={parent ? '/' : loginRedirectTarget} replace />}
              />
            </Routes>
          </Suspense>
        </RoutedErrorBoundary>
      </BrowserRouter>
    </ToastProvider>
  );
}
