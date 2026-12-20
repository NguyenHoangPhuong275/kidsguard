import { useCallback } from 'react';
import { Link } from 'react-router-dom';
import { preloadRoute } from '../../routes/loaders.js';
import {
  ALERT_TYPE_LABELS,
  formatDateTime,
  getAlertSeverityTone,
} from '../../utils/format.js';
import { Badge } from '../ui/Badge.jsx';
import { Card } from '../ui/Card.jsx';
import { Icon } from '../ui/Icon.jsx';

export function LiveAlertsFeedCard({ alerts = [], unreadCount = 0, timeZone }) {
  const preloadAlerts = useCallback(() => preloadRoute('/alerts'), []);

  return (
    <Card
      className="kds-card--flush kds-overview__alerts-card"
      icon={<Icon name="bell" size={16} />}
      title="Cảnh báo gần đây"
      subtitle={
        unreadCount > 0
          ? `${unreadCount} cảnh báo cần phụ huynh xem`
          : 'Tự ghi nhận khi trẻ vượt quy tắc đang bật'
      }
      actions={
        <Link
          to="/alerts"
          className="kds-btn kds-btn--ghost kds-btn--compact"
          onMouseEnter={preloadAlerts}
          onFocus={preloadAlerts}
        >
          <span>Xem tất cả</span>
          <Icon name="chevron-right" size={14} />
        </Link>
      }
    >
      {alerts.length === 0 ? (
        <div className="kds-overview__alerts-empty">
          <span className="kds-overview__alerts-ok-icon" aria-hidden="true">
            <Icon name="check-circle" size={18} />
          </span>
          <div>
            <p className="kds-empty__title">Chưa có cảnh báo nào</p>
            <p className="kds-field__hint">Tất cả hồ sơ hiện nằm trong ngưỡng an toàn.</p>
          </div>
        </div>
      ) : (
        <ul className="kds-overview__timeline">
          {alerts.map((alert) => {
            const severityTone = getAlertSeverityTone(alert.severity);

            return (
              <li
                key={alert.id}
                className={`kds-overview__tl-item ${alert.is_read ? '' : 'kds-overview__tl-item--unread'}`.trim()}
              >
                <span
                  className={`kds-overview__tl-dot kds-overview__tl-dot--${severityTone}`}
                  aria-hidden="true"
                />
                <div className="kds-overview__tl-body">
                  <div className="kds-overview__tl-head">
                    <Badge tone={severityTone} className="kds-overview__tl-badge">
                      {ALERT_TYPE_LABELS[alert.type] || alert.type}
                    </Badge>
                    <span className="kds-overview__tl-time kds-num">
                      {formatDateTime(alert.created_at, timeZone)}
                    </span>
                  </div>
                  <p className="kds-overview__tl-msg">{alert.message}</p>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </Card>
  );
}
