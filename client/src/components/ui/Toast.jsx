import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import '../../styles/components/toast.css';
import { Icon } from './Icon.jsx';

const DEFAULT_DURATION_MS = 3200;
const DANGER_DURATION_MS = 5000;
const MIN_RESUME_DURATION_MS = 400;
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

  const dismissToast = useCallback((id) => {
    if (!timersRef.current.has(id)) return;
    const existing = timersRef.current.get(id);
    if (existing.exitTimer) return;
    if (existing.autoTimer) {
      window.clearTimeout(existing.autoTimer);
      existing.autoTimer = null;
    }

    setToasts((prev) =>
      prev.map((item) => (item.id === id ? { ...item, closing: true } : item))
    );

    existing.exitTimer = window.setTimeout(() => {
      timersRef.current.delete(id);
      setToasts((prev) => prev.filter((item) => item.id !== id));
    }, EXIT_DURATION_MS);
  }, []);

  const pauseToast = useCallback((id) => {
    const entry = timersRef.current.get(id);
    if (!entry || entry.exitTimer || entry.paused) return;
    if (entry.autoTimer) {
      window.clearTimeout(entry.autoTimer);
      entry.autoTimer = null;
    }
    const elapsed = Date.now() - entry.startedAt;
    entry.remainingMs = Math.max(MIN_RESUME_DURATION_MS, entry.remainingMs - elapsed);
    entry.paused = true;
  }, []);

  const resumeToast = useCallback(
    (id) => {
      const entry = timersRef.current.get(id);
      if (!entry || entry.exitTimer || !entry.paused) return;
      entry.paused = false;
      entry.startedAt = Date.now();
      entry.autoTimer = window.setTimeout(() => {
        dismissToast(id);
      }, entry.remainingMs);
    },
    [dismissToast]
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
      const durationMs =
        normalizedTone === 'danger' ? DANGER_DURATION_MS : DEFAULT_DURATION_MS;

      const autoTimer = window.setTimeout(() => {
        dismissToast(id);
      }, durationMs);
      timersRef.current.set(id, {
        autoTimer,
        exitTimer: null,
        startedAt: Date.now(),
        remainingMs: durationMs,
        paused: false,
      });

      setToasts((prev) => {
        const next = [...prev, { id, message: text, tone: normalizedTone, closing: false }];
        return next.length > MAX_VISIBLE_TOASTS ? next.slice(-MAX_VISIBLE_TOASTS) : next;
      });
    },
    [dismissToast]
  );

  useEffect(() => {
    const activeIds = new Set(toasts.map((item) => item.id));
    for (const id of Array.from(timersRef.current.keys())) {
      if (!activeIds.has(id)) {
        clearTimersFor(id);
      }
    }
  }, [toasts, clearTimersFor]);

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
    <div className="kds-toast-stack">
      {toasts.map((item) => (
        <div
          key={item.id}
          role="status"
          aria-live="polite"
          aria-atomic="true"
          className={[
            'kds-toast',
            `kds-toast--${item.tone}`,
            item.closing ? 'kds-toast--closing' : '',
          ]
            .filter(Boolean)
            .join(' ')}
          onMouseEnter={() => pauseToast(item.id)}
          onMouseLeave={() => resumeToast(item.id)}
          onFocus={() => pauseToast(item.id)}
          onBlur={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget)) {
              resumeToast(item.id);
            }
          }}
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
