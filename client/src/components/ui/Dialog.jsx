import { useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import '../../styles/components/dialog.css';
import { Button } from './Button.jsx';
import { Icon } from './Icon.jsx';

const EXIT_DURATION_MS = 140;

const FOCUSABLE_SELECTOR =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

const FORM_CONTROL_SELECTOR =
  'input:not([disabled]):not([type="checkbox"]):not([type="radio"]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled])';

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
  const onCloseRef = useRef(onClose);
  const busyRef = useRef(busy);
  const backdropMouseDownRef = useRef(false);
  const snapshotRef = useRef({ title, footer, children, size, tone });
  const [rendered, setRendered] = useState(open);

  if (open) {
    snapshotRef.current = { title, footer, children, size, tone };
    if (!rendered) {
      setRendered(true);
    }
  }

  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    busyRef.current = busy;
  }, [busy]);

  useEffect(() => {
    if (open || !rendered) return undefined;
    const timer = window.setTimeout(() => setRendered(false), EXIT_DURATION_MS);
    return () => window.clearTimeout(timer);
  }, [open, rendered]);

  useEffect(() => {
    if (!open) return undefined;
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
      const currentPad = Number.parseFloat(window.getComputedStyle(document.body).paddingRight) || 0;
      document.body.style.paddingRight = `${currentPad + scrollbarWidth}px`;
    }

    const container = dialogRef.current;
    const body = container?.querySelector('.kds-dialog__body');
    const firstFormControl = body?.querySelector(FORM_CONTROL_SELECTOR);
    if (firstFormControl) {
      firstFormControl.focus();
    } else {
      container?.focus();
    }

    const onKeyDown = (e) => {
      if (e.key === 'Escape') {
        if (e.defaultPrevented) return;
        if (!busyRef.current) onCloseRef.current?.();
        return;
      }
      if (e.key === 'Tab' && container) {
        const nodes = [...container.querySelectorAll(FOCUSABLE_SELECTOR)];
        if (nodes.length === 0) {
          e.preventDefault();
          container.focus();
          return;
        }
        const first = nodes[0];
        const last = nodes[nodes.length - 1];
        const active = document.activeElement;
        if (e.shiftKey) {
          if (active === first || active === container || !container.contains(active)) {
            e.preventDefault();
            last.focus();
          }
        } else if (active === last || !container.contains(active)) {
          e.preventDefault();
          first.focus();
        }
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      document.body.style.overflow = previousOverflow;
      document.body.style.paddingRight = previousPaddingRight;
      if (
        openedViaKeyboard &&
        previousFocus &&
        previousFocus.isConnected &&
        typeof previousFocus.focus === 'function'
      ) {
        previousFocus.focus();
      }
    };
  }, [open]);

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
          typeof document !== 'undefined' &&
          Boolean(
            document.querySelector(
              '.kds-select-menu__panel:not(.kds-select-menu__panel--closing), .kds-child-menu__panel:not(.kds-child-menu__panel--closing)'
            )
          );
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
