import { Link } from 'react-router-dom';
import {
  describeRuleSummary,
  formatDateTime,
  formatDevicePlatform,
  hasDemoLabel,
  RULE_TYPE_LABELS,
  RULE_TYPE_TONES,
} from '../../utils/format.js';
import { Badge } from '../ui/Badge.jsx';
import { Card } from '../ui/Card.jsx';
import { Icon } from '../ui/Icon.jsx';

export function ChildRulesAndDevices({ child }) {
  return (
    <div className="kds-detail__bottom-side">
      <Card
        className="kds-card--flush"
        title="Quy tắc hiện tại"
        subtitle="Chỉ gửi cảnh báo, chưa khóa máy"
        actions={
          <Link
            to={`/rules?childId=${child.id}`}
            className="kds-btn kds-btn--ghost kds-btn--compact"
          >
            <span>Quản lý</span>
            <Icon name="chevron-right" size={14} />
          </Link>
        }
      >
        {child.rules.length === 0 ? (
          <div className="kds-detail__pad">
            <div className="kds-empty">
              <p className="kds-empty__title">Chưa có quy tắc nào</p>
            </div>
          </div>
        ) : (
          <ul className="kds-detail__list">
            {child.rules.map((r) => (
              <li key={r.id} className="kds-detail__rule-item">
                <div className="kds-detail__rule-head">
                  <Badge tone={RULE_TYPE_TONES[r.type] || 'neutral'}>
                    {RULE_TYPE_LABELS[r.type] || r.type}
                  </Badge>
                  <Badge tone={r.enabled ? 'ok' : 'neutral'}>
                    {r.enabled ? 'Đang bật' : 'Đang tắt'}
                  </Badge>
                </div>
                <p className="kds-detail__rule-summary">{describeRuleSummary(r)}</p>
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Card
        className="kds-card--flush"
        title="Thiết bị đang gắn"
        subtitle="Ghép thiết bị Android sẽ mở ở bản kế tiếp"
        icon={<Icon name="smartphone" size={16} />}
      >
        {child.devices.length === 0 ? (
          <div className="kds-detail__pad">
            <div className="kds-empty">
              <p className="kds-empty__title">Chưa có thiết bị nào</p>
            </div>
          </div>
        ) : (
          <ul className="kds-detail__device-list">
            {child.devices.map((d) => (
              <li key={d.id} className="kds-detail__device-strip">
                <div className="kds-detail__device-id">
                  <span className="kds-detail__device-badge" aria-hidden="true">
                    <Icon name="smartphone" size={15} />
                  </span>
                  <span className="kds-detail__device-name">{d.name}</span>
                  <Badge tone="neutral">{formatDevicePlatform(d.platform)}</Badge>
                  {d.is_demo && !hasDemoLabel(d.name) && <Badge tone="neutral">Demo</Badge>}
                </div>

                <div className="kds-detail__device-meta">
                  <span className="kds-detail__device-seen">
                    Cập nhật:{' '}
                    <span className="kds-num">
                      {formatDateTime(d.last_seen_at, child.effective_timezone)}
                    </span>
                  </span>
                  {d.battery_level !== null && d.battery_level !== undefined && (
                    <span className="kds-detail__battery kds-num">
                      <Icon name="battery" size={14} />
                      <span>Pin {d.battery_level}%</span>
                    </span>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}
