import '../../styles/components/switch.css';

export function Switch({
  checked = false,
  onChange,
  disabled = false,
  label,
  ariaLabel,
  id,
  className = '',
}) {
  const isOn = Boolean(checked);

  return (
    <button
      id={id}
      type="button"
      role="switch"
      aria-checked={isOn}
      aria-label={ariaLabel || undefined}
      disabled={disabled}
      onClick={() => !disabled && onChange?.(!isOn)}
      className={`kds-switch ${isOn ? 'kds-switch--on' : ''} ${className}`.trim()}
    >
      <span className="kds-switch__track" aria-hidden="true">
        <span className="kds-switch__thumb" />
      </span>
      {label && <span className="kds-switch__label">{label}</span>}
    </button>
  );
}
