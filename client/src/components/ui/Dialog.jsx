import { useEffect, useId, useRef } from 'react';
import '../../styles/components/dialog.css';
import { Button } from './Button.jsx';
import { Icon } from './Icon.jsx';

const FOCUSABLE_SELECTOR =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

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

  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    busyRef.current = busy;
  }, [busy]);

  useEffect(() => {
    if (!open) return undefined;
    const previousFocus = document.activeElement;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const container = dialogRef.current;
    const focusables = container?.querySelectorAll(FOCUSABLE_SELECTOR);
    if (focusables && focusables.length > 0) {
      focusables[0].focus();
    } else {
      container?.focus();
    }

    const onKeyDown = (e) => {
      if (e.key === 'Escape') {
        if (!busyRef.current) onCloseRef.current?.();
        return;
      }
      if (e.key === 'Tab' && container) {
        const nodes = [...container.querySelectorAll(FOCUSABLE_SELECTOR)];
        if (nodes.length === 0) return;
        const first = nodes[0];
        const last = nodes[nodes.length - 1];
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      document.body.style.overflow = previousOverflow;
      if (previousFocus && typeof previousFocus.focus === 'function') {
        previousFocus.focus();
      }
    };
  }, [open]);

  if (!open) return null;

  const dialogClasses = [
    'kds-dialog',
    size === 'sm' ? 'kds-dialog--sm' : '',
    tone === 'danger' ? 'kds-dialog--danger' : '',
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <div
      className="kds-dialog__backdrop"
      role="presentation"
      onMouseDown={(e) => {
        backdropMouseDownRef.current = e.target === e.currentTarget;
      }}
      onClick={(e) => {
        if (!busy && backdropMouseDownRef.current && e.target === e.currentTarget) {
          onClose?.();
        }
        backdropMouseDownRef.current = false;
      }}
    >
      <div
        ref={dialogRef}
        tabIndex={-1}
        className={dialogClasses}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
      >
        <header className="kds-dialog__header">
          <h2 id={titleId} className="kds-dialog__title">
            {title}
          </h2>
          <Button
            variant="ghost"
            iconOnly
            disabled={busy}
            onClick={() => !busy && onClose?.()}
            aria-label="Đóng hộp thoại"
            title="Đóng (Esc)"
          >
            <Icon name="x" size={16} />
          </Button>
        </header>
        <div className="kds-dialog__body">{children}</div>
        {footer && <footer className="kds-dialog__footer">{footer}</footer>}
      </div>
    </div>
  );
}
