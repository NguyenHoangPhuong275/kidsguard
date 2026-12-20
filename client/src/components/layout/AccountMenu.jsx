import { useCallback, useEffect, useId, useRef } from 'react';
import { createPortal } from 'react-dom';
import { Link, useInRouterContext } from 'react-router-dom';
import { useFloatingPopover } from '../../hooks/useFloatingPopover.js';
import '../../styles/components/menu-base.css';
import '../../styles/components/account-menu.css';
import { Avatar } from '../ui/Avatar.jsx';
import { Icon } from '../ui/Icon.jsx';
import { RouteCloseWatcher } from '../ui/floatingMenu.js';
import { preloadRoute } from './navItems.js';

export function AccountMenu({ parent, onLogout }) {
  const menuId = useId();
  const inRouter = useInRouterContext();
  const itemRefs = useRef([]);
  const pendingFocusTargetRef = useRef(null);

  const parentName = parent?.name || 'Phụ huynh';
  const parentEmail = parent?.email || '';

  const {
    rootRef,
    triggerRef,
    panelRef,
    open,
    rendered,
    isClosing,
    floating,
    openPopover,
    closePopover,
    handleRouteClose,
    handleTriggerMouseDown,
    consumeTriggerClickViaMouse,
  } = useFloatingPopover({
    align: 'right',
    minWidth: 236,
    maxWidth: 276,
    preferredMaxHeight: 280,
    margin: 12,
    gap: 8,
  });

  const openMenu = useCallback(
    (focusTarget = null, viaKeyboard = false) => {
      pendingFocusTargetRef.current = focusTarget;
      openPopover({ viaKeyboard });
    },
    [openPopover]
  );

  useEffect(() => {
    if (!open || !pendingFocusTargetRef.current) return;
    const target = pendingFocusTargetRef.current;
    pendingFocusTargetRef.current = null;

    const items = itemRefs.current.filter(Boolean);
    if (items.length === 0) return;
    const node = target === 'last' ? items[items.length - 1] : items[0];
    if (node && typeof node.focus === 'function') {
      node.focus();
    }
  }, [open]);

  const handleTriggerKeyDown = (event) => {
    if (event.key === 'Enter' || event.key === ' ' || event.key === 'ArrowDown') {
      event.preventDefault();
      if (!open) {
        openMenu('first', true);
      } else {
        const items = itemRefs.current.filter(Boolean);
        items[0]?.focus();
      }
      return;
    }

    if (event.key === 'ArrowUp') {
      event.preventDefault();
      if (!open) {
        openMenu('last', true);
      } else {
        const items = itemRefs.current.filter(Boolean);
        items[items.length - 1]?.focus();
      }
      return;
    }

    if (event.key === 'Tab' && open) {
      closePopover({ restoreFocus: false, blurTrigger: false });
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
      closePopover({ restoreFocus: false, blurTrigger: false });
    }
  };

  const handleChromeMouseDown = (event) => {
    if (!event.target.closest('[role="menuitem"]')) {
      event.preventDefault();
    }
  };

  const panelClasses = [
    'kds-account-menu__panel',
    floating.placement === 'top' ? 'kds-account-menu__panel--top' : '',
    isClosing ? 'kds-account-menu__panel--closing' : '',
  ]
    .filter(Boolean)
    .join(' ');

  const panelNode = rendered ? (
    <div
      ref={panelRef}
      id={open ? menuId : undefined}
      data-kds-popover="true"
      role={open ? 'menu' : undefined}
      aria-label={open ? 'Tài khoản phụ huynh' : undefined}
      aria-hidden={isClosing || undefined}
      inert={isClosing}
      className={panelClasses}
      style={floating.style}
      onMouseDown={handleChromeMouseDown}
      onKeyDown={handleMenuKeyDown}
    >
      <div className="kds-account-menu__head">
        <Avatar name={parentName} seed={parentEmail || parentName} size="sm" />
        <div className="kds-account-menu__head-meta">
          <div className="kds-account-menu__head-name">{parentName}</div>
          {parentEmail && <div className="kds-account-menu__head-email">{parentEmail}</div>}
        </div>
      </div>

      <div className="kds-account-menu__divider" role="separator" />

      <Link
        ref={(el) => {
          itemRefs.current[0] = el;
        }}
        to="/settings"
        role="menuitem"
        className="kds-account-menu__item"
        onMouseEnter={() => preloadRoute('/settings')}
        onFocus={() => preloadRoute('/settings')}
        onClick={() => closePopover({ restoreFocus: false, blurTrigger: true })}
      >
        <Icon name="settings" size={15} className="kds-account-menu__item-icon" />
        <span>Cài đặt tài khoản</span>
      </Link>

      <div className="kds-account-menu__divider" role="separator" />

      <button
        ref={(el) => {
          itemRefs.current[1] = el;
        }}
        type="button"
        role="menuitem"
        className="kds-account-menu__item kds-account-menu__item--danger"
        onClick={() => {
          closePopover({ restoreFocus: false, blurTrigger: true });
          onLogout?.();
        }}
      >
        <Icon name="log-out" size={15} className="kds-account-menu__item-icon" />
        <span>Đăng xuất</span>
      </button>
    </div>
  ) : null;

  return (
    <div ref={rootRef} className="kds-account-menu">
      {inRouter && open && <RouteCloseWatcher onPathChange={handleRouteClose} />}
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
        onMouseDown={handleTriggerMouseDown}
        onClick={() => {
          const viaMouse = consumeTriggerClickViaMouse();
          if (open) {
            closePopover({ viaMouse });
          } else {
            openMenu(viaMouse ? null : 'first', !viaMouse);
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
