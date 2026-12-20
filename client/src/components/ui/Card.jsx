import '../../styles/components/card.css';

export function Card({
  title,
  subtitle,
  actions,
  icon = null,
  className = '',
  children,
  ...props
}) {
  const classes = ['kds-card', className].filter(Boolean).join(' ');

  return (
    <section className={classes} {...props}>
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
