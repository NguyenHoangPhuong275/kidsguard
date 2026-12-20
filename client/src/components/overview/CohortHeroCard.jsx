import { computeQuotaMetrics, formatDuration } from '../../utils/format.js';
import { RadialQuotaRing } from '../charts/RadialQuotaRing.jsx';
import { Badge } from '../ui/Badge.jsx';
import { Card } from '../ui/Card.jsx';

const SHARE_BAR_COLORS = ['#2563eb', '#6366f1', '#10b981', '#f59e0b'];

function computeCohortRing(childrenList) {
  let usedWithLimit = 0;
  let totalLimitMin = 0;
  for (const child of childrenList) {
    const limitMin = Number(child.daily_limit_minutes) || 0;
    if (limitMin > 0) {
      totalLimitMin += limitMin;
      usedWithLimit += Math.max(0, Number(child.today_foreground_seconds) || 0);
    }
  }
  return computeQuotaMetrics(usedWithLimit, totalLimitMin);
}

export function CohortHeroCard({
  title,
  badgeTone = null,
  badgeLabel = null,
  subtitle = '',
  summary,
  childrenList,
  unreadAlertsCount = null,
  compact = false,
  headerAction = null,
  className = '',
}) {
  const totalSec = Number(summary.total_foreground_seconds) || 0;
  const overLimitCount = Number(summary.over_limit_count) || 0;
  const cohortUnread =
    unreadAlertsCount !== null && unreadAlertsCount !== undefined
      ? Number(unreadAlertsCount) || 0
      : childrenList.reduce((acc, c) => acc + (Number(c.unread_alerts_count) || 0), 0);
  const ring = computeCohortRing(childrenList);

  return (
    <Card
      className={`kds-overview__hero-card ${compact ? 'kds-overview__hero-card--compact' : ''} ${className}`.trim()}
    >
      <div className="kds-overview__hero-top">
        <div className="kds-overview__hero-title-wrap">
          <h2 className="kds-overview__sheet-title">{title}</h2>
          {badgeLabel && <Badge tone={badgeTone || 'neutral'}>{badgeLabel}</Badge>}
        </div>
        {headerAction}
      </div>

      <div className="kds-overview__hero-main">
        <div className="kds-overview__hero-figure">
          <span className="kds-overview__hero-overline">TỔNG THỜI GIAN HÔM NAY</span>
          <strong className="kds-overview__kpi-hero kds-num">{formatDuration(totalSec)}</strong>
          {subtitle && <p className="kds-overview__hero-sub">{subtitle}</p>}
        </div>

        <RadialQuotaRing
          size={compact ? 64 : 76}
          percent={ring.percent}
          hasLimit={ring.hasLimit}
          overLimit={ring.isOver}
          warn={ring.isWarn}
          ariaLabel={
            ring.hasLimit
              ? `Mức sử dụng chung của nhóm: ${ring.percent}% giới hạn ngày`
              : 'Nhóm chưa đặt giới hạn ngày'
          }
        />
      </div>

      <div className={`kds-overview__stat-tiles ${compact ? 'kds-overview__stat-tiles--three' : ''}`.trim()}>
        <div className="kds-overview__stat-tile">
          <span className="kds-overview__stat-label">Hồ sơ</span>
          <strong className="kds-overview__stat-val kds-num">{summary.children_count}</strong>
        </div>
        <div className="kds-overview__stat-tile">
          <span className="kds-overview__stat-label">Lượt mở</span>
          <strong className="kds-overview__stat-val kds-num">{summary.total_launches}</strong>
        </div>
        <div
          className={`kds-overview__stat-tile ${overLimitCount > 0 ? 'kds-overview__stat-tile--danger' : ''}`}
        >
          <span className="kds-overview__stat-label">Vượt hạn</span>
          <strong className="kds-overview__stat-val kds-num">{overLimitCount}</strong>
        </div>
        {!compact && (
          <div
            className={`kds-overview__stat-tile ${cohortUnread > 0 ? 'kds-overview__stat-tile--danger' : ''}`}
          >
            <span className="kds-overview__stat-label">Cảnh báo</span>
            <strong className="kds-overview__stat-val kds-num">{cohortUnread}</strong>
          </div>
        )}
      </div>

      {childrenList.length > 0 && (
        <div className="kds-overview__share">
          <div className="kds-overview__share-track" aria-hidden="true">
            {totalSec > 0 &&
              childrenList.map((c, idx) => {
                const sec = Number(c.today_foreground_seconds) || 0;
                if (sec <= 0) return null;
                const pct = (sec / totalSec) * 100;
                return (
                  <div
                    key={c.id}
                    className="kds-overview__share-seg"
                    style={{
                      width: `${pct}%`,
                      backgroundColor: SHARE_BAR_COLORS[idx % SHARE_BAR_COLORS.length],
                    }}
                  />
                );
              })}
          </div>
          <div className="kds-overview__share-legend">
            {childrenList.map((c, idx) => {
              const sec = Number(c.today_foreground_seconds) || 0;
              return (
                <span key={c.id} className="kds-overview__share-item">
                  <span
                    className="kds-overview__share-dot"
                    style={{
                      backgroundColor:
                        sec > 0
                          ? SHARE_BAR_COLORS[idx % SHARE_BAR_COLORS.length]
                          : 'var(--kds-border-strong)',
                    }}
                    aria-hidden="true"
                  />
                  <span className="kds-overview__share-text">
                    {c.display_name} ·{' '}
                    <strong className="kds-overview__share-dur kds-num">
                      {formatDuration(c.today_foreground_seconds)}
                    </strong>
                  </span>
                </span>
              );
            })}
          </div>
        </div>
      )}
    </Card>
  );
}
