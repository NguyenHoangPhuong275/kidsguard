import { useEffect, useRef } from 'react';
import { useLocation } from 'react-router-dom';

export const FLOATING_MENU_CLOSE_MS = 120;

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
  const vw =
    (typeof document !== 'undefined' && document.documentElement.clientWidth) ||
    (typeof window !== 'undefined' ? window.innerWidth : 1024);
  const vh = typeof window !== 'undefined' ? window.innerHeight : 768;

  const rect = triggerEl
    ? triggerEl.getBoundingClientRect()
    : {
        left: margin,
        right: margin + minWidth,
        top: margin,
        bottom: margin + 44,
        width: minWidth,
        height: 44,
      };

  const maxAllowed = Math.max(160, vw - margin * 2);
  const widthCap = Math.min(Math.max(rect.width, maxWidth), maxAllowed);
  const width = Math.min(Math.max(rect.width, minWidth), widthCap);

  let left = align === 'right' ? rect.right - width : rect.left;
  left = Math.max(margin, Math.min(left, vw - margin - width));

  const spaceBelow = Math.max(0, vh - rect.bottom - gap - margin);
  const spaceAbove = Math.max(0, rect.top - gap - margin);
  const naturalHeight = panelEl ? panelEl.scrollHeight : preferredMaxHeight;
  const flipUp = spaceBelow < Math.min(220, naturalHeight + 8) && spaceAbove > spaceBelow;

  if (flipUp) {
    const maxHeight = Math.max(120, Math.min(preferredMaxHeight, spaceAbove));
    return {
      placement: 'top',
      style: {
        position: 'fixed',
        left: `${Math.round(left)}px`,
        bottom: `${Math.round(vh - rect.top + gap)}px`,
        width: `${Math.round(width)}px`,
        maxHeight: `${Math.round(maxHeight)}px`,
        transformOrigin: align === 'right' ? 'bottom right' : 'bottom left',
      },
    };
  }

  const maxHeight = Math.max(
    120,
    Math.min(preferredMaxHeight, spaceBelow > 0 ? spaceBelow : preferredMaxHeight)
  );
  return {
    placement: 'bottom',
    style: {
      position: 'fixed',
      left: `${Math.round(left)}px`,
      top: `${Math.round(rect.bottom + gap)}px`,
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
