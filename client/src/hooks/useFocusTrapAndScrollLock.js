import { useEffect, useLayoutEffect, useRef } from 'react';

const FOCUSABLE_SELECTOR =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

let scrollLockCount = 0;
let savedBodyOverflow = '';
let savedBodyPaddingRight = '';
let savedHtmlOverflow = '';
let savedBodyPosition = '';
let savedBodyTop = '';
let savedBodyLeft = '';
let savedBodyRight = '';
let lockedCoarseTouch = false;
let savedScrollY = 0;

function isCoarseTouchDevice() {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(pointer: coarse)').matches
  );
}

function acquireBodyScrollLock() {
  if (typeof document === 'undefined' || typeof window === 'undefined') return;
  if (scrollLockCount === 0) {
    savedBodyOverflow = document.body.style.overflow;
    savedBodyPaddingRight = document.body.style.paddingRight;

    const scrollbarWidth = Math.max(0, window.innerWidth - document.documentElement.clientWidth);
    document.body.style.overflow = 'hidden';
    if (scrollbarWidth > 0) {
      const computedPad =
        Number.parseFloat(window.getComputedStyle(document.body).paddingRight) || 0;
      document.body.style.paddingRight = `${computedPad + scrollbarWidth}px`;
    }

    lockedCoarseTouch = isCoarseTouchDevice();
    if (lockedCoarseTouch) {
      savedScrollY = window.scrollY || window.pageYOffset || 0;
      savedHtmlOverflow = document.documentElement.style.overflow;
      savedBodyPosition = document.body.style.position;
      savedBodyTop = document.body.style.top;
      savedBodyLeft = document.body.style.left;
      savedBodyRight = document.body.style.right;

      document.documentElement.style.overflow = 'hidden';
      document.body.style.position = 'fixed';
      document.body.style.top = `-${savedScrollY}px`;
      document.body.style.left = '0';
      document.body.style.right = '0';
    }
  }
  scrollLockCount += 1;
}

function releaseBodyScrollLock() {
  if (typeof document === 'undefined' || scrollLockCount === 0) return;
  scrollLockCount -= 1;
  if (scrollLockCount === 0) {
    document.body.style.overflow = savedBodyOverflow;
    document.body.style.paddingRight = savedBodyPaddingRight;

    if (lockedCoarseTouch) {
      document.documentElement.style.overflow = savedHtmlOverflow;
      document.body.style.position = savedBodyPosition;
      document.body.style.top = savedBodyTop;
      document.body.style.left = savedBodyLeft;
      document.body.style.right = savedBodyRight;
      const restoreY = savedScrollY;
      lockedCoarseTouch = false;
      savedScrollY = 0;
      if (typeof window !== 'undefined' && typeof window.scrollTo === 'function') {
        window.scrollTo(0, restoreY);
      }
    }
  }
}

function getFocusableNodes(container) {
  if (!container) return [];
  return Array.from(container.querySelectorAll(FOCUSABLE_SELECTOR)).filter((node) => {
    if (typeof node.closest === 'function' && node.closest('[inert]')) return false;
    const style = window.getComputedStyle(node);
    return style.display !== 'none' && style.visibility !== 'hidden';
  });
}

export function useFocusTrapAndScrollLock({
  active,
  containerRef,
  onEscape,
  canEscapeRef = null,
  getInitialFocus = null,
  shouldRestoreFocus = null,
  preventEscapeDefault = false,
}) {
  const onEscapeRef = useRef(onEscape);
  const getInitialFocusRef = useRef(getInitialFocus);
  const shouldRestoreFocusRef = useRef(shouldRestoreFocus);

  useLayoutEffect(() => {
    onEscapeRef.current = onEscape;
    getInitialFocusRef.current = getInitialFocus;
    shouldRestoreFocusRef.current = shouldRestoreFocus;
  });

  useEffect(() => {
    if (!active) return undefined;

    const previousFocus = document.activeElement;
    const openedViaKeyboard = Boolean(
      previousFocus &&
        typeof previousFocus.matches === 'function' &&
        previousFocus.matches(':focus-visible')
    );

    acquireBodyScrollLock();

    const container = containerRef.current;
    const initialTarget = getInitialFocusRef.current?.(container) || container;
    initialTarget?.focus();

    const onKeyDown = (event) => {
      if (event.key === 'Escape') {
        if (event.defaultPrevented) return;
        if (canEscapeRef && !canEscapeRef.current) return;
        if (preventEscapeDefault) event.preventDefault();
        onEscapeRef.current?.();
        return;
      }

      if (event.key === 'Tab') {
        const currentContainer = containerRef.current;
        if (!currentContainer) return;
        const nodes = getFocusableNodes(currentContainer);
        if (nodes.length === 0) {
          event.preventDefault();
          currentContainer.focus();
          return;
        }
        const first = nodes[0];
        const last = nodes[nodes.length - 1];
        const currentActive = document.activeElement;

        if (event.shiftKey) {
          if (
            currentActive === first ||
            currentActive === currentContainer ||
            !currentContainer.contains(currentActive)
          ) {
            event.preventDefault();
            last.focus();
          }
        } else if (currentActive === last || !currentContainer.contains(currentActive)) {
          event.preventDefault();
          first.focus();
        }
      }
    };

    window.addEventListener('keydown', onKeyDown);

    return () => {
      window.removeEventListener('keydown', onKeyDown);
      releaseBodyScrollLock();

      const allowRestore =
        !shouldRestoreFocusRef.current || Boolean(shouldRestoreFocusRef.current());
      if (
        openedViaKeyboard &&
        allowRestore &&
        previousFocus &&
        previousFocus.isConnected &&
        typeof previousFocus.focus === 'function'
      ) {
        previousFocus.focus();
      }
    };
  }, [active, containerRef, canEscapeRef, preventEscapeDefault]);
}
