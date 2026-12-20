import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useInRouterContext } from 'react-router-dom';
import '../../styles/components/child-menu.css';
import { formatDataSource } from '../../utils/format.js';
import { Avatar } from './Avatar.jsx';
import { Icon } from './Icon.jsx';
import { computeFloatingMenuStyle, RouteCloseWatcher } from './SelectMenu.jsx';

const CLOSE_DURATION_MS = 120;

function getChildMeta(child) {
  if (child?.primary_source) return formatDataSource(child.primary_source);
  return child?.is_demo ? 'Dữ liệu mẫu' : 'Hồ sơ thật';
}

export function ChildMenu({
  childrenList = [],
  value = '',
  onChange,
  placeholder = 'Chọn trẻ',
  allowEmpty = false,
  emptyLabel = 'Tất cả hồ sơ trẻ',
  ariaLabel,
  className = '',
  align = 'right',
  compact = false,
  id,
  disabled = false,
}) {
  const autoId = useId();
  const listboxId = `${autoId}-listbox`;
  const realGroupId = `${autoId}-real-group`;
  const demoGroupId = `${autoId}-demo-group`;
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
  const resolvedAriaLabel = ariaLabel ?? (id ? undefined : 'Chọn hồ sơ trẻ');

  const { realChildren, demoChildren, flatOptions, selectedChild, selectedIndex } = useMemo(() => {
    const real = [];
    const demo = [];
    for (const child of childrenList || []) {
      if (!child) continue;
      if (child.is_demo) demo.push(child);
      else real.push(child);
    }

    const opts = [];
    if (allowEmpty) {
      opts.push({
        key: '__empty__',
        type: 'empty',
        value: '',
        label: emptyLabel,
      });
    }
    for (const child of real) {
      opts.push({
        key: String(child.id),
        type: 'child',
        value: String(child.id),
        child,
      });
    }
    for (const child of demo) {
      opts.push({
        key: String(child.id),
        type: 'child',
        value: String(child.id),
        child,
      });
    }

    const foundChild = selectedValue
      ? real.find((c) => String(c.id) === selectedValue) ||
        demo.find((c) => String(c.id) === selectedValue) ||
        null
      : null;

    const foundIdx = opts.findIndex((opt) => opt.value === selectedValue);

    return {
      realChildren: real,
      demoChildren: demo,
      flatOptions: opts,
      selectedChild: foundChild,
      selectedIndex: foundIdx,
    };
  }, [childrenList, allowEmpty, emptyLabel, selectedValue]);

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
        minWidth: 256,
        maxWidth: 320,
        preferredMaxHeight: 300,
      })
    );
  }, [align]);

  const openMenu = useCallback(
    (initialIndex, { viaKeyboard = false } = {}) => {
      if (disabled || flatOptions.length === 0) return;
      openedViaKeyboardRef.current = viaKeyboard;
      const targetIdx =
        typeof initialIndex === 'number'
          ? initialIndex
          : selectedIndex >= 0
            ? selectedIndex
            : 0;
      if (triggerRef.current) {
        setFloating(
          computeFloatingMenuStyle(triggerRef.current, null, {
            align,
            minWidth: 256,
            maxWidth: 320,
            preferredMaxHeight: 300,
          })
        );
      }
      setRendered(true);
      setOpen(true);
      setActiveIndex(targetIdx);
    },
    [disabled, flatOptions.length, selectedIndex, align]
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
    (nextVal, { viaKeyboard = false } = {}) => {
      onChange?.(nextVal);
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
        openMenu(selectedIndex >= 0 ? selectedIndex : 0, { viaKeyboard: true });
      } else {
        openedViaKeyboardRef.current = true;
        setActiveIndex((prev) => (prev + 1) % flatOptions.length);
      }
      return;
    }

    if (event.key === 'ArrowUp') {
      event.preventDefault();
      if (!open) {
        openMenu(selectedIndex >= 0 ? selectedIndex : flatOptions.length - 1, { viaKeyboard: true });
      } else {
        openedViaKeyboardRef.current = true;
        setActiveIndex((prev) => (prev <= 0 ? flatOptions.length - 1 : prev - 1));
      }
      return;
    }

    if (event.key === 'Home' && open) {
      event.preventDefault();
      openedViaKeyboardRef.current = true;
      setActiveIndex(0);
      return;
    }

    if (event.key === 'End' && open) {
      event.preventDefault();
      openedViaKeyboardRef.current = true;
      setActiveIndex(flatOptions.length - 1);
      return;
    }

    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      if (!open) {
        openMenu(undefined, { viaKeyboard: true });
      } else if (activeIndex >= 0 && flatOptions[activeIndex]) {
        selectOption(flatOptions[activeIndex].value, { viaKeyboard: true });
      }
      return;
    }

    if (event.key === 'Tab' && open) {
      setOpen(false);
      openedViaKeyboardRef.current = false;
    }
  };

  const isClosing = !open && rendered;
  const activeOptionId =
    open && activeIndex >= 0 && flatOptions[activeIndex]
      ? `${autoId}-opt-${activeIndex}`
      : undefined;

  const rootClasses = [
    'kds-child-menu',
    compact ? 'kds-child-menu--compact' : '',
    open ? 'kds-child-menu--open' : '',
    className,
  ]
    .filter(Boolean)
    .join(' ');

  const triggerClasses = [
    'kds-child-menu__trigger',
    compact ? 'kds-child-menu__trigger--compact' : '',
    open ? 'kds-child-menu__trigger--open' : '',
  ]
    .filter(Boolean)
    .join(' ');

  const panelClasses = [
    'kds-child-menu__panel',
    floating.placement === 'top' ? 'kds-child-menu__panel--top' : 'kds-child-menu__panel--bottom',
    isClosing ? 'kds-child-menu__panel--closing' : '',
  ]
    .filter(Boolean)
    .join(' ');

  const emptyOffset = allowEmpty ? 1 : 0;
  const demoOffset = emptyOffset + realChildren.length;
  const isDisabled = disabled || flatOptions.length === 0;

  const panelNode = rendered ? (
    <div
      ref={panelRef}
      id={open ? listboxId : undefined}
      role={open ? 'listbox' : undefined}
      aria-label={open && resolvedAriaLabel ? resolvedAriaLabel : undefined}
      aria-hidden={isClosing || undefined}
      inert={isClosing}
      className={panelClasses}
      style={floating.style}
      onMouseDown={(e) => e.preventDefault()}
      onMouseLeave={() => setActiveIndex(-1)}
      onKeyDown={handleKeyDown}
    >
      {allowEmpty && (
        <>
          <button
            ref={(el) => {
              optionRefs.current[0] = el;
            }}
            id={`${autoId}-opt-0`}
            type="button"
            role="option"
            tabIndex={-1}
            aria-selected={!selectedValue}
            className={[
              'kds-child-menu__option',
              !selectedValue ? 'kds-child-menu__option--selected' : '',
              activeIndex === 0 ? 'kds-child-menu__option--active' : '',
            ]
              .filter(Boolean)
              .join(' ')}
            onMouseDown={(e) => e.preventDefault()}
            onMouseEnter={() => setActiveIndex(0)}
            onClick={() => selectOption('')}
          >
            <span className="kds-child-menu__empty-icon" aria-hidden="true">
              <Icon name="users" size={14} />
            </span>
            <span className="kds-child-menu__opt-text">
              <span className="kds-child-menu__opt-name">{emptyLabel}</span>
            </span>
            <span className="kds-child-menu__opt-check" aria-hidden="true">
              {!selectedValue && <Icon name="check" size={14} />}
            </span>
          </button>
          {(realChildren.length > 0 || demoChildren.length > 0) && (
            <div className="kds-child-menu__divider" role="separator" />
          )}
        </>
      )}

      {realChildren.length > 0 && (
        <div className="kds-child-menu__group" role="group" aria-labelledby={realGroupId}>
          <div id={realGroupId} className="kds-child-menu__group-label">
            Hồ sơ trẻ thật
          </div>
          {realChildren.map((child, idx) => {
            const flatIdx = emptyOffset + idx;
            const val = String(child.id);
            const isSelected = val === selectedValue;
            const isHighlighted = activeIndex === flatIdx;
            return (
              <button
                key={val}
                ref={(el) => {
                  optionRefs.current[flatIdx] = el;
                }}
                id={`${autoId}-opt-${flatIdx}`}
                type="button"
                role="option"
                tabIndex={-1}
                aria-selected={isSelected}
                className={[
                  'kds-child-menu__option',
                  isSelected ? 'kds-child-menu__option--selected' : '',
                  isHighlighted ? 'kds-child-menu__option--active' : '',
                ]
                  .filter(Boolean)
                  .join(' ')}
                onMouseDown={(e) => e.preventDefault()}
                onMouseEnter={() => setActiveIndex(flatIdx)}
                onClick={() => selectOption(val)}
              >
                <Avatar name={child.display_name} seed={child.id} size="xs" />
                <span className="kds-child-menu__opt-text">
                  <span className="kds-child-menu__opt-name">{child.display_name}</span>
                  <span className="kds-child-menu__opt-meta">{getChildMeta(child)}</span>
                </span>
                <span className="kds-child-menu__opt-check" aria-hidden="true">
                  {isSelected && <Icon name="check" size={14} />}
                </span>
              </button>
            );
          })}
        </div>
      )}

      {realChildren.length > 0 && demoChildren.length > 0 && (
        <div className="kds-child-menu__divider" role="separator" />
      )}

      {demoChildren.length > 0 && (
        <div className="kds-child-menu__group" role="group" aria-labelledby={demoGroupId}>
          <div id={demoGroupId} className="kds-child-menu__group-label">
            Dữ liệu mẫu
          </div>
          {demoChildren.map((child, idx) => {
            const flatIdx = demoOffset + idx;
            const val = String(child.id);
            const isSelected = val === selectedValue;
            const isHighlighted = activeIndex === flatIdx;
            return (
              <button
                key={val}
                ref={(el) => {
                  optionRefs.current[flatIdx] = el;
                }}
                id={`${autoId}-opt-${flatIdx}`}
                type="button"
                role="option"
                tabIndex={-1}
                aria-selected={isSelected}
                className={[
                  'kds-child-menu__option',
                  isSelected ? 'kds-child-menu__option--selected' : '',
                  isHighlighted ? 'kds-child-menu__option--active' : '',
                ]
                  .filter(Boolean)
                  .join(' ')}
                onMouseDown={(e) => e.preventDefault()}
                onMouseEnter={() => setActiveIndex(flatIdx)}
                onClick={() => selectOption(val)}
              >
                <Avatar name={child.display_name} seed={child.id} size="xs" />
                <span className="kds-child-menu__opt-text">
                  <span className="kds-child-menu__opt-name">{child.display_name}</span>
                  <span className="kds-child-menu__opt-meta">{getChildMeta(child)}</span>
                </span>
                <span className="kds-child-menu__opt-check" aria-hidden="true">
                  {isSelected && <Icon name="check" size={14} />}
                </span>
              </button>
            );
          })}
        </div>
      )}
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
        aria-label={resolvedAriaLabel}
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
        <span className="kds-child-menu__value">
          {selectedChild ? (
            <>
              <Avatar
                name={selectedChild.display_name}
                seed={selectedChild.id}
                size="xs"
                className="kds-child-menu__avatar"
              />
              <span className="kds-child-menu__label">{selectedChild.display_name}</span>
            </>
          ) : (
            <>
              <span className="kds-child-menu__icon" aria-hidden="true">
                <Icon name="users" size={14} />
              </span>
              <span
                className={`kds-child-menu__label ${!allowEmpty ? 'kds-child-menu__label--placeholder' : ''}`.trim()}
              >
                {allowEmpty ? emptyLabel : placeholder}
              </span>
            </>
          )}
        </span>
        <Icon
          name="chevron-down"
          size={14}
          className={`kds-child-menu__chevron ${open ? 'kds-child-menu__chevron--open' : ''}`.trim()}
        />
      </button>

      {panelNode && typeof document !== 'undefined' ? createPortal(panelNode, document.body) : null}
    </div>
  );
}
