import { formatDuration } from '../../utils/format.js';
import { Icon } from '../ui/Icon.jsx';

export function ChildrenKpiStrip({
  realCount,
  demoCount,
  realTodaySec,
  demoTodaySec,
  realRules,
  demoRules,
  totalActiveRules,
  totalDevices,
  refreshing = false,
}) {
  return (
    <section
      className={`kds-children__strip ${refreshing ? 'kds-refreshing' : ''}`.trim()}
      aria-label="Tổng quan hồ sơ gia đình"
    >
      <article className="kds-children__kpi">
        <div className="kds-children__kpi-head">
          <span className="kds-children__kpi-label">Hồ sơ thật</span>
          <span className="kds-children__kpi-icon kds-children__kpi-icon--safe" aria-hidden="true">
            <Icon name="shield" size={16} />
          </span>
        </div>
        <strong className="kds-children__kpi-val kds-num">{realCount}</strong>
        <span className="kds-children__kpi-sub kds-num">
          {formatDuration(realTodaySec)} hôm nay
        </span>
      </article>

      <article className="kds-children__kpi">
        <div className="kds-children__kpi-head">
          <span className="kds-children__kpi-label">Hồ sơ mẫu</span>
          <span
            className="kds-children__kpi-icon kds-children__kpi-icon--accent"
            aria-hidden="true"
          >
            <Icon name="users" size={16} />
          </span>
        </div>
        <strong className="kds-children__kpi-val kds-num">{demoCount}</strong>
        <span className="kds-children__kpi-sub kds-num">
          {formatDuration(demoTodaySec)} hôm nay
        </span>
      </article>

      <article className="kds-children__kpi">
        <div className="kds-children__kpi-head">
          <span className="kds-children__kpi-label">Quy tắc đang bật</span>
          <span className="kds-children__kpi-icon kds-children__kpi-icon--warn" aria-hidden="true">
            <Icon name="sliders" size={16} />
          </span>
        </div>
        <strong className="kds-children__kpi-val kds-num">{totalActiveRules}</strong>
        <span className="kds-children__kpi-sub kds-num">
          {realRules} thật · {demoRules} mẫu
        </span>
      </article>

      <article className="kds-children__kpi">
        <div className="kds-children__kpi-head">
          <span className="kds-children__kpi-label">Thiết bị đang gắn</span>
          <span
            className="kds-children__kpi-icon kds-children__kpi-icon--neutral"
            aria-hidden="true"
          >
            <Icon name="smartphone" size={16} />
          </span>
        </div>
        <strong className="kds-children__kpi-val kds-num">{totalDevices}</strong>
        <span className="kds-children__kpi-sub">Sẵn sàng ghép máy Android</span>
      </article>
    </section>
  );
}
