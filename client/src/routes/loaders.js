function createRouteLoader(factory) {
  let promise = null;
  return () => {
    if (!promise) {
      promise = factory().catch((err) => {
        promise = null;
        throw err;
      });
    }
    return promise;
  };
}

export const routeLoaders = {
  '/': createRouteLoader(() =>
    import('../pages/Overview.jsx').then((m) => ({ default: m.Overview }))
  ),
  '/children': createRouteLoader(() =>
    import('../pages/Children.jsx').then((m) => ({ default: m.Children }))
  ),
  '/children/:id': createRouteLoader(() =>
    import('../pages/ChildDetail.jsx').then((m) => ({ default: m.ChildDetail }))
  ),
  '/rules': createRouteLoader(() =>
    import('../pages/Rules.jsx').then((m) => ({ default: m.Rules }))
  ),
  '/alerts': createRouteLoader(() =>
    import('../pages/Alerts.jsx').then((m) => ({ default: m.Alerts }))
  ),
  '/settings': createRouteLoader(() =>
    import('../pages/Settings.jsx').then((m) => ({ default: m.Settings }))
  ),
  '/login': createRouteLoader(() =>
    import('../pages/Login.jsx').then((m) => ({ default: m.Login }))
  ),
};

function resolveRouteKey(path) {
  if (!path) return null;
  const pathname = path.split(/[?#]/)[0];
  if (routeLoaders[pathname]) return pathname;
  if (/^\/children\/[^/]+$/.test(pathname)) return '/children/:id';
  return null;
}

export function preloadRoute(path) {
  const key = resolveRouteKey(path);
  if (!key) return undefined;
  return routeLoaders[key]().catch(() => undefined);
}
