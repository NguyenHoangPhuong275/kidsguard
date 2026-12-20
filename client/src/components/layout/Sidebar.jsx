import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { NavLink, useLocation } from 'react-router-dom';
import '../../styles/components/sidebar.css';
import { Avatar } from '../ui/Avatar.jsx';
import { BrandMark } from '../ui/BrandMark.jsx';
import { Button } from '../ui/Button.jsx';
import { Icon } from '../ui/Icon.jsx';
import { NAV_ITEMS, preloadRoute } from './navItems.js';

const DESKTOP_MEDIA_QUERY = '(min-width: 1041px)';

function getInitialIsDesktop() {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return true;
  }
  return window.matchMedia(DESKTOP_MEDIA_QUERY).matches;
}

export function Sidebar({
  parent,
  childrenList = [],
  unreadAlertsCount = 0,
  mobileOpen = false,
  onCloseMobile,
  onLogout,
}) {
  const location = useLocation();
  const asideRef = useRef(null);
  const navRef = useRef(null);
  const onCloseMobileRef = useRef(onCloseMobile);

  const [isDesktop, setIsDesktop] = useState(getInitialIsDesktop);
  const [indicator, setIndicator] = useState({ top: 0, height: 0 });
  const [animated, setAnimated] = useState(false);

  const hasMeasuredRef = useRef(false);
  const prevLayoutKeyRef = useRef('');
  const snapRafRef = useRef(null);
  const measureRef = useRef(null);

  useEffect(() => {
    onCloseMobileRef.current = onCloseMobile;
  }, [onCloseMobile]);

  // Auto-close mobile drawer whenever viewport crosses > 1040px (Bug #5)
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return undefined;
    }
    const mql = window.matchMedia(DESKTOP_MEDIA_QUERY);
    const handleChange = (event) => {
      setIsDesktop(event.matches);
      if (event.matches) {
        onCloseMobileRef.current?.();
      }
    };

    const handleResize = () => {
      const desktop = mql.matches;
      setIsDesktop(desktop);
      if (desktop) {
        onCloseMobileRef.current?.();
      }
    };

    setIsDesktop(mql.matches);
    if (mql.matches && mobileOpen) {
      onCloseMobileRef.current?.();
    }

    window.addEventListener('resize', handleResize);
    if (typeof mql.addEventListener === 'function') {
      mql.addEventListener('change', handleChange);
      return () => {
        window.removeEventListener('resize', handleResize);
        mql.removeEventListener('change', handleChange);
      };
    }
    mql.addListener(handleChange);
    return () => {
      window.removeEventListener('resize', handleResize);
      mql.removeListener(handleChange);
    };
  }, [mobileOpen]);

  const isDrawerOpen = !isDesktop && Boolean(mobileOpen);
  const isDrawerClosed = !isDesktop && !mobileOpen;

  // Keep closed mobile drawer strictly non-focusable via inert (Bug #5)
  useEffect(() => {
    const el = asideRef.current;
    if (!el) return;
    el.inert = isDrawerClosed;
  }, [isDrawerClosed]);

  // Safe scroll-lock with scrollbar-width compensation + Tab focus trap (Bugs #1, #5)
  useEffect(() => {
    if (!isDrawerOpen) return undefined;

    const previousFocus = document.activeElement;
    const openedViaKeyboard = Boolean(
      previousFocus &&
        typeof previousFocus.matches === 'function' &&
        previousFocus.matches(':focus-visible')
    );
    const previousOverflow = document.body.style.overflow;
    const previousPaddingRight = document.body.style.paddingRight;

    const scrollbarWidth = Math.max(
      0,
      window.innerWidth - document.documentElement.clientWidth
    );
    document.body.style.overflow = 'hidden';
    if (scrollbarWidth > 0) {
      const computedPad =
        Number.parseFloat(window.getComputedStyle(document.body).paddingRight) || 0;
      document.body.style.paddingRight = `${computedPad + scrollbarWidth}px`;
    }

    asideRef.current?.focus();

    const getFocusableNodes = () => {
      const container = asideRef.current;
      if (!container) return [];
      const candidates = container.querySelectorAll(
        'a[href], button:not(:disabled), input:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])'
      );
      return Array.from(candidates).filter((node) => {
        const style = window.getComputedStyle(node);
        return style.display !== 'none' && style.visibility !== 'hidden';
      });
    };

    const onKeyDown = (event) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onCloseMobileRef.current?.();
        return;
      }

      if (event.key === 'Tab') {
        const container = asideRef.current;
        if (!container) return;
        const nodes = getFocusableNodes();
        if (nodes.length === 0) {
          event.preventDefault();
          container.focus();
          return;
        }
        const first = nodes[0];
        const last = nodes[nodes.length - 1];
        const active = document.activeElement;

        if (event.shiftKey) {
          if (active === first || active === container || !container.contains(active)) {
            event.preventDefault();
            last.focus();
          }
        } else if (active === last || !container.contains(active)) {
          event.preventDefault();
          first.focus();
        }
      }
    };

    window.addEventListener('keydown', onKeyDown);

    return () => {
      window.removeEventListener('keydown', onKeyDown);
      document.body.style.overflow = previousOverflow;
      document.body.style.paddingRight = previousPaddingRight;
      const stillMobile =
        typeof window.matchMedia !== 'function' ||
        !window.matchMedia(DESKTOP_MEDIA_QUERY).matches;
      if (
        openedViaKeyboard &&
        stillMobile &&
        previousFocus &&
        previousFocus.isConnected &&
        typeof previousFocus.focus === 'function'
      ) {
        previousFocus.focus();
      }
    };
  }, [isDrawerOpen]);

  const measureIndicator = useCallback(({ snap = false } = {}) => {
    const nav = navRef.current;
    if (!nav) return;

    const activeEl = nav.querySelector('.kds-sidebar__link--active');
    if (!activeEl) {
      setIndicator((prev) => (prev.height === 0 ? prev : { top: 0, height: 0 }));
      return;
    }

    const navRect = nav.getBoundingClientRect();
    const activeRect = activeEl.getBoundingClientRect();
    if (activeRect.height <= 0) {
      setIndicator((prev) => (prev.height === 0 ? prev : { top: 0, height: 0 }));
      return;
    }

    const top = Math.round((activeRect.top - navRect.top) * 100) / 100;
    const height = Math.round(activeRect.height * 100) / 100;

    if (snap || !hasMeasuredRef.current) {
      setAnimated(false);
      setIndicator((prev) =>
        prev.top === top && prev.height === height ? prev : { top, height }
      );
      hasMeasuredRef.current = true;
      if (snapRafRef.current) window.cancelAnimationFrame(snapRafRef.current);
      snapRafRef.current = window.requestAnimationFrame(() => {
        snapRafRef.current = window.requestAnimationFrame(() => {
          setAnimated(true);
        });
      });
      return;
    }

    setIndicator((prev) =>
      prev.top === top && prev.height === height ? prev : { top, height }
    );
  }, []);

  measureRef.current = measureIndicator;

  // Measure vertical sliding pill indicator via getBoundingClientRect() delta (Bug #13)
  useLayoutEffect(() => {
    const layoutKey = `${isDesktop}-${isDrawerOpen}`;
    const shouldSnap = !hasMeasuredRef.current || prevLayoutKeyRef.current !== layoutKey;
    prevLayoutKeyRef.current = layoutKey;
    measureIndicator({ snap: shouldSnap });
  }, [location.pathname, unreadAlertsCount, isDesktop, isDrawerOpen, measureIndicator]);

  // Snap cleanly on fonts.ready & container resize without post-paint glide
  useEffect(() => {
    const nav = navRef.current;
    if (!nav) return undefined;

    let alive = true;
    if (typeof document !== 'undefined' && document.fonts?.ready) {
      document.fonts.ready.then(() => {
        if (alive) measureRef.current?.({ snap: true });
      });
    }

    if (typeof ResizeObserver === 'undefined') {
      const onResize = () => measureRef.current?.({ snap: true });
      window.addEventListener('resize', onResize);
      return () => {
        alive = false;
        if (snapRafRef.current) window.cancelAnimationFrame(snapRafRef.current);
        window.removeEventListener('resize', onResize);
      };
    }

    let firstCallback = true;
    const observer = new ResizeObserver(() => {
      if (firstCallback) {
        firstCallback = false;
        return;
      }
      if (alive) measureRef.current?.({ snap: true });
    });
    observer.observe(nav);

    return () => {
      alive = false;
      if (snapRafRef.current) window.cancelAnimationFrame(snapRafRef.current);
      observer.disconnect();
    };
  }, []);

  const quickChildren = useMemo(() => {
    const real = [];
    const demo = [];
    for (const child of childrenList || []) {
      if (!child) continue;
      if (child.is_demo) demo.push(child);
      else real.push(child);
    }
    return [...real, ...demo].slice(0, 5);
  }, [childrenList]);

  const handleLogoutClick = () => {
    onCloseMobile?.();
    onLogout?.();
  };

  const isSliding = indicator.height > 0;
  const parentName = parent?.name || 'Phụ huynh';
  const parentEmail = parent?.email || '';

  return (
    <>
      <div
        className={`kds-sidebar__backdrop ${isDrawerOpen ? 'kds-sidebar__backdrop--open' : ''}`.trim()}
        onClick={isDrawerOpen ? onCloseMobile : undefined}
        role="presentation"
        aria-hidden="true"
      />

      <aside
        ref={asideRef}
        id="kds-sidebar-nav"
        tabIndex={isDrawerOpen ? -1 : undefined}
        role={isDrawerOpen ? 'dialog' : undefined}
        aria-modal={isDrawerOpen ? 'true' : undefined}
        aria-label={isDrawerOpen ? 'Menu điều hướng' : undefined}
        aria-hidden={isDrawerClosed || undefined}
        className={`kds-sidebar ${isDrawerOpen ? 'kds-sidebar--open' : ''}`.trim()}
      >
        <div className="kds-sidebar__brand">
          <NavLink
            to="/"
            className="kds-sidebar__brand-link"
            onClick={onCloseMobile}
            onMouseEnter={() => preloadRoute('/')}
            onFocus={() => preloadRoute('/')}
            aria-label="KidsGuard - Tổng quan"
          >
            <BrandMark size={30} />
            <div className="kds-sidebar__brand-copy">
              <div className="kds-sidebar__title">KidsGuard</div>
              <div className="kds-sidebar__tag">Giám sát gia đình</div>
            </div>
          </NavLink>

          <Button
            variant="ghost"
            iconOnly
            className="kds-sidebar__close-btn"
            onClick={onCloseMobile}
            aria-label="Đóng menu điều hướng"
          >
            <Icon name="x" size={18} />
          </Button>
        </div>

        <div className="kds-sidebar__scroll">
          <div className="kds-sidebar__section-head">
            <span className="kds-sidebar__section-label">Điều hướng</span>
          </div>

          <nav
            ref={navRef}
            className={`kds-sidebar__nav ${isSliding ? 'kds-sidebar__nav--sliding' : ''}`.trim()}
            aria-label="Điều hướng chính"
          >
            <span
              className={`kds-sidebar__indicator ${animated ? 'kds-sidebar__indicator--animated' : ''}`.trim()}
              style={
                isSliding
                  ? {
                      transform: `translate3d(0, ${indicator.top}px, 0)`,
                      height: `${indicator.height}px`,
                      opacity: 1,
                    }
                  : { opacity: 0, height: 0 }
              }
              aria-hidden="true"
            />

            {NAV_ITEMS.map((item) => (
              <NavLink
                key={item.to}
                to={item.to}
                end={item.end}
                onClick={onCloseMobile}
                onMouseEnter={() => preloadRoute(item.to)}
                onFocus={() => preloadRoute(item.to)}
                className={({ isActive }) =>
                  `kds-sidebar__link ${isActive ? 'kds-sidebar__link--active' : ''}`.trim()
                }
              >
                <span className="kds-sidebar__link-main">
                  <Icon name={item.icon} size={16} className="kds-sidebar__link-icon" />
                  <span>{item.label}</span>
                </span>
                {item.to === '/alerts' && unreadAlertsCount > 0 && (
                  <span className="kds-sidebar__count kds-num">
                    {unreadAlertsCount > 99 ? '99+' : unreadAlertsCount}
                  </span>
                )}
              </NavLink>
            ))}
          </nav>

          <div className="kds-sidebar__children-block">
            <div className="kds-sidebar__section-head">
              <span className="kds-sidebar__section-label">Hồ sơ trẻ</span>
              {childrenList.length > 0 && (
                <span className="kds-sidebar__section-count kds-num">
                  {childrenList.length}
                </span>
              )}
            </div>

            {quickChildren.length > 0 ? (
              <nav className="kds-sidebar__children" aria-label="Truy cập nhanh hồ sơ trẻ">
                {quickChildren.map((child) => {
                  const hasUnread = (Number(child.unread_alerts_count) || 0) > 0;
                  return (
                    <NavLink
                      key={child.id}
                      to={`/children/${child.id}`}
                      onClick={onCloseMobile}
                      onMouseEnter={() => preloadRoute('/children/:id')}
                      onFocus={() => preloadRoute('/children/:id')}
                      className={({ isActive }) =>
                        `kds-sidebar__child ${isActive ? 'kds-sidebar__child--active' : ''}`.trim()
                      }
                    >
                      {({ isActive }) => (
                        <>
                          <Avatar
                            name={child.display_name}
                            seed={child.id || child.display_name}
                            size="xs"
                          />
                          <span className="kds-sidebar__child-name">{child.display_name}</span>
                          {hasUnread ? (
                            <span
                              className="kds-sidebar__child-dot kds-sidebar__child-dot--unread"
                              aria-hidden="true"
                            />
                          ) : isActive ? (
                            <span
                              className="kds-sidebar__child-dot kds-sidebar__child-dot--active"
                              aria-hidden="true"
                            />
                          ) : null}
                        </>
                      )}
                    </NavLink>
                  );
                })}

                {childrenList.length > 5 && (
                  <NavLink
                    to="/children"
                    onClick={onCloseMobile}
                    onMouseEnter={() => preloadRoute('/children')}
                    onFocus={() => preloadRoute('/children')}
                    className="kds-sidebar__child-more"
                  >
                    <span>Xem tất cả ({childrenList.length})</span>
                    <Icon name="chevron-right" size={13} />
                  </NavLink>
                )}
              </nav>
            ) : (
              <NavLink
                to="/children"
                onClick={onCloseMobile}
                onMouseEnter={() => preloadRoute('/children')}
                onFocus={() => preloadRoute('/children')}
                className="kds-sidebar__child-empty"
              >
                <Icon name="plus" size={14} />
                <span>Thêm hồ sơ trẻ</span>
              </NavLink>
            )}
          </div>
        </div>

        <div className="kds-sidebar__footer">
          <NavLink
            to="/settings"
            onClick={onCloseMobile}
            onMouseEnter={() => preloadRoute('/settings')}
            onFocus={() => preloadRoute('/settings')}
            title="Cài đặt tài khoản phụ huynh"
            className={({ isActive }) =>
              `kds-sidebar__user ${isActive ? 'kds-sidebar__user--active' : ''}`.trim()
            }
          >
            <Avatar name={parentName} seed={parentEmail || parentName} size="sm" />
            <div className="kds-sidebar__user-meta">
              <div className="kds-sidebar__user-name">{parentName}</div>
              {parentEmail && <div className="kds-sidebar__user-email">{parentEmail}</div>}
            </div>
            <Icon name="chevron-right" size={14} className="kds-sidebar__user-chevron" />
          </NavLink>

          <Button
            variant="danger-ghost"
            onClick={handleLogoutClick}
            className="kds-sidebar__logout"
          >
            <Icon name="log-out" size={15} />
            <span>Đăng xuất</span>
          </Button>
        </div>
      </aside>
    </>
  );
}
