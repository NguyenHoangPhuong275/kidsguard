import '../../styles/components/card.css';

export function Card({ title, subtitle, actions, className = '', children }) {
  return (
    <section className={`kds-card ${className}`.trim()}>
      {(title || actions) && (
        <header className="kds-card__header">
          <div className="kds-card__heading">
            {title && <h2 className="kds-card__title">{title}</h2>}
            {subtitle && <p className="kds-card__subtitle">{subtitle}</p>}
          </div>
          {actions && <div className="kds-card__actions">{actions}</div>}
        </header>
      )}
      <div className="kds-card__body">{children}</div>
    </section>
  );
}
