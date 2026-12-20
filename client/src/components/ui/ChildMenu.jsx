import { useId, useMemo } from 'react';
import { createPortal } from 'react-dom';
import { useInRouterContext } from 'react-router-dom';
import { useFloatingPopover } from '../../hooks/useFloatingPopover.js';
import { useListboxNavigation } from '../../hooks/useListboxNavigation.js';
import '../../styles/components/menu-base.css';
import '../../styles/components/child-menu.css';
import { formatDataSource, partitionChildrenByDemo } from '../../utils/format.js';
import { Avatar } from './Avatar.jsx';
import { Icon } from './Icon.jsx';
import { RouteCloseWatcher } from './floatingMenu.js';

function getChildMeta(child) {
  if (child?.primary_source) return formatDataSource(child.primary_source);
  return child?.is_demo ? 'Dữ liệu mẫu' : 'Hồ sơ thật';
}

function getChildOptionLabel(opt) {
  if (!opt) return '';
  return opt.type === 'child' ? opt.child?.display_name || '' : opt.label || '';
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

  const selectedValue = value !== undefined && value !== null ? String(value) : '';
  const resolvedAriaLabel = ariaLabel ?? (id ? undefined : 'Chọn hồ sơ trẻ');

  const { realChildren, demoChildren, flatOptions, selectedChild, selectedIndex } = useMemo(() => {
    const { realChildren: real, demoChildren: demo } = partitionChildrenByDemo(childrenList);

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
    minWidth: 256,
    maxWidth: 320,
    preferredMaxHeight: 300,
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
    getOptionLabel: getChildOptionLabel,
  });

  const activeOptionId =
    open && activeIndex >= 0 && flatOptions[activeIndex]
      ? `${autoId}-opt-${activeIndex}`
      : undefined;

  const rootClasses = ['kds-child-menu', className].filter(Boolean).join(' ');

  const triggerClasses = [
    'kds-child-menu__trigger',
    compact ? 'kds-child-menu__trigger--compact' : '',
    open ? 'kds-child-menu__trigger--open' : '',
  ]
    .filter(Boolean)
    .join(' ');

  const panelClasses = [
    'kds-child-menu__panel',
    floating.placement === 'top' ? 'kds-child-menu__panel--top' : '',
    isClosing ? 'kds-child-menu__panel--closing' : '',
  ]
    .filter(Boolean)
    .join(' ');

  const emptyOffset = allowEmpty ? 1 : 0;
  const demoOffset = emptyOffset + realChildren.length;

  const renderChildOption = (child, flatIdx) => {
    const val = String(child.id);
    const isSelected = val === selectedValue;
    const isHighlighted = activeIndex === flatIdx;
    const opt = flatOptions[flatIdx];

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
        onClick={() => selectOption(opt)}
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
  };

  const panelNode = rendered ? (
    <div
      ref={panelRef}
      id={open ? listboxId : undefined}
      data-kds-popover="true"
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
            onClick={() => selectOption(flatOptions[0])}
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
          {realChildren.map((child, idx) => renderChildOption(child, emptyOffset + idx))}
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
          {demoChildren.map((child, idx) => renderChildOption(child, demoOffset + idx))}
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
        onMouseDown={handleTriggerMouseDown}
        onClick={handleTriggerClick}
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
