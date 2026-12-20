import { useCallback } from 'react';
import { Link } from 'react-router-dom';
import { preloadRoute } from '../../routes/loaders.js';
import {
  formatChildStatus,
  formatDataSource,
  formatDuration,
  hasDemoLabel,
} from '../../utils/format.js';
import { Avatar } from '../ui/Avatar.jsx';
import { Badge } from '../ui/Badge.jsx';
import { Button } from '../ui/Button.jsx';
import { Icon } from '../ui/Icon.jsx';

export function ChildrenGroupSheet({
  headingId,
  title,
  rows,
  todaySec,
  listLabel,
  onEdit,
  onDelete,
}) {
  const preloadDetail = useCallback(() => preloadRoute('/children/:id'), []);

  return (
    <section className="kds-children__group" aria-labelledby={headingId}>
      <div className="kds-children__sheet">
        <div className="kds-children__sheet-head">
          <div className="kds-section-head__left">
            <h2 id={headingId} className="kds-section-head__title">
              {title}
            </h2>
            <Badge variant="outline">{rows.length} hồ sơ</Badge>
          </div>
          <span className="kds-section-head__sub kds-num">
            {formatDuration(todaySec)} hôm nay
          </span>
        </div>

        <div className="kds-children__col-head" aria-hidden="true">
          <span>HỒ SƠ</span>
          <span>PHÂN LOẠI &amp; NGUỒN</span>
          <span>MÚI GIỜ &amp; THIẾT BỊ</span>
          <span>HÔM NAY</span>
          <span>QUY TẮC</span>
          <span className="kds-children__col-head-actions">THAO TÁC</span>
        </div>

        <div className="kds-children__list" role="list" aria-label={listLabel}>
          {rows.map((row) => (
            <article
              key={row.id}
              role="listitem"
              data-child-card={row.display_name}
              className="kds-children__row"
            >
              <div className="kds-children__col-id">
                <Avatar name={row.display_name} seed={row.id} size="md" />
                <div className="kds-children__name-cell">
                  <Link
                    to={`/children/${row.id}`}
                    className="kds-inline-link kds-children__name-link"
                    onMouseEnter={preloadDetail}
                    onFocus={preloadDetail}
                  >
                    {row.display_name}
                  </Link>
                  <div className="kds-children__sub">
                    <span className={row.google_email ? 'kds-mono' : ''}>
                      {row.google_email || 'Chưa gắn email'}
                    </span>
                    {row.birth_year ? (
                      <span className="kds-num">{` · ${row.birth_year}`}</span>
                    ) : null}
                  </div>
                </div>
              </div>

              <div className="kds-children__col-badges">
                {row.is_demo ? (
                  !hasDemoLabel(row.display_name) && (
                    <Badge tone="neutral" variant="outline">
                      Demo
                    </Badge>
                  )
                ) : (
                  <Badge tone="ok">Hồ sơ thật</Badge>
                )}
                {row.status !== 'active' && (
                  <Badge tone="warn">{formatChildStatus(row.status)}</Badge>
                )}
                <Badge variant="outline">{formatDataSource(row.primary_source)}</Badge>
                {row.primary_source_locked && <Badge tone="warn">Đã khóa thủ công</Badge>}
              </div>

              <div className="kds-children__col-tz">
                <span className="kds-children__mobile-label">Thiết bị</span>
                <span className="kds-children__tz kds-mono" title={row.effective_timezone}>
                  {row.effective_timezone || '—'}
                </span>
                <span className="kds-children__devices kds-num">
                  {row.devices_count ?? 0} thiết bị
                </span>
              </div>

              <div className="kds-children__col-today">
                <span className="kds-children__mobile-label">Hôm nay</span>
                <strong className="kds-children__metric-val kds-num">
                  {formatDuration(row.today_foreground_seconds)}
                </strong>
                <span className="kds-children__metric-sub kds-num">
                  {row.today_launches ?? 0} lượt mở
                </span>
              </div>

              <div className="kds-children__col-rules">
                <span className="kds-children__mobile-label">Quy tắc</span>
                <strong className="kds-children__metric-val kds-num">
                  {row.active_rules_count ?? 0}
                </strong>
                <span className="kds-children__metric-sub">Đang bật</span>
              </div>

              <div className="kds-children__col-actions">
                <Link
                  to={`/children/${row.id}`}
                  className="kds-btn kds-btn--ghost kds-btn--compact kds-children__action-btn"
                  onMouseEnter={preloadDetail}
                  onFocus={preloadDetail}
                >
                  <Icon name="eye" size={15} />
                  Xem
                </Link>
                <Button
                  variant="ghost"
                  size="compact"
                  className="kds-children__action-btn"
                  onClick={() => onEdit(row)}
                >
                  <Icon name="pencil" size={15} />
                  Sửa
                </Button>
                <Button
                  variant="danger-ghost"
                  size="compact"
                  className="kds-children__action-btn"
                  onClick={() => onDelete(row)}
                >
                  <Icon name="trash" size={15} />
                  Xóa
                </Button>
              </div>
            </article>
          ))}
        </div>
      </div>
    </section>
  );
}
