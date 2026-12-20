import { useCallback } from 'react';
import '../../styles/components/card.css';

export function Card({
  title,
  subtitle,
  actions,
  icon = null,
  spotlight = false,
  interactive = false,
  className = '',
  onPointerMove,
  children,
  ...props
}) {
  const enableGlow = Boolean(spotlight || interactive);

  const handlePointerMove = useCallback(
    (event) => {
      if (enableGlow) {
        const rect = event.currentTarget.getBoundingClientRect();
        event.currentTarget.style.setProperty('--mx', `${event.clientX - rect.left}px`);
        event.currentTarget.style.setProperty('--my', `${event.clientY - rect.top}px`);
      }
      onPointerMove?.(event);
    },
    [enableGlow, onPointerMove]
  );

  const classes = [
    'kds-card',
    enableGlow ? 'kds-card--spotlight' : '',
    interactive ? 'kds-card--interactive' : '',
    className,
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <section
      className={classes}
      onPointerMove={enableGlow || onPointerMove ? handlePointerMove : undefined}
      {...props}
    >
      {(title || actions || icon) && (
        <header className="kds-card__header">
          <div className="kds-card__heading-row">
            {icon && <span className="kds-card__icon">{icon}</span>}
            <div className="kds-card__heading">
              {title && <h2 className="kds-card__title">{title}</h2>}
              {subtitle && <p className="kds-card__subtitle">{subtitle}</p>}
            </div>
          </div>
          {actions && <div className="kds-card__actions">{actions}</div>}
        </header>
      )}
      <div className="kds-card__body">{children}</div>
    </section>
  );
}
