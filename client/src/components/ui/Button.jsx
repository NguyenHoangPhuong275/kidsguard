import '../../styles/components/button.css';

export function Button({
  variant = 'secondary',
  size = 'md',
  iconOnly = false,
  type = 'button',
  className = '',
  children,
  ...props
}) {
  const classes = [
    'kds-btn',
    `kds-btn--${variant}`,
    size !== 'md' ? `kds-btn--${size}` : '',
    iconOnly ? 'kds-btn--icon' : '',
    className,
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <button type={type} className={classes} {...props}>
      {children}
    </button>
  );
}
