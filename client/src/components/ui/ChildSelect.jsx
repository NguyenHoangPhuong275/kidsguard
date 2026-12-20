import { hasDemoLabel } from '../../utils/format.js';

export function ChildSelect({
  id,
  ariaLabel,
  className = '',
  childrenList = [],
  value,
  onChange,
  emptyLabel = 'Tất cả hồ sơ trẻ',
  required = false,
  disabled = false,
}) {
  return (
    <select
      id={id}
      aria-label={ariaLabel}
      className={`kds-select ${className}`.trim()}
      value={value}
      required={required}
      disabled={disabled}
      onChange={(e) => onChange(e.target.value)}
    >
      <option value="">{emptyLabel}</option>
      {childrenList.map((child) => {
        const name = child.display_name || '';
        const showDemoSuffix = Boolean(child.is_demo) && !hasDemoLabel(name);
        return (
          <option key={child.id} value={child.id}>
            {name}
            {showDemoSuffix ? ' [Demo]' : ''}
          </option>
        );
      })}
    </select>
  );
}
