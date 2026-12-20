import '../../styles/components/button.css';

export function Button({
  variant = 'default',
  size = 'md',
  iconOnly = false,
  type = 'button',
  className = '',
  children,
  ...props
}) {
  const variantClass =
    variant && variant !== 'default' && variant !== 'secondary' ? `kds-btn--${variant}` : '';

  const classes = [
    'kds-btn',
    variantClass,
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
