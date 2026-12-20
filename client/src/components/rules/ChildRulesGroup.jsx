import {
  formatRuleParts,
  hasDemoLabel,
  RULE_TYPE_LABELS,
  RULE_TYPE_TONES,
} from '../../utils/format.js';
import { Avatar } from '../ui/Avatar.jsx';
import { Badge } from '../ui/Badge.jsx';
import { Button } from '../ui/Button.jsx';
import { Icon } from '../ui/Icon.jsx';
import { Switch } from '../ui/Switch.jsx';

export function ChildRulesGroup({
  group,
  busyRuleIds,
  onAddForChild,
  onToggle,
  onEdit,
  onDelete,
}) {
  const showDemoBadge = group.childIsDemo && !hasDemoLabel(group.childName);

  return (
    <section className="kds-rules__group" aria-label={`Quy tắc của ${group.childName}`}>
      <header className="kds-rules__group-head">
        <div className="kds-rules__group-child">
          <Avatar name={group.childName} seed={group.childId} size="sm" />
          <h2 className="kds-rules__group-name">{group.childName}</h2>
          {showDemoBadge && (
            <Badge tone="neutral" variant="outline">
              Demo
            </Badge>
          )}
        </div>

        <div className="kds-rules__group-meta">
          <span className="kds-rules__group-count kds-num">
            {group.enabledCount}/{group.items.length} đang bật
          </span>
          <Button variant="ghost" size="compact" onClick={() => onAddForChild(group.childId)}>
            <Icon name="plus" size={14} />
            Thêm
          </Button>
        </div>
      </header>

      <ul
        className="kds-rules__list"
        role="list"
        aria-label={`Danh sách quy tắc của ${group.childName}`}
      >
        {group.items.map((row) => {
          const tone = RULE_TYPE_TONES[row.type] || 'neutral';
          const ruleLabel = RULE_TYPE_LABELS[row.type] || row.type;
          const busy = busyRuleIds.has(row.id);
          const { target, isMonoTarget, condition } = formatRuleParts(row);
          const isPackageTarget =
            isMonoTarget && (row.type === 'app_limit' || row.type === 'app_block');
          const targetClass = isPackageTarget ? 'kds-mono' : isMonoTarget ? 'kds-num' : '';

          return (
            <li
              key={row.id}
              role="listitem"
              data-rule-card={row.target_package || row.type}
              className={`kds-rules__item kds-rules__item--${tone} ${row.enabled ? '' : 'kds-rules__item--off'}`}
            >
              <div className="kds-rules__col-type">
                <Badge tone={tone}>{ruleLabel}</Badge>
              </div>

              <div className="kds-rules__col-target">
                <span className={`kds-rules__target ${targetClass}`.trim()}>{target}</span>
              </div>

              <div className="kds-rules__col-cond">
                <span className="kds-rules__condition kds-num">{condition}</span>
              </div>

              <div className="kds-rules__col-controls">
                <div className="kds-rules__switch-wrap">
                  <Switch
                    checked={Boolean(row.enabled)}
                    disabled={busy}
                    label={row.enabled ? 'Đang bật' : 'Đang tắt'}
                    ariaLabel={`${row.enabled ? 'Tắt' : 'Bật'} quy tắc ${ruleLabel} của ${group.childName}`}
                    onChange={() => onToggle(row)}
                  />
                </div>

                <span className="kds-rules__divider" aria-hidden="true" />

                <div className="kds-rules__actions">
                  <Button
                    variant="ghost"
                    size="compact"
                    disabled={busy}
                    onClick={() => onEdit(row)}
                  >
                    <Icon name="pencil" size={15} />
                    Sửa
                  </Button>
                  <Button
                    variant="danger-ghost"
                    size="compact"
                    disabled={busy}
                    onClick={() => onDelete(row)}
                  >
                    <Icon name="trash" size={15} />
                    Xóa
                  </Button>
                </div>
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
