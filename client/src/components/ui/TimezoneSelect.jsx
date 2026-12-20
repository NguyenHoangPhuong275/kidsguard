import { useMemo } from 'react';
import { getTimezoneOptions } from '../../utils/format.js';
import { SelectMenu } from './SelectMenu.jsx';

export function TimezoneSelect({
  id,
  value = '',
  onChange,
  emptyLabel = null,
  disabled = false,
  ariaLabel,
  className = '',
}) {
  const options = useMemo(() => {
    const tzList = getTimezoneOptions(value);
    const items = tzList.map((tz) => ({ value: tz, label: tz }));
    if (emptyLabel !== null) {
      return [{ value: '', label: emptyLabel }, ...items];
    }
    return items;
  }, [value, emptyLabel]);

  return (
    <SelectMenu
      id={id}
      value={value}
      onChange={onChange}
      options={options}
      placeholder={emptyLabel ?? 'Chọn múi giờ'}
      ariaLabel={ariaLabel}
      disabled={disabled}
      className={className}
      align="left"
      mono
    />
  );
}
