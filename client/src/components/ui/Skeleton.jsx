export function PageSkeleton({ label = 'Đang tải dữ liệu...', variant = 'default' }) {
  return (
    <div className="kds-skeleton" role="status">
      <span className="kds-sr-only">{label}</span>

      <div className="kds-skeleton-card" aria-hidden="true">
        <div className="kds-skeleton-line kds-skeleton-line--title" />
        <div className="kds-skeleton-line kds-skeleton-line--short" />
      </div>

      {variant === 'overview' && (
        <>
          <div className="kds-skeleton-grid" aria-hidden="true">
            <div className="kds-skeleton-card">
              <div className="kds-skeleton-line kds-skeleton-line--short" />
              <div className="kds-skeleton-line kds-skeleton-line--title" />
              <div className="kds-skeleton-row" />
            </div>
            <div className="kds-skeleton-card">
              <div className="kds-skeleton-line kds-skeleton-line--short" />
              <div className="kds-skeleton-line kds-skeleton-line--title" />
              <div className="kds-skeleton-row" />
            </div>
          </div>
          <div className="kds-skeleton-grid" aria-hidden="true">
            <div className="kds-skeleton-card">
              <div className="kds-skeleton-row" />
              <div className="kds-skeleton-row" />
              <div className="kds-skeleton-row" />
            </div>
            <div className="kds-skeleton-card">
              <div className="kds-skeleton-row" />
              <div className="kds-skeleton-row" />
              <div className="kds-skeleton-row" />
            </div>
          </div>
        </>
      )}

      {variant === 'detail' && (
        <>
          <div className="kds-skeleton-grid" aria-hidden="true">
            <div className="kds-skeleton-card">
              <div className="kds-skeleton-line kds-skeleton-line--short" />
              <div className="kds-skeleton-row" />
              <div className="kds-skeleton-row" />
            </div>
            <div className="kds-skeleton-card">
              <div className="kds-skeleton-line kds-skeleton-line--short" />
              <div className="kds-skeleton-row" />
              <div className="kds-skeleton-row" />
            </div>
          </div>
          <div className="kds-skeleton-card" aria-hidden="true">
            <div className="kds-skeleton-line kds-skeleton-line--short" />
            <div className="kds-skeleton-row" />
            <div className="kds-skeleton-row" />
            <div className="kds-skeleton-row" />
          </div>
        </>
      )}

      {variant === 'list' && (
        <div className="kds-skeleton-card" aria-hidden="true">
          <div className="kds-skeleton-row" />
          <div className="kds-skeleton-row" />
          <div className="kds-skeleton-row" />
          <div className="kds-skeleton-row" />
        </div>
      )}

      {variant !== 'overview' && variant !== 'detail' && variant !== 'list' && (
        <div className="kds-skeleton-grid" aria-hidden="true">
          <div className="kds-skeleton-card">
            <div className="kds-skeleton-line kds-skeleton-line--short" />
            <div className="kds-skeleton-row" />
            <div className="kds-skeleton-row" />
          </div>
          <div className="kds-skeleton-card">
            <div className="kds-skeleton-line kds-skeleton-line--short" />
            <div className="kds-skeleton-row" />
            <div className="kds-skeleton-row" />
          </div>
        </div>
      )}
    </div>
  );
}

export function TableSkeleton({ label = 'Đang tải danh sách...', rows = 4 }) {
  const count = Math.max(1, Number(rows) || 4);
  return (
    <div className="kds-skeleton-stack" role="status">
      <span className="kds-sr-only">{label}</span>
      {Array.from({ length: count }, (_, idx) => (
        <div key={idx} className="kds-skeleton-row" aria-hidden="true" />
      ))}
    </div>
  );
}
