import { useEffect, useRef } from 'react';
import { useLocation } from 'react-router-dom';

export const FLOATING_MENU_CLOSE_MS = 120;

let lastPopoverDismissedAt = 0;

export function markPopoverDismissed() {
  lastPopoverDismissedAt = Date.now();
}

export function wasPopoverRecentlyDismissed(windowMs = 350) {
  if (!lastPopoverDismissedAt) return false;
  return Date.now() - lastPopoverDismissedAt <= windowMs;
}

function getVisibleViewportBounds() {
  const layoutVw =
    (typeof document !== 'undefined' && document.documentElement.clientWidth) ||
    (typeof window !== 'undefined' ? window.innerWidth : 1024);
  const layoutVh = typeof window !== 'undefined' ? window.innerHeight : 768;
  const vv = typeof window !== 'undefined' ? window.visualViewport : null;

  const offsetLeft = vv && Number.isFinite(vv.offsetLeft) ? vv.offsetLeft : 0;
  const offsetTop = vv && Number.isFinite(vv.offsetTop) ? vv.offsetTop : 0;
  const width = vv && Number.isFinite(vv.width) && vv.width > 0 ? vv.width : layoutVw;
  const height = vv && Number.isFinite(vv.height) && vv.height > 0 ? vv.height : layoutVh;

  return { offsetLeft, offsetTop, width, height };
}

export function isTriggerOutsideViewport(triggerEl) {
  if (!triggerEl || typeof triggerEl.getBoundingClientRect !== 'function') return false;
  const rect = triggerEl.getBoundingClientRect();
  if (rect.width === 0 && rect.height === 0 && rect.top === 0 && rect.bottom === 0) {
    return false;
  }
  const { offsetLeft, offsetTop, width, height } = getVisibleViewportBounds();
  return (
    rect.bottom <= offsetTop ||
    rect.top >= offsetTop + height ||
    rect.right <= offsetLeft ||
    rect.left >= offsetLeft + width
  );
}

export function computeFloatingMenuStyle(
  triggerEl,
  panelEl,
  {
    align = 'left',
    minWidth = 200,
    maxWidth = 360,
    preferredMaxHeight = 280,
    margin = 8,
    gap = 6,
  } = {}
) {
  const { offsetLeft: vvLeft, offsetTop: vvTop, width: vw, height: vh } = getVisibleViewportBounds();
  const bottomReserve = vw <= 640 && vh > 500 ? 56 : 0;
  const visibleBottom = vvTop + vh - bottomReserve;

  const rect = triggerEl
    ? triggerEl.getBoundingClientRect()
    : {
        left: vvLeft + margin,
        right: vvLeft + margin + minWidth,
        top: vvTop + margin,
        bottom: vvTop + margin + 44,
        width: minWidth,
        height: 44,
      };

  const maxAllowed = Math.max(160, vw - margin * 2);
  const widthCap = Math.min(Math.max(rect.width, maxWidth), maxAllowed);
  const width = Math.min(Math.max(rect.width, minWidth), widthCap);

  let left = align === 'right' ? rect.right - width : rect.left;
  left = Math.max(vvLeft + margin, Math.min(left, vvLeft + vw - margin - width));

  const spaceBelow = Math.max(0, visibleBottom - rect.bottom - gap - margin);
  const spaceAbove = Math.max(0, rect.top - vvTop - gap - margin);
  const measuredHeight = panelEl
    ? Math.max(Number(panelEl.offsetHeight) || 0, Number(panelEl.scrollHeight) || 0)
    : 0;
  const naturalHeight = measuredHeight > 0 ? measuredHeight : preferredMaxHeight;
  const flipUp = spaceBelow < Math.min(220, naturalHeight + 8) && spaceAbove > spaceBelow;

  if (flipUp) {
    const availableAbove = Math.max(80, spaceAbove);
    const maxHeight = Math.min(preferredMaxHeight, availableAbove);
    const estimatedHeight = measuredHeight > 0 ? Math.min(maxHeight, measuredHeight) : maxHeight;
    const minTop = vvTop + margin;
    const maxTop = Math.max(minTop, visibleBottom - margin - estimatedHeight);
    const rawTop = rect.top - gap - estimatedHeight;
    const top = Math.max(minTop, Math.min(rawTop, maxTop));

    return {
      placement: 'top',
      style: {
        position: 'fixed',
        left: `${Math.round(left)}px`,
        top: `${Math.round(top)}px`,
        width: `${Math.round(width)}px`,
        maxHeight: `${Math.round(maxHeight)}px`,
        transformOrigin: align === 'right' ? 'bottom right' : 'bottom left',
      },
    };
  }

  const usableHeight = Math.max(80, visibleBottom - vvTop - margin * 2);
  const maxHeight = Math.min(
    preferredMaxHeight,
    spaceBelow > 0 ? Math.max(80, spaceBelow) : usableHeight
  );
  const minTop = vvTop + margin;
  const maxTop = Math.max(minTop, visibleBottom - margin - maxHeight);
  const rawTop = rect.bottom + gap;
  const top = Math.max(minTop, Math.min(rawTop, maxTop));

  return {
    placement: 'bottom',
    style: {
      position: 'fixed',
      left: `${Math.round(left)}px`,
      top: `${Math.round(top)}px`,
      width: `${Math.round(width)}px`,
      maxHeight: `${Math.round(maxHeight)}px`,
      transformOrigin: align === 'right' ? 'top right' : 'top left',
    },
  };
}

export function areFloatingPositionsEqual(a, b) {
  if (a === b) return true;
  if (!a || !b || a.placement !== b.placement) return false;
  const sa = a.style || {};
  const sb = b.style || {};
  return (
    sa.position === sb.position &&
    sa.left === sb.left &&
    sa.top === sb.top &&
    sa.bottom === sb.bottom &&
    sa.width === sb.width &&
    sa.maxHeight === sb.maxHeight &&
    sa.transformOrigin === sb.transformOrigin
  );
}

export function RouteCloseWatcher({ onPathChange }) {
  const { pathname } = useLocation();
  const prevRef = useRef(pathname);

  useEffect(() => {
    if (prevRef.current !== pathname) {
      prevRef.current = pathname;
      onPathChange();
    }
  }, [pathname, onPathChange]);

  return null;
}
