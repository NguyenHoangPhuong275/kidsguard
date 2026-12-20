import { useId, useMemo } from 'react';
import { createPortal } from 'react-dom';
import { useInRouterContext } from 'react-router-dom';
import { useFloatingPopover } from '../../hooks/useFloatingPopover.js';
import { useListboxNavigation } from '../../hooks/useListboxNavigation.js';
import '../../styles/components/menu-base.css';
import '../../styles/components/select-menu.css';
import { Icon } from './Icon.jsx';
import { computeFloatingMenuStyle, RouteCloseWatcher } from './floatingMenu.js';

export { computeFloatingMenuStyle };

function getSelectOptionLabel(opt) {
  return opt?.label || '';
}

function normalizeOption(opt) {
  if (typeof opt === 'string' || typeof opt === 'number') {
    const str = String(opt);
    return { value: str, label: str, meta: '', icon: null, disabled: false };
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

export function SelectMenu({
  id,
  value = '',
  onChange,
  options = [],
  placeholder = 'Chọn...',
  ariaLabel,
  disabled = false,
  className = '',
  align = 'left',
  mono = false,
}) {
  const autoId = useId();
  const listboxId = `${autoId}-listbox`;
  const inRouter = useInRouterContext();
  const selectedValue = value !== undefined && value !== null ? String(value) : '';

  const { flatOptions, selectedOption, selectedIndex } = useMemo(() => {
    const flat = [];
    for (const raw of options || []) {
      if (raw === null || raw === undefined) continue;
      flat.push(normalizeOption(raw));
    }
    const foundIdx = flat.findIndex((opt) => opt.value === selectedValue);
    return {
      flatOptions: flat,
      selectedOption: foundIdx >= 0 ? flat[foundIdx] : null,
      selectedIndex: foundIdx,
    };
  }, [options, selectedValue]);

  const isDisabled = disabled || flatOptions.length === 0;

  const {
    rootRef,
    triggerRef,
    panelRef,
    openedViaKeyboardRef,
    open,
    rendered,
    isClosing,
    floating,
    openPopover,
    closePopover,
    handleRouteClose,
    handleTriggerMouseDown,
    consumeTriggerClickViaMouse,
  } = useFloatingPopover({
    disabled: isDisabled,
    align,
    minWidth: 200,
    maxWidth: 360,
    preferredMaxHeight: 280,
    repositionDep: flatOptions.length,
  });

  const {
    optionRefs,
    activeIndex,
    setActiveIndex,
    selectOption,
    handleTriggerClick,
    handleKeyDown,
  } = useListboxNavigation({
    options: flatOptions,
    selectedValue,
    selectedIndex,
    disabled: isDisabled,
    open,
    rendered,
    openPopover,
    closePopover,
    openedViaKeyboardRef,
    consumeTriggerClickViaMouse,
    onSelectValue: onChange,
    getOptionLabel: getSelectOptionLabel,
  });

  const activeOptionId =
    open && activeIndex >= 0 && flatOptions[activeIndex]
      ? `${autoId}-opt-${activeIndex}`
      : undefined;

  const rootClasses = ['kds-select-menu', className].filter(Boolean).join(' ');

  const triggerClasses = [
    'kds-select-menu__trigger',
    open ? 'kds-select-menu__trigger--open' : '',
  ]
    .filter(Boolean)
    .join(' ');

  const panelClasses = [
    'kds-select-menu__panel',
    floating.placement === 'top' ? 'kds-select-menu__panel--top' : '',
    isClosing ? 'kds-select-menu__panel--closing' : '',
  ]
    .filter(Boolean)
    .join(' ');

  const panelNode = rendered ? (
    <div
      ref={panelRef}
      id={open ? listboxId : undefined}
      data-kds-popover="true"
      role={open ? 'listbox' : undefined}
      aria-label={open && ariaLabel ? ariaLabel : undefined}
      aria-hidden={isClosing || undefined}
      inert={isClosing}
      className={panelClasses}
      style={floating.style}
      onMouseDown={(e) => e.preventDefault()}
      onMouseLeave={() => setActiveIndex(-1)}
      onKeyDown={handleKeyDown}
    >
      {flatOptions.map((opt, flatIdx) => {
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
      })}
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
        disabled={isDisabled}
        className={triggerClasses}
        onMouseDown={handleTriggerMouseDown}
        onClick={handleTriggerClick}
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
