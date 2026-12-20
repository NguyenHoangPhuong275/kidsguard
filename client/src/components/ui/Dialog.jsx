import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useFocusTrapAndScrollLock } from '../../hooks/useFocusTrapAndScrollLock.js';
import '../../styles/components/dialog.css';
import { Button } from './Button.jsx';
import { Icon } from './Icon.jsx';
import { wasPopoverRecentlyDismissed } from './floatingMenu.js';

const EXIT_DURATION_MS = 140;
const SWIPE_CLOSE_THRESHOLD_PX = 72;

const FORM_CONTROL_SELECTOR =
  'input:not([disabled]):not([type="checkbox"]):not([type="radio"]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled])';

const ANY_POPOVER_SELECTOR =
  '[data-kds-popover="true"], .kds-select-menu__panel, .kds-child-menu__panel, .kds-account-menu__panel';

function hasActiveOrRecentPopover() {
  if (wasPopoverRecentlyDismissed(350)) return true;
  return typeof document !== 'undefined' && Boolean(document.querySelector(ANY_POPOVER_SELECTOR));
}

export function Dialog({
  open,
  title,
  onClose,
  busy = false,
  size = 'md',
  tone = 'default',
  footer,
  children,
}) {
  const titleId = useId();
  const dialogRef = useRef(null);
  const bodyRef = useRef(null);
  const canEscapeRef = useRef(!busy);
  const backdropMouseDownRef = useRef(false);
  const swipeStartYRef = useRef(null);
  const swipeDeltaRef = useRef(0);
  const snapshotRef = useRef({ title, footer, children, size, tone });
  const [rendered, setRendered] = useState(open);

  if (open && !rendered) {
    setRendered(true);
  }

  useLayoutEffect(() => {
    canEscapeRef.current = !busy;
  }, [busy]);

  useLayoutEffect(() => {
    if (open) {
      snapshotRef.current = { title, footer, children, size, tone };
    }
  }, [open, title, footer, children, size, tone]);

  useEffect(() => {
    if (open || !rendered) return undefined;
    const timer = window.setTimeout(() => setRendered(false), EXIT_DURATION_MS);
    return () => window.clearTimeout(timer);
  }, [open, rendered]);

  useEffect(() => {
    if (!open || typeof window === 'undefined' || typeof document === 'undefined') {
      return undefined;
    }
    const root = document.documentElement;
    const vv = window.visualViewport;
    const syncViewportHeight = () => {
      const h = vv && Number.isFinite(vv.height) && vv.height > 0 ? vv.height : window.innerHeight;
      if (h > 0) {
        root.style.setProperty('--kds-vvh', `${Math.round(h)}px`);
      }
    };

    syncViewportHeight();
    vv?.addEventListener('resize', syncViewportHeight);
    window.addEventListener('resize', syncViewportHeight);
    return () => {
      vv?.removeEventListener('resize', syncViewportHeight);
      window.removeEventListener('resize', syncViewportHeight);
      root.style.removeProperty('--kds-vvh');
    };
  }, [open]);

  const getInitialFocus = useCallback((container) => {
    const isCoarsePointer =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(pointer: coarse)').matches;
    if (isCoarsePointer) {
      return container;
    }
    const body = container?.querySelector('.kds-dialog__body');
    return body?.querySelector(FORM_CONTROL_SELECTOR) || container;
  }, []);

  useFocusTrapAndScrollLock({
    active: open,
    containerRef: dialogRef,
    onEscape: onClose,
    canEscapeRef,
    getInitialFocus,
  });

  const handleHeaderTouchStart = useCallback(
    (e) => {
      if (!open || busy || e.touches.length !== 1) return;
      if (bodyRef.current && bodyRef.current.scrollTop > 0) return;
      swipeStartYRef.current = e.touches[0].clientY;
      swipeDeltaRef.current = 0;
    },
    [open, busy]
  );

  const handleHeaderTouchMove = useCallback(
    (e) => {
      if (swipeStartYRef.current === null || !open || busy || e.touches.length !== 1) return;
      const delta = e.touches[0].clientY - swipeStartYRef.current;
      if (delta > 0) {
        swipeDeltaRef.current = delta;
        if (dialogRef.current) {
          dialogRef.current.style.transition = 'none';
          dialogRef.current.style.transform = `translateY(${Math.min(delta, 180)}px)`;
        }
      } else {
        swipeDeltaRef.current = 0;
        if (dialogRef.current) {
          dialogRef.current.style.transform = '';
        }
      }
    },
    [open, busy]
  );

  const handleHeaderTouchEnd = useCallback(
    (e) => {
      if (swipeStartYRef.current === null) return;
      const delta = swipeDeltaRef.current;
      swipeStartYRef.current = null;
      swipeDeltaRef.current = 0;
      if (dialogRef.current) {
        dialogRef.current.style.transition = '';
        dialogRef.current.style.transform = '';
      }
      if (e.type === 'touchend' && open && !busy && delta >= SWIPE_CLOSE_THRESHOLD_PX) {
        onClose?.();
      }
    },
    [open, busy, onClose]
  );

  if (!open && !rendered) return null;

  const isClosing = !open && rendered;
  const view = open ? { title, footer, children, size, tone } : snapshotRef.current;

  const backdropClasses = isClosing
    ? 'kds-dialog__backdrop kds-dialog__backdrop--closing'
    : 'kds-dialog__backdrop';
  const dialogClasses = [
    'kds-dialog',
    view.size === 'sm' ? 'kds-dialog--sm' : '',
    view.tone === 'danger' ? 'kds-dialog--danger' : '',
    isClosing ? 'kds-dialog--closing' : '',
  ]
    .filter(Boolean)
    .join(' ');

  const content = (
    <div
      className={backdropClasses}
      role="presentation"
      aria-hidden={isClosing || undefined}
      inert={isClosing}
      onPointerDown={(e) => {
        backdropMouseDownRef.current =
          open && !hasActiveOrRecentPopover() && e.target === e.currentTarget;
      }}
      onMouseDown={(e) => {
        backdropMouseDownRef.current =
          open && !hasActiveOrRecentPopover() && e.target === e.currentTarget;
      }}
      onClick={(e) => {
        if (
          open &&
          !busy &&
          backdropMouseDownRef.current &&
          !hasActiveOrRecentPopover() &&
          e.target === e.currentTarget
        ) {
          onClose?.();
        }
        backdropMouseDownRef.current = false;
      }}
    >
      <div
        ref={dialogRef}
        tabIndex={-1}
        className={dialogClasses}
        role={open ? 'dialog' : undefined}
        aria-modal={open ? 'true' : undefined}
        aria-hidden={!open || undefined}
        aria-labelledby={open ? titleId : undefined}
      >
        <div
          className="kds-dialog__sheet-handle"
          aria-hidden="true"
          onTouchStart={handleHeaderTouchStart}
          onTouchMove={handleHeaderTouchMove}
          onTouchEnd={handleHeaderTouchEnd}
          onTouchCancel={handleHeaderTouchEnd}
        />
        <header
          className="kds-dialog__header"
          onTouchStart={handleHeaderTouchStart}
          onTouchMove={handleHeaderTouchMove}
          onTouchEnd={handleHeaderTouchEnd}
          onTouchCancel={handleHeaderTouchEnd}
        >
          <h2 id={titleId} className="kds-dialog__title">
            {view.title}
          </h2>
          <Button
            variant="ghost"
            iconOnly
            disabled={busy}
            onClick={() => open && !busy && onClose?.()}
            aria-label="Đóng hộp thoại"
            title="Đóng (Esc)"
          >
            <Icon name="x" size={16} />
          </Button>
        </header>
        <div ref={bodyRef} className="kds-dialog__body">
          {view.children}
        </div>
        {view.footer && <footer className="kds-dialog__footer">{view.footer}</footer>}
      </div>
    </div>
  );

  return typeof document !== 'undefined' ? createPortal(content, document.body) : content;
}
