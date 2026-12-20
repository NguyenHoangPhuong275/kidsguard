import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Link, useLocation } from 'react-router-dom';
import '../../styles/components/account-menu.css';
import { Avatar } from '../ui/Avatar.jsx';
import { Icon } from '../ui/Icon.jsx';
import { preloadRoute } from './navItems.js';

const CLOSE_DURATION_MS = 120;
const VIEWPORT_MARGIN = 12;
const PANEL_OFFSET = 8;
const ESTIMATED_PANEL_HEIGHT = 188;

export function AccountMenu({ parent, onLogout }) {
  const location = useLocation();
  const menuId = useId();
  const triggerRef = useRef(null);
  const panelRef = useRef(null);
  const itemRefs = useRef([]);
  const pendingFocusIndexRef = useRef(null);
  const openedViaKeyboardRef = useRef(false);

  const [open, setOpen] = useState(false);
  const [rendered, setRendered] = useState(false);
  const [panelPos, setPanelPos] = useState(null);

  const parentName = parent?.name || 'Phụ huynh';
  const parentEmail = parent?.email || '';

  const computePanelPosition = useCallback(() => {
    const trigger = triggerRef.current;
    if (!trigger || typeof window === 'undefined') return null;

    const rect = trigger.getBoundingClientRect();
    const viewportW = document.documentElement.clientWidth || window.innerWidth || 1024;
    const viewportH = window.innerHeight || document.documentElement.clientHeight || 768;

    const width = Math.min(276, Math.max(236, viewportW - VIEWPORT_MARGIN * 2));
    const measuredHeight = panelRef.current?.offsetHeight || ESTIMATED_PANEL_HEIGHT;

    let left = rect.right - width;
    left = Math.max(VIEWPORT_MARGIN, Math.min(left, viewportW - width - VIEWPORT_MARGIN));

    let top = rect.bottom + PANEL_OFFSET;
    let originY = 'top';
    if (
      top + measuredHeight > viewportH - VIEWPORT_MARGIN &&
      rect.top - PANEL_OFFSET - measuredHeight >= VIEWPORT_MARGIN
    ) {
      top = Math.max(VIEWPORT_MARGIN, rect.top - measuredHeight - PANEL_OFFSET);
      originY = 'bottom';
    }

    return {
      top: Math.round(top),
      left: Math.round(left),
      width: Math.round(width),
      transformOrigin: `${originY} right`,
    };
  }, []);

  const openMenu = useCallback(
    (focusIndex = null, viaKeyboard = false) => {
      openedViaKeyboardRef.current = viaKeyboard;
      pendingFocusIndexRef.current = focusIndex;
      setPanelPos(computePanelPosition());
      setRendered(true);
      setOpen(true);
    },
    [computePanelPosition]
  );

  const closeMenu = useCallback(({ restoreFocus = false, blurTrigger = false } = {}) => {
    setOpen(false);
    if (restoreFocus) {
      triggerRef.current?.focus();
    } else if (blurTrigger) {
      triggerRef.current?.blur();
    }
  }, []);

  // Close on route change
  useEffect(() => {
    setOpen(false);
  }, [location.pathname]);

  // Unmount panel after exit transition completes
  useEffect(() => {
    if (open || !rendered) return undefined;
    const timer = window.setTimeout(() => setRendered(false), CLOSE_DURATION_MS);
    return () => window.clearTimeout(timer);
  }, [open, rendered]);

  // Keep closing panel strictly non-interactive via inert (Bug #12)
  useEffect(() => {
    const panel = panelRef.current;
    if (!panel) return;
    panel.inert = !open;
  }, [open, rendered]);

  // Re-measure fixed coordinates once portal mounts
  useLayoutEffect(() => {
    if (!open || !rendered) return;
    const nextPos = computePanelPosition();
    if (!nextPos) return;
    setPanelPos((prev) =>
      prev &&
      prev.top === nextPos.top &&
      prev.left === nextPos.left &&
      prev.width === nextPos.width &&
      prev.transformOrigin === nextPos.transformOrigin
        ? prev
        : nextPos
    );
  }, [open, rendered, computePanelPosition]);

  // Outside pointer, capture-phase Escape, resize & external scroll close (Bugs #3, #4, #12)
  useEffect(() => {
    if (!open) return undefined;

    if (typeof pendingFocusIndexRef.current === 'number') {
      const idx = pendingFocusIndexRef.current;
      pendingFocusIndexRef.current = null;
      const target = itemRefs.current[idx];
      if (target && typeof target.focus === 'function') {
        target.focus();
      }
    }

    const handleOutsidePointer = (event) => {
      const target = event.target;
      if (triggerRef.current?.contains(target)) return;
      if (panelRef.current?.contains(target)) return;
      closeMenu({ restoreFocus: false, blurTrigger: true });
    };

    const handleCaptureKeyDown = (event) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        event.stopImmediatePropagation();
        const focusInsidePanel = Boolean(
          panelRef.current && panelRef.current.contains(document.activeElement)
        );
        const shouldRestore = openedViaKeyboardRef.current || focusInsidePanel;
        closeMenu({
          restoreFocus: shouldRestore,
          blurTrigger: !shouldRestore,
        });
      }
    };

    const handleResize = () => {
      closeMenu({ restoreFocus: false, blurTrigger: false });
    };

    const handleScroll = (event) => {
      if (panelRef.current && panelRef.current.contains(event.target)) return;
      closeMenu({ restoreFocus: false, blurTrigger: false });
    };

    document.addEventListener('mousedown', handleOutsidePointer);
    document.addEventListener('touchstart', handleOutsidePointer, { passive: true });
    document.addEventListener('keydown', handleCaptureKeyDown, true);
    window.addEventListener('resize', handleResize);
    window.addEventListener('scroll', handleScroll, true);

    return () => {
      document.removeEventListener('mousedown', handleOutsidePointer);
      document.removeEventListener('touchstart', handleOutsidePointer);
      document.removeEventListener('keydown', handleCaptureKeyDown, true);
      window.removeEventListener('resize', handleResize);
      window.removeEventListener('scroll', handleScroll, true);
    };
  }, [open, closeMenu]);

  const handleTriggerKeyDown = (event) => {
    if (event.key === 'Enter' || event.key === ' ' || event.key === 'ArrowDown') {
      event.preventDefault();
      if (!open) openMenu(0, true);
      else itemRefs.current[0]?.focus();
      return;
    }

    if (event.key === 'ArrowUp') {
      event.preventDefault();
      if (!open) openMenu(1, true);
      else itemRefs.current[1]?.focus();
      return;
    }

    if (event.key === 'Tab' && open) {
      closeMenu({ restoreFocus: false, blurTrigger: false });
    }
  };

  const handleMenuKeyDown = (event) => {
    const items = itemRefs.current.filter(Boolean);
    if (items.length === 0) return;
    const currentIdx = items.indexOf(document.activeElement);

    if (event.key === 'ArrowDown') {
      event.preventDefault();
      const nextIdx = currentIdx < 0 ? 0 : (currentIdx + 1) % items.length;
      items[nextIdx]?.focus();
      return;
    }

    if (event.key === 'ArrowUp') {
      event.preventDefault();
      const prevIdx = currentIdx <= 0 ? items.length - 1 : currentIdx - 1;
      items[prevIdx]?.focus();
      return;
    }

    if (event.key === 'Home') {
      event.preventDefault();
      items[0]?.focus();
      return;
    }

    if (event.key === 'End') {
      event.preventDefault();
      items[items.length - 1]?.focus();
      return;
    }

    if (event.key === 'Tab') {
      closeMenu({ restoreFocus: false, blurTrigger: false });
    }
  };

  const handleChromeMouseDown = (event) => {
    if (!event.target.closest('[role="menuitem"]')) {
      event.preventDefault();
    }
  };

  const isClosing = !open && rendered;

  const panelNode = rendered ? (
    <div
      ref={panelRef}
      id={open ? menuId : undefined}
      role={open ? 'menu' : undefined}
      aria-label={open ? 'Tài khoản phụ huynh' : undefined}
      aria-hidden={!open || undefined}
      className={`kds-account-menu__panel ${isClosing ? 'kds-account-menu__panel--closing' : ''}`.trim()}
      style={
        panelPos
          ? {
              top: `${panelPos.top}px`,
              left: `${panelPos.left}px`,
              width: `${panelPos.width}px`,
              transformOrigin: panelPos.transformOrigin,
            }
          : undefined
      }
      onMouseDown={handleChromeMouseDown}
      onKeyDown={handleMenuKeyDown}
    >
      <div
        className="kds-account-menu__head"
        onMouseDown={(event) => event.preventDefault()}
      >
        <Avatar name={parentName} seed={parentEmail || parentName} size="sm" />
        <div className="kds-account-menu__head-meta">
          <div className="kds-account-menu__head-name">{parentName}</div>
          {parentEmail && <div className="kds-account-menu__head-email">{parentEmail}</div>}
        </div>
      </div>

      <div
        className="kds-account-menu__divider"
        role="separator"
        onMouseDown={(event) => event.preventDefault()}
      />

      <Link
        ref={(el) => {
          itemRefs.current[0] = el;
        }}
        to="/settings"
        role="menuitem"
        className="kds-account-menu__item"
        onMouseEnter={() => preloadRoute('/settings')}
        onFocus={() => preloadRoute('/settings')}
        onClick={() => closeMenu({ restoreFocus: false, blurTrigger: true })}
      >
        <Icon name="settings" size={15} className="kds-account-menu__item-icon" />
        <span>Cài đặt tài khoản</span>
      </Link>

      <div
        className="kds-account-menu__divider"
        role="separator"
        onMouseDown={(event) => event.preventDefault()}
      />

      <button
        ref={(el) => {
          itemRefs.current[1] = el;
        }}
        type="button"
        role="menuitem"
        className="kds-account-menu__item kds-account-menu__item--danger"
        onClick={() => {
          closeMenu({ restoreFocus: false, blurTrigger: true });
          onLogout?.();
        }}
      >
        <Icon name="log-out" size={15} className="kds-account-menu__item-icon" />
        <span>Đăng xuất</span>
      </button>
    </div>
  ) : null;

  return (
    <div className={`kds-account-menu ${open ? 'kds-account-menu--open' : ''}`.trim()}>
      <button
        ref={triggerRef}
        type="button"
        className={`kds-account-menu__trigger ${open ? 'kds-account-menu__trigger--open' : ''}`.trim()}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        aria-label="Tài khoản phụ huynh"
        onMouseEnter={() => preloadRoute('/settings')}
        onFocus={() => preloadRoute('/settings')}
        onMouseDown={() => {
          openedViaKeyboardRef.current = false;
        }}
        onClick={() => {
          if (open) {
            closeMenu({
              restoreFocus: false,
              blurTrigger: !openedViaKeyboardRef.current,
            });
          } else {
            openMenu(null, false);
          }
        }}
        onKeyDown={handleTriggerKeyDown}
      >
        <Avatar name={parentName} seed={parentEmail || parentName} size="xs" />
        <span className="kds-account-menu__name">{parentName}</span>
        <Icon
          name="chevron-down"
          size={14}
          className={`kds-account-menu__chevron ${open ? 'kds-account-menu__chevron--open' : ''}`.trim()}
        />
      </button>

      {panelNode &&
        (typeof document !== 'undefined' ? createPortal(panelNode, document.body) : panelNode)}
    </div>
  );
}
