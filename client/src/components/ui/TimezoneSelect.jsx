import { getTimezoneOptions } from '../../utils/format.js';

export function TimezoneSelect({
  id,
  value,
  onChange,
  emptyLabel = null,
  disabled = false,
}) {
  const options = getTimezoneOptions(value);

  return (
    <select
      id={id}
      className="kds-select"
      value={value}
      disabled={disabled}
      onChange={(e) => onChange(e.target.value)}
    >
      {emptyLabel !== null && <option value="">{emptyLabel}</option>}
      {options.map((tz) => (
        <option key={tz} value={tz}>
          {tz}
        </option>
      ))}
    </select>
  );
}
