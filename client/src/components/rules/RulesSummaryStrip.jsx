export function RulesSummaryStrip({ summary }) {
  return (
    <div className="kds-rules__summary-strip" aria-label="Tóm tắt quy tắc cảnh báo">
      <span className="kds-rules__summary-item">
        <span className="kds-rules__summary-dot kds-rules__summary-dot--accent" aria-hidden="true" />
        Đang bật{' '}
        <strong className="kds-rules__summary-val kds-num">
          {summary.enabled}/{summary.total}
        </strong>
      </span>
      <span className="kds-rules__summary-sep" aria-hidden="true" />
      <span className="kds-rules__summary-item">
        <span className="kds-rules__summary-dot kds-rules__summary-dot--warn" aria-hidden="true" />
        Giới hạn <strong className="kds-rules__summary-val kds-num">{summary.limits}</strong>
      </span>
      <span className="kds-rules__summary-sep" aria-hidden="true" />
      <span className="kds-rules__summary-item">
        <span className="kds-rules__summary-dot kds-rules__summary-dot--danger" aria-hidden="true" />
        Cảnh báo app <strong className="kds-rules__summary-val kds-num">{summary.watched}</strong>
      </span>
      <span className="kds-rules__summary-sep" aria-hidden="true" />
      <span className="kds-rules__summary-item">
        <span
          className="kds-rules__summary-dot kds-rules__summary-dot--neutral"
          aria-hidden="true"
        />
        Lịch <strong className="kds-rules__summary-val kds-num">{summary.schedules}</strong>
      </span>
    </div>
  );
}
