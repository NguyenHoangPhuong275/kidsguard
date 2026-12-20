import '../../styles/components/badge.css';

export function Badge({
  tone = 'neutral',
  variant = 'subtle',
  mono = false,
  children,
  className = '',
}) {
  const classes = [
    'kds-badge',
    `kds-badge--${tone}`,
    variant === 'outline' ? 'kds-badge--outline' : '',
    mono ? 'kds-mono' : '',
    className,
  ]
    .filter(Boolean)
    .join(' ');

  return <span className={classes}>{children}</span>;
}
