import '../../styles/components/page-header.css';

export function PageHeader({ title, badge = null, subtitle = '', actions = null, className = '' }) {
  return (
    <header className={`kds-page-header ${className}`.trim()}>
      <div className="kds-page-header__main">
        <div className="kds-page-header__title-row">
          <h1 className="kds-page-header__title">{title}</h1>
          {badge}
        </div>
        {subtitle && <p className="kds-page-header__subtitle">{subtitle}</p>}
      </div>
      {actions && <div className="kds-page-header__actions">{actions}</div>}
    </header>
  );
}
