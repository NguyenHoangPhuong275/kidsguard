import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useInRouterContext, useLocation } from 'react-router-dom';
import '../../styles/components/select-menu.css';
import { Icon } from './Icon.jsx';

const CLOSE_DURATION_MS = 120;

export function computeFloatingMenuStyle(
  triggerEl,
  panelEl,
  { align = 'left', minWidth = 200, maxWidth = 360, preferredMaxHeight = 280 } = {}
) {
  const margin = 8;
  const gap = 6;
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

function normalizeOption(opt) {
  if (typeof opt === 'string' || typeof opt === 'number') {
    const str = String(opt);
    return { value: str, label: str, meta: '', disabled: false };
  }
  const val = opt?.value !== undefined && opt?.value !== null ? String(opt.value) : '';
  return {
    value: val,
    label: opt?.label !== undefined ? String(opt.label) : val,
    meta: opt?.meta || '',
    icon: opt?.icon || null,
    disabled: Boolean(opt?.disabled),
  };
}

function findNextEnabledIndex(list, startIndex, step) {
  const len = list.length;
  if (len === 0) return -1;
  for (let i = 0; i < len; i += 1) {
    const idx = (((startIndex + step * i) % len) + len) % len;
    if (!list[idx]?.disabled) return idx;
  }
  return -1;
}

export function SelectMenu({
  id,
  value = '',
  onChange,
  options = [],
  groups = null,
  placeholder = 'Chọn...',
  ariaLabel,
  ariaLabelledBy,
  disabled = false,
  className = '',
  compact = false,
  align = 'left',
  mono = false,
}) {
  const autoId = useId();
  const listboxId = `${autoId}-listbox`;
  const inRouter = useInRouterContext();

  const rootRef = useRef(null);
  const triggerRef = useRef(null);
  const panelRef = useRef(null);
  const optionRefs = useRef([]);
  const openedViaKeyboardRef = useRef(false);
  const pointerDownRef = useRef(false);

  const [open, setOpen] = useState(false);
  const [rendered, setRendered] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);
  const [floating, setFloating] = useState({ placement: 'bottom', style: {} });

  const selectedValue = value !== undefined && value !== null ? String(value) : '';

  const { normalizedGroups, flatOptions, selectedOption, selectedIndex } = useMemo(() => {
    const flat = [];
    let grouped = null;

    if (Array.isArray(groups) && groups.length > 0) {
      grouped = groups
        .filter((g) => g && Array.isArray(g.options) && g.options.length > 0)
        .map((g, gIdx) => {
          const items = g.options.map((raw) => {
            const norm = normalizeOption(raw);
            const flatIdx = flat.length;
            flat.push(norm);
            return { ...norm, flatIdx };
          });
          return {
            id: g.id || `${autoId}-grp-${gIdx}`,
            label: g.label || '',
            items,
          };
        });
    } else {
      for (const raw of options || []) {
        if (raw === null || raw === undefined) continue;
        flat.push(normalizeOption(raw));
      }
    }

    const foundIdx = flat.findIndex((opt) => opt.value === selectedValue);
    return {
      normalizedGroups: grouped,
      flatOptions: flat,
      selectedOption: foundIdx >= 0 ? flat[foundIdx] : null,
      selectedIndex: foundIdx,
    };
  }, [options, groups, selectedValue, autoId]);

  optionRefs.current.length = flatOptions.length;

  useEffect(() => {
    setActiveIndex((prev) => {
      if (flatOptions.length === 0) return -1;
      if (prev >= flatOptions.length) return flatOptions.length - 1;
      return prev;
    });
  }, [flatOptions.length]);

  const reposition = useCallback(() => {
    if (!triggerRef.current) return;
    setFloating(
      computeFloatingMenuStyle(triggerRef.current, panelRef.current, {
        align,
        minWidth: compact ? 164 : 200,
        maxWidth: 360,
        preferredMaxHeight: 280,
      })
    );
  }, [align, compact]);

  const openMenu = useCallback(
    (initialIndex, { viaKeyboard = false } = {}) => {
      if (disabled || flatOptions.length === 0) return;
      openedViaKeyboardRef.current = viaKeyboard;
      const startIdx =
        typeof initialIndex === 'number'
          ? initialIndex
          : selectedIndex >= 0 && !flatOptions[selectedIndex]?.disabled
            ? selectedIndex
            : findNextEnabledIndex(flatOptions, 0, 1);

      if (triggerRef.current) {
        setFloating(
          computeFloatingMenuStyle(triggerRef.current, null, {
            align,
            minWidth: compact ? 164 : 200,
            maxWidth: 360,
            preferredMaxHeight: 280,
          })
        );
      }
      setRendered(true);
      setOpen(true);
      setActiveIndex(startIdx);
    },
    [disabled, flatOptions, selectedIndex, align, compact]
  );

  const closeMenu = useCallback(({ viaEscape = false, viaMouse = false } = {}) => {
    const focusInsidePanel =
      panelRef.current &&
      document.activeElement &&
      panelRef.current.contains(document.activeElement);
    const shouldFocusTrigger =
      !viaMouse && (openedViaKeyboardRef.current || Boolean(focusInsidePanel));

    setOpen(false);
    openedViaKeyboardRef.current = false;

    if (shouldFocusTrigger) {
      if (triggerRef.current && document.activeElement !== triggerRef.current) {
        triggerRef.current.focus();
      }
    } else if ((viaMouse || viaEscape) && triggerRef.current) {
      triggerRef.current.blur();
    }
  }, []);

  const handleRouteClose = useCallback(() => {
    setOpen(false);
    openedViaKeyboardRef.current = false;
  }, []);

  const selectOption = useCallback(
    (opt, { viaKeyboard = false } = {}) => {
      if (!opt || opt.disabled) return;
      onChange?.(opt.value);
      setOpen(false);
      openedViaKeyboardRef.current = false;
      if (viaKeyboard) {
        if (triggerRef.current && document.activeElement !== triggerRef.current) {
          triggerRef.current.focus();
        }
      } else {
        triggerRef.current?.blur();
      }
    },
    [onChange]
  );

  useLayoutEffect(() => {
    if (!open) return;
    reposition();
  }, [open, flatOptions.length, reposition]);

  useEffect(() => {
    if (open || !rendered) return undefined;
    const timer = window.setTimeout(() => {
      setRendered(false);
      setActiveIndex(-1);
    }, CLOSE_DURATION_MS);
    return () => window.clearTimeout(timer);
  }, [open, rendered]);

  useEffect(() => {
    if (!open) return undefined;

    const handleOutsidePointer = (event) => {
      const target = event.target;
      if (rootRef.current?.contains(target) || panelRef.current?.contains(target)) {
        return;
      }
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
        closeMenu({ viaEscape: true });
      }
    };

    const handleResize = () => {
      setOpen(false);
      openedViaKeyboardRef.current = false;
    };

    const handleExternalScroll = (event) => {
      const target = event.target;
      if (panelRef.current && (target === panelRef.current || panelRef.current.contains(target))) {
        return;
      }
      setOpen(false);
      openedViaKeyboardRef.current = false;
    };

    document.addEventListener('mousedown', handleOutsidePointer);
    document.addEventListener('touchstart', handleOutsidePointer, { passive: true });
    window.addEventListener('keydown', handleWindowKeyDown, true);
    window.addEventListener('resize', handleResize);
    window.addEventListener('scroll', handleExternalScroll, true);

    return () => {
      document.removeEventListener('mousedown', handleOutsidePointer);
      document.removeEventListener('touchstart', handleOutsidePointer);
      window.removeEventListener('keydown', handleWindowKeyDown, true);
      window.removeEventListener('resize', handleResize);
      window.removeEventListener('scroll', handleExternalScroll, true);
    };
  }, [open, closeMenu]);

  useEffect(() => {
    if (!open || activeIndex < 0) return;
    const node = optionRefs.current[activeIndex];
    if (node && typeof node.scrollIntoView === 'function') {
      node.scrollIntoView({ block: 'nearest' });
    }
  }, [open, activeIndex]);

  const handleKeyDown = (event) => {
    if (disabled || flatOptions.length === 0) return;

    if (event.key === 'ArrowDown') {
      event.preventDefault();
      if (!open) {
        const start = selectedIndex >= 0 ? selectedIndex : 0;
        openMenu(findNextEnabledIndex(flatOptions, start, 1), { viaKeyboard: true });
      } else {
        openedViaKeyboardRef.current = true;
        setActiveIndex((prev) => findNextEnabledIndex(flatOptions, prev + 1, 1));
      }
      return;
    }

    if (event.key === 'ArrowUp') {
      event.preventDefault();
      if (!open) {
        const start = selectedIndex >= 0 ? selectedIndex : flatOptions.length - 1;
        openMenu(findNextEnabledIndex(flatOptions, start, -1), { viaKeyboard: true });
      } else {
        openedViaKeyboardRef.current = true;
        setActiveIndex((prev) =>
          findNextEnabledIndex(flatOptions, prev <= 0 ? flatOptions.length - 1 : prev - 1, -1)
        );
      }
      return;
    }

    if (event.key === 'Home' && open) {
      event.preventDefault();
      openedViaKeyboardRef.current = true;
      setActiveIndex(findNextEnabledIndex(flatOptions, 0, 1));
      return;
    }

    if (event.key === 'End' && open) {
      event.preventDefault();
      openedViaKeyboardRef.current = true;
      setActiveIndex(findNextEnabledIndex(flatOptions, flatOptions.length - 1, -1));
      return;
    }

    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      if (!open) {
        openMenu(undefined, { viaKeyboard: true });
      } else if (activeIndex >= 0 && flatOptions[activeIndex]) {
        selectOption(flatOptions[activeIndex], { viaKeyboard: true });
      }
      return;
    }

    if (event.key === 'Tab' && open) {
      setOpen(false);
      openedViaKeyboardRef.current = false;
    }
  };

  const isClosing = !open && rendered;
  const isDisabled = disabled || flatOptions.length === 0;
  const activeOptionId =
    open && activeIndex >= 0 && flatOptions[activeIndex]
      ? `${autoId}-opt-${activeIndex}`
      : undefined;

  const rootClasses = [
    'kds-select-menu',
    compact ? 'kds-select-menu--compact' : '',
    open ? 'kds-select-menu--open' : '',
    className,
  ]
    .filter(Boolean)
    .join(' ');

  const triggerClasses = [
    'kds-select-menu__trigger',
    compact ? 'kds-select-menu__trigger--compact' : '',
    open ? 'kds-select-menu__trigger--open' : '',
  ]
    .filter(Boolean)
    .join(' ');

  const panelClasses = [
    'kds-select-menu__panel',
    floating.placement === 'top' ? 'kds-select-menu__panel--top' : 'kds-select-menu__panel--bottom',
    isClosing ? 'kds-select-menu__panel--closing' : '',
  ]
    .filter(Boolean)
    .join(' ');

  const renderOption = (opt, flatIdx) => {
    const isSelected = opt.value === selectedValue;
    const isHighlighted = activeIndex === flatIdx;
    return (
      <button
        key={`${opt.value}-${flatIdx}`}
        ref={(el) => {
          optionRefs.current[flatIdx] = el;
        }}
        id={`${autoId}-opt-${flatIdx}`}
        type="button"
        role="option"
        tabIndex={-1}
        disabled={opt.disabled}
        aria-selected={isSelected}
        aria-disabled={opt.disabled || undefined}
        className={[
          'kds-select-menu__option',
          isSelected ? 'kds-select-menu__option--selected' : '',
          isHighlighted ? 'kds-select-menu__option--active' : '',
          opt.disabled ? 'kds-select-menu__option--disabled' : '',
        ]
          .filter(Boolean)
          .join(' ')}
        onMouseDown={(e) => e.preventDefault()}
        onMouseEnter={() => !opt.disabled && setActiveIndex(flatIdx)}
        onClick={() => selectOption(opt)}
      >
        {opt.icon && (
          <span className="kds-select-menu__opt-icon" aria-hidden="true">
            <Icon name={opt.icon} size={14} />
          </span>
        )}
        <span className="kds-select-menu__opt-text">
          <span className={`kds-select-menu__opt-label ${mono ? 'kds-mono' : ''}`.trim()}>
            {opt.label}
          </span>
          {opt.meta && <span className="kds-select-menu__opt-meta">{opt.meta}</span>}
        </span>
        <span className="kds-select-menu__opt-check" aria-hidden="true">
          {isSelected && <Icon name="check" size={14} />}
        </span>
      </button>
    );
  };

  const panelNode = rendered ? (
    <div
      ref={panelRef}
      id={open ? listboxId : undefined}
      role={open ? 'listbox' : undefined}
      aria-label={open && ariaLabel ? ariaLabel : undefined}
      aria-labelledby={open && ariaLabelledBy ? ariaLabelledBy : undefined}
      aria-hidden={isClosing || undefined}
      inert={isClosing}
      className={panelClasses}
      style={floating.style}
      onMouseDown={(e) => e.preventDefault()}
      onMouseLeave={() => setActiveIndex(-1)}
      onKeyDown={handleKeyDown}
    >
      {normalizedGroups
        ? normalizedGroups.map((grp, grpIdx) => (
            <div key={grp.id} className="kds-select-menu__group" role="group" aria-labelledby={grp.id}>
              {grpIdx > 0 && <div className="kds-select-menu__divider" role="separator" />}
              {grp.label && (
                <div id={grp.id} className="kds-select-menu__group-label">
                  {grp.label}
                </div>
              )}
              {grp.items.map((item) => renderOption(item, item.flatIdx))}
            </div>
          ))
        : flatOptions.map((opt, idx) => renderOption(opt, idx))}
    </div>
  ) : null;

  return (
    <div ref={rootRef} className={rootClasses}>
      {inRouter && open && <RouteCloseWatcher onPathChange={handleRouteClose} />}
      <button
        ref={triggerRef}
        id={id}
        type="button"
        value={selectedValue}
        role="combobox"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listboxId : undefined}
        aria-activedescendant={activeOptionId}
        aria-label={ariaLabel || undefined}
        aria-labelledby={ariaLabelledBy || undefined}
        disabled={isDisabled}
        className={triggerClasses}
        onMouseDown={() => {
          pointerDownRef.current = true;
        }}
        onClick={() => {
          const viaMouse = pointerDownRef.current;
          pointerDownRef.current = false;
          if (open) closeMenu({ viaMouse });
          else openMenu(undefined, { viaKeyboard: !viaMouse });
        }}
        onKeyDown={handleKeyDown}
      >
        <span className="kds-select-menu__value">
          {selectedOption?.icon && (
            <span className="kds-select-menu__icon" aria-hidden="true">
              <Icon name={selectedOption.icon} size={14} />
            </span>
          )}
          <span
            className={[
              'kds-select-menu__label',
              !selectedOption ? 'kds-select-menu__label--placeholder' : '',
              mono && selectedOption ? 'kds-mono' : '',
            ]
              .filter(Boolean)
              .join(' ')}
          >
            {selectedOption ? selectedOption.label : placeholder}
          </span>
        </span>
        <Icon
          name="chevron-down"
          size={14}
          className={`kds-select-menu__chevron ${open ? 'kds-select-menu__chevron--open' : ''}`.trim()}
        />
      </button>

      {panelNode && typeof document !== 'undefined' ? createPortal(panelNode, document.body) : null}
    </div>
  );
}
