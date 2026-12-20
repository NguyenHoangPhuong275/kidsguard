import '../../styles/components/alert-item.css';
import { ALERT_TYPE_LABELS, formatDateTime, hasDemoLabel } from '../../utils/format.js';
import { Badge } from '../ui/Badge.jsx';

export function AlertItem({ alert, timeZone, showChildBadge = false, action = null }) {
  const severityTone =
    alert.severity === 'critical' ? 'danger' : alert.severity === 'warning' ? 'warn' : 'accent';
  const showDemoTag =
    Boolean(alert.child_is_demo) &&
    !hasDemoLabel(alert.message) &&
    !(showChildBadge && hasDemoLabel(alert.child_name));

  return (
    <li
      className={`kds-alert-item kds-alert-item--${severityTone} ${alert.is_read ? '' : 'kds-alert-item--unread'}`.trim()}
    >
      <div className="kds-alert-item__content">
        <div className="kds-alert-item__head">
          <Badge tone={severityTone}>{ALERT_TYPE_LABELS[alert.type] || alert.type}</Badge>
          {showChildBadge && alert.child_name && (
            <span className="kds-alert-item__child">{alert.child_name}</span>
          )}
          {showDemoTag && (
            <Badge tone="neutral" variant="outline">
              Demo
            </Badge>
          )}
          {!alert.is_read && (
            <span className="kds-alert-item__unread">
              <span className="kds-alert-item__unread-mark" aria-hidden="true" />
              Chưa đọc
            </span>
          )}
        </div>
        <p className="kds-alert-item__msg">{alert.message}</p>
        <span className="kds-alert-item__time kds-mono">
          {formatDateTime(alert.created_at, timeZone)}
        </span>
      </div>
      {action && <div className="kds-alert-item__action">{action}</div>}
    </li>
  );
}
