import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  areFloatingPositionsEqual,
  computeFloatingMenuStyle,
  FLOATING_MENU_CLOSE_MS,
  isTriggerOutsideViewport,
  markPopoverDismissed,
} from '../components/ui/floatingMenu.js';

export function useFloatingPopover({
  disabled = false,
  align = 'left',
  minWidth = 200,
  maxWidth = 360,
  preferredMaxHeight = 280,
  margin = 8,
  gap = 6,
  repositionDep = 0,
  onAfterClose,
} = {}) {
  const rootRef = useRef(null);
  const triggerRef = useRef(null);
  const panelRef = useRef(null);
  const openedViaKeyboardRef = useRef(false);
  const pointerDownRef = useRef(false);
  const onAfterCloseRef = useRef(onAfterClose);

  const [open, setOpen] = useState(false);
  const [rendered, setRendered] = useState(false);
  const [floating, setFloating] = useState({ placement: 'bottom', style: {} });

  useLayoutEffect(() => {
    onAfterCloseRef.current = onAfterClose;
  });

  const updatePosition = useCallback(
    (panelEl) => {
      if (!triggerRef.current) return;
      const next = computeFloatingMenuStyle(triggerRef.current, panelEl, {
        align,
        minWidth,
        maxWidth,
        preferredMaxHeight,
        margin,
        gap,
      });
      setFloating((prev) => (areFloatingPositionsEqual(prev, next) ? prev : next));
    },
    [align, minWidth, maxWidth, preferredMaxHeight, margin, gap]
  );

  const openPopover = useCallback(
    ({ viaKeyboard = false } = {}) => {
      if (disabled) return false;
      openedViaKeyboardRef.current = viaKeyboard;
      updatePosition(null);
      setRendered(true);
      setOpen(true);
      return true;
    },
    [disabled, updatePosition]
  );

  const closePopover = useCallback(
    ({ viaEscape = false, viaMouse = false, restoreFocus, blurTrigger } = {}) => {
      const focusInsidePanel = Boolean(
        panelRef.current &&
          document.activeElement &&
          panelRef.current.contains(document.activeElement)
      );
      const shouldFocusTrigger =
        restoreFocus !== undefined
          ? Boolean(restoreFocus)
          : !viaMouse && (openedViaKeyboardRef.current || focusInsidePanel);
      const shouldBlurTrigger =
        blurTrigger !== undefined
          ? Boolean(blurTrigger)
          : !shouldFocusTrigger && (viaMouse || viaEscape);

      setOpen(false);
      openedViaKeyboardRef.current = false;

      if (shouldFocusTrigger) {
        if (triggerRef.current && document.activeElement !== triggerRef.current) {
          triggerRef.current.focus();
        }
      } else if (shouldBlurTrigger && triggerRef.current) {
        triggerRef.current.blur();
      }
    },
    []
  );

  const handleRouteClose = useCallback(() => {
    setOpen(false);
    openedViaKeyboardRef.current = false;
  }, []);

  const handleTriggerMouseDown = useCallback(() => {
    pointerDownRef.current = true;
  }, []);

  const consumeTriggerClickViaMouse = useCallback(() => {
    const viaMouse = pointerDownRef.current;
    pointerDownRef.current = false;
    return viaMouse;
  }, []);

  useLayoutEffect(() => {
    if (!open || !rendered) return;
    updatePosition(panelRef.current);
  }, [open, rendered, repositionDep, updatePosition]);

  useEffect(() => {
    if (open || !rendered) return undefined;
    const timer = window.setTimeout(() => {
      setRendered(false);
      onAfterCloseRef.current?.();
    }, FLOATING_MENU_CLOSE_MS);
    return () => window.clearTimeout(timer);
  }, [open, rendered]);

  useEffect(() => {
    if (!open) return undefined;

    let rafId = null;

    const handleOutsidePointer = (event) => {
      const target = event.target;
      if (
        rootRef.current?.contains(target) ||
        triggerRef.current?.contains(target) ||
        panelRef.current?.contains(target)
      ) {
        return;
      }
      markPopoverDismissed();
      setOpen(false);
      openedViaKeyboardRef.current = false;
      if (triggerRef.current && document.activeElement === triggerRef.current) {
        triggerRef.current.blur();
      }
    };

    const handleWindowKeyDown = (event) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        event.stopImmediatePropagation();
        closePopover({ viaEscape: true });
      }
    };

    const repositionOrClose = () => {
      if (rafId !== null) return;
      const run = () => {
        rafId = null;
        if (!triggerRef.current) return;
        if (isTriggerOutsideViewport(triggerRef.current)) {
          setOpen(false);
          openedViaKeyboardRef.current = false;
          return;
        }
        updatePosition(panelRef.current);
      };
      if (typeof window.requestAnimationFrame === 'function') {
        rafId = window.requestAnimationFrame(run);
      } else {
        run();
      }
    };

    const handleExternalScroll = (event) => {
      const target = event.target;
      if (panelRef.current && (target === panelRef.current || panelRef.current.contains(target))) {
        return;
      }
      repositionOrClose();
    };

    const vv = typeof window !== 'undefined' ? window.visualViewport : null;

    document.addEventListener('mousedown', handleOutsidePointer);
    document.addEventListener('touchstart', handleOutsidePointer, { passive: true });
    window.addEventListener('keydown', handleWindowKeyDown, true);
    window.addEventListener('resize', repositionOrClose);
    window.addEventListener('scroll', handleExternalScroll, true);
    vv?.addEventListener('resize', repositionOrClose);
    vv?.addEventListener('scroll', repositionOrClose);

    return () => {
      if (rafId !== null && typeof window.cancelAnimationFrame === 'function') {
        window.cancelAnimationFrame(rafId);
      }
      document.removeEventListener('mousedown', handleOutsidePointer);
      document.removeEventListener('touchstart', handleOutsidePointer);
      window.removeEventListener('keydown', handleWindowKeyDown, true);
      window.removeEventListener('resize', repositionOrClose);
      window.removeEventListener('scroll', handleExternalScroll, true);
      vv?.removeEventListener('resize', repositionOrClose);
      vv?.removeEventListener('scroll', repositionOrClose);
    };
  }, [open, closePopover, updatePosition]);

  return {
    rootRef,
    triggerRef,
    panelRef,
    openedViaKeyboardRef,
    open,
    rendered,
    isClosing: !open && rendered,
    floating,
    openPopover,
    closePopover,
    handleRouteClose,
    handleTriggerMouseDown,
    consumeTriggerClickViaMouse,
  };
}
