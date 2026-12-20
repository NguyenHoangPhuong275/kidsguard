import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import '../../styles/components/toast.css';
import { Icon } from './Icon.jsx';

const DEFAULT_DURATION_MS = 3200;
const EXIT_DURATION_MS = 140;
const MAX_VISIBLE_TOASTS = 3;

const TONE_ICONS = {
  success: 'check-circle',
  info: 'info',
  warn: 'alert-triangle',
  error: 'alert-octagon',
  danger: 'alert-octagon',
};

const ToastContext = createContext({
  showToast: () => {},
  dismissToast: () => {},
});

export function ToastProvider({ children }) {
  const [toasts, setToasts] = useState([]);
  const idCounterRef = useRef(0);
  const timersRef = useRef(new Map());

  const clearTimersFor = useCallback((id) => {
    const entry = timersRef.current.get(id);
    if (!entry) return;
    if (entry.autoTimer) window.clearTimeout(entry.autoTimer);
    if (entry.exitTimer) window.clearTimeout(entry.exitTimer);
    timersRef.current.delete(id);
  }, []);

  const dismissToast = useCallback(
    (id) => {
      const existing = timersRef.current.get(id) || {};
      if (existing.autoTimer) {
        window.clearTimeout(existing.autoTimer);
        existing.autoTimer = null;
      }
      if (existing.exitTimer) return;

      setToasts((prev) =>
        prev.map((item) => (item.id === id ? { ...item, closing: true } : item))
      );

      existing.exitTimer = window.setTimeout(() => {
        timersRef.current.delete(id);
        setToasts((prev) => prev.filter((item) => item.id !== id));
      }, EXIT_DURATION_MS);

      timersRef.current.set(id, existing);
    },
    []
  );

  const showToast = useCallback(
    (message, tone = 'success') => {
      const text = typeof message === 'string' ? message.trim() : '';
      if (!text) return;

      const normalizedTone =
        tone === 'danger' || tone === 'error'
          ? 'danger'
          : tone === 'warn' || tone === 'info'
            ? tone
            : 'success';

      idCounterRef.current += 1;
      const id = idCounterRef.current;

      setToasts((prev) => {
        const next = [...prev, { id, message: text, tone: normalizedTone, closing: false }];
        if (next.length > MAX_VISIBLE_TOASTS) {
          const overflow = next.slice(0, next.length - MAX_VISIBLE_TOASTS);
          for (const stale of overflow) {
            clearTimersFor(stale.id);
          }
          return next.slice(-MAX_VISIBLE_TOASTS);
        }
        return next;
      });

      const autoTimer = window.setTimeout(() => {
        dismissToast(id);
      }, DEFAULT_DURATION_MS);

      timersRef.current.set(id, { autoTimer, exitTimer: null });
    },
    [clearTimersFor, dismissToast]
  );

  useEffect(() => {
    const map = timersRef.current;
    return () => {
      for (const entry of map.values()) {
        if (entry.autoTimer) window.clearTimeout(entry.autoTimer);
        if (entry.exitTimer) window.clearTimeout(entry.exitTimer);
      }
      map.clear();
    };
  }, []);

  const contextValue = useMemo(
    () => ({ showToast, dismissToast }),
    [showToast, dismissToast]
  );

  const stackNode = (
    <div className="kds-toast-stack" aria-live="polite" aria-atomic="false">
      {toasts.map((item) => (
        <div
          key={item.id}
          role="status"
          aria-live="polite"
          className={[
            'kds-toast',
            `kds-toast--${item.tone}`,
            item.closing ? 'kds-toast--closing' : '',
          ]
            .filter(Boolean)
            .join(' ')}
        >
          <span className="kds-toast__icon" aria-hidden="true">
            <Icon name={TONE_ICONS[item.tone] || 'check-circle'} size={15} />
          </span>
          <span className="kds-toast__message">{item.message}</span>
          <button
            type="button"
            className="kds-toast__close"
            onClick={() => dismissToast(item.id)}
            aria-label="Đóng thông báo"
          >
            <Icon name="x" size={14} />
          </button>
        </div>
      ))}
    </div>
  );

  return (
    <ToastContext.Provider value={contextValue}>
      {children}
      {typeof document !== 'undefined' ? createPortal(stackNode, document.body) : null}
    </ToastContext.Provider>
  );
}

export function useToast() {
  return useContext(ToastContext);
}
