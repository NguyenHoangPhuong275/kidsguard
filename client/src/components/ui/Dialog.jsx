import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useFocusTrapAndScrollLock } from '../../hooks/useFocusTrapAndScrollLock.js';
import '../../styles/components/dialog.css';
import { Button } from './Button.jsx';
import { Icon } from './Icon.jsx';

const EXIT_DURATION_MS = 140;

const FORM_CONTROL_SELECTOR =
  'input:not([disabled]):not([type="checkbox"]):not([type="radio"]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled])';

const OPEN_POPOVER_SELECTOR =
  '.kds-select-menu__panel:not(.kds-select-menu__panel--closing), .kds-child-menu__panel:not(.kds-child-menu__panel--closing), .kds-account-menu__panel:not(.kds-account-menu__panel--closing)';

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
  const canEscapeRef = useRef(!busy);
  const backdropMouseDownRef = useRef(false);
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

  const getInitialFocus = useCallback((container) => {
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
      onMouseDown={(e) => {
        const hasOpenPopover =
          typeof document !== 'undefined' && Boolean(document.querySelector(OPEN_POPOVER_SELECTOR));
        backdropMouseDownRef.current = open && !hasOpenPopover && e.target === e.currentTarget;
      }}
      onClick={(e) => {
        if (open && !busy && backdropMouseDownRef.current && e.target === e.currentTarget) {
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
        <header className="kds-dialog__header">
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
        <div className="kds-dialog__body">{view.children}</div>
        {view.footer && <footer className="kds-dialog__footer">{view.footer}</footer>}
      </div>
    </div>
  );

  return typeof document !== 'undefined' ? createPortal(content, document.body) : content;
}
