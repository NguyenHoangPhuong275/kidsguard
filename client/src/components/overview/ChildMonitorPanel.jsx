import { useCallback } from 'react';
import { Link } from 'react-router-dom';
import { preloadRoute } from '../../routes/loaders.js';
import {
  computeQuotaMetrics,
  formatDataSource,
  formatDuration,
} from '../../utils/format.js';
import { QuotaBullet } from '../charts/QuotaBullet.jsx';
import { RadialQuotaRing } from '../charts/RadialQuotaRing.jsx';
import { Avatar } from '../ui/Avatar.jsx';
import { Badge } from '../ui/Badge.jsx';
import { Icon } from '../ui/Icon.jsx';

function computeSharedScaleMax(childrenList) {
  let maxChildRatio = 0;
  for (const child of childrenList) {
    const quota = computeQuotaMetrics(child.today_foreground_seconds, child.daily_limit_minutes);
    if (quota.hasLimit && quota.ratio > maxChildRatio) {
      maxChildRatio = quota.ratio;
    }
  }
  return maxChildRatio > 1 ? Math.ceil(maxChildRatio * 2) / 2 : 1;
}

function getChildQuotaStatus(quota) {
  if (!quota.hasLimit) return null;
  if (quota.isOver) {
    return { tone: 'danger', label: `Vượt +${formatDuration(quota.excessSeconds)}` };
  }
  if (quota.isWarn) {
    return { tone: 'warn', label: 'Gần giới hạn' };
  }
  return { tone: 'ok', label: 'Trong hạn' };
}

export function ChildMonitorPanel({
  label,
  count,
  badgeTone = 'accent',
  manageTo = '/children',
  childrenList,
}) {
  const sharedScaleMax = computeSharedScaleMax(childrenList);
  const preloadDetail = useCallback(() => preloadRoute('/children/:id'), []);
  const preloadManage = useCallback(() => preloadRoute(manageTo), [manageTo]);

  return (
    <section className="kds-card kds-card--flush kds-overview__cohort-panel" aria-label={label}>
      <header className="kds-overview__panel-head">
        <div className="kds-overview__panel-title-wrap">
          <span className="kds-overview__band-label">{label}</span>
          <Badge tone={badgeTone}>{count}</Badge>
        </div>
        <Link
          to={manageTo}
          className="kds-btn kds-btn--ghost kds-btn--compact"
          onMouseEnter={preloadManage}
          onFocus={preloadManage}
        >
          <span>Quản lý</span>
          <Icon name="chevron-right" size={14} />
        </Link>
      </header>

      <div className="kds-overview__child-list" data-count={childrenList.length}>
        {childrenList.map((child) => {
          const quota = computeQuotaMetrics(
            child.today_foreground_seconds,
            child.daily_limit_minutes
          );
          const status = getChildQuotaStatus(quota);

          return (
            <article key={child.id} className="kds-overview__child-row">
              <div className="kds-overview__child-top">
                <div className="kds-overview__child-id">
                  <Avatar name={child.display_name} seed={child.id} size="md" />
                  <div className="kds-overview__child-meta">
                    <Link
                      to={`/children/${child.id}`}
                      className="kds-overview__child-name"
                      onMouseEnter={preloadDetail}
                      onFocus={preloadDetail}
                    >
                      {child.display_name}
                    </Link>
                    {!child.is_demo && (
                      <span className="kds-overview__source-tag">
                        {formatDataSource(child.primary_source)}
                      </span>
                    )}
                    {status && (
                      <span
                        className={`kds-overview__status-tag kds-overview__status-tag--${status.tone} kds-num`}
                      >
                        {status.label}
                      </span>
                    )}
                  </div>
                </div>

                <div className="kds-overview__child-right-meta">
                  {child.unread_alerts_count > 0 && (
                    <Badge tone="danger">{child.unread_alerts_count} chưa đọc</Badge>
                  )}
                  <Link
                    to={`/children/${child.id}`}
                    className="kds-overview__detail-link"
                    onMouseEnter={preloadDetail}
                    onFocus={preloadDetail}
                  >
                    <span>Chi tiết</span>
                    <Icon name="arrow-right" size={14} />
                  </Link>
                </div>
              </div>

              <div className="kds-overview__child-main">
                <div className="kds-overview__child-metric-row">
                  <RadialQuotaRing
                    size={54}
                    percent={quota.percent}
                    hasLimit={quota.hasLimit}
                    overLimit={quota.isOver}
                    warn={quota.isWarn}
                  />
                  <div className="kds-overview__child-metric-copy">
                    <span className="kds-overview__child-time kds-num">
                      {formatDuration(child.today_foreground_seconds)}
                    </span>
                    <span className="kds-overview__app-chip">
                      {child.top_app ? (
                        <>
                          <strong>{child.top_app.app_name}</strong>
                          <span className="kds-overview__chip-sep" aria-hidden="true" />
                          <span className="kds-num">
                            {formatDuration(child.top_app.foreground_seconds)}
                          </span>
                          <span className="kds-overview__chip-sep" aria-hidden="true" />
                          <span className="kds-num">{child.today_launches} lượt mở</span>
                        </>
                      ) : (
                        <>
                          <span>Chưa có ứng dụng</span>
                          <span className="kds-overview__chip-sep" aria-hidden="true" />
                          <span className="kds-num">{child.today_launches} lượt mở</span>
                        </>
                      )}
                    </span>
                  </div>
                </div>

                <div className="kds-overview__child-bullet">
                  <QuotaBullet
                    usedSeconds={child.today_foreground_seconds}
                    limitMinutes={child.daily_limit_minutes}
                    scaleMaxRatio={sharedScaleMax}
                  />
                </div>
              </div>
            </article>
          );
        })}
      </div>
    </section>
  );
}
