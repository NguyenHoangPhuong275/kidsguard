import { Link } from 'react-router-dom';
import {
  computeQuotaMetrics,
  formatDuration,
  hasDemoLabel,
} from '../../utils/format.js';
import { QuotaBullet } from '../charts/QuotaBullet.jsx';
import { RadialQuotaRing } from '../charts/RadialQuotaRing.jsx';
import { Avatar } from '../ui/Avatar.jsx';
import { Badge } from '../ui/Badge.jsx';
import { Icon } from '../ui/Icon.jsx';
import { SegmentedControl } from '../ui/SegmentedControl.jsx';
import { SelectMenu } from '../ui/SelectMenu.jsx';

const DAY_WINDOW_OPTIONS = [
  { value: 7, label: '7 ngày' },
  { value: 14, label: '14 ngày' },
  { value: 30, label: '30 ngày' },
];

const DATA_SOURCE_OPTIONS = [
  { value: 'mock', label: 'Nguồn: Dữ liệu mẫu', icon: 'sparkles' },
  { value: 'agent', label: 'Nguồn: Thiết bị trẻ', icon: 'smartphone' },
];

export function ChildCommandCard({
  child,
  usage,
  usageRefreshing = false,
  days,
  onDaysChange,
  activeSource,
  activeSourceLabel,
  onSourceChange,
  dailyLimitMinutes,
  todayUsedSeconds,
}) {
  const safeTodayUsed = Math.max(0, Number(todayUsedSeconds) || 0);
  const quota = computeQuotaMetrics(safeTodayUsed, dailyLimitMinutes);

  return (
    <section
      className="kds-card kds-card--flush kds-detail__command-card"
      aria-label="Tổng quan hồ sơ trẻ"
    >
      <div className="kds-detail__hero">
        <div className="kds-detail__hero-main">
          <Link to="/children" className="kds-detail__breadcrumb">
            <Icon name="chevron-left" size={14} />
            <span>Hồ sơ trẻ</span>
          </Link>

          <div className="kds-detail__hero-id">
            <Avatar name={child.display_name} seed={child.id} size="lg" />
            <div className="kds-detail__hero-copy">
              <div className="kds-detail__title-row">
                <h1 className="kds-page-header__title">{child.display_name}</h1>
                {child.is_demo && !hasDemoLabel(child.display_name) && (
                  <Badge tone="neutral">Demo</Badge>
                )}
                <Badge tone="accent">Nguồn: {activeSourceLabel}</Badge>
                {child.primary_source_locked && <Badge tone="warn">Đã khóa thủ công</Badge>}
              </div>

              <div className="kds-detail__hero-meta">
                <span className={child.google_email ? 'kds-mono' : ''}>
                  {child.google_email || 'Chưa gắn email'}
                </span>
                <span className="kds-detail__meta-dot" aria-hidden="true" />
                <span className="kds-detail__meta-tz">
                  <Icon name="globe" size={12} />
                  <span className="kds-mono">{child.effective_timezone}</span>
                </span>
              </div>
            </div>
          </div>
        </div>

        <div className="kds-detail__hero-controls">
          <SegmentedControl
            options={DAY_WINDOW_OPTIONS}
            value={days}
            onChange={onDaysChange}
            ariaLabel="Khoảng ngày"
            className="kds-detail__segment"
          />

          <SelectMenu
            ariaLabel="Chọn nguồn dữ liệu để xem"
            className="kds-detail__source-select"
            options={DATA_SOURCE_OPTIONS}
            value={activeSource}
            onChange={onSourceChange}
            align="right"
          />

          <Link to={`/rules?childId=${child.id}`} className="kds-btn kds-detail__rules-btn">
            <Icon name="sliders" size={15} />
            <span>Chỉnh quy tắc</span>
          </Link>
        </div>
      </div>

      <div className={`kds-detail__kpis ${usageRefreshing ? 'kds-refreshing' : ''}`.trim()}>
        <div className="kds-detail__kpi-cell">
          <div className="kds-detail__kpi">
            <div className="kds-detail__kpi-head">
              <span className="kds-detail__kpi-label">
                Hôm nay · <span className="kds-num">{child.today_date}</span>
              </span>
              <span className="kds-detail__kpi-source">{activeSourceLabel}</span>
            </div>

            <div className="kds-detail__kpi-ring-row">
              <RadialQuotaRing
                size={58}
                percent={quota.percent}
                hasLimit={quota.hasLimit}
                overLimit={quota.isOver}
                warn={quota.isWarn}
                ariaLabel={
                  quota.hasLimit
                    ? `Đã dùng ${quota.percent}% giới hạn hôm nay`
                    : 'Chưa đặt giới hạn ngày'
                }
              />

              <div className="kds-detail__kpi-metric-copy">
                <span className="kds-detail__kpi-val kds-num">{formatDuration(safeTodayUsed)}</span>
                {quota.hasLimit && (
                  <span
                    className={`kds-detail__kpi-delta kds-detail__kpi-delta--${quota.tone} kds-num`}
                  >
                    {quota.isOver
                      ? `Vượt +${formatDuration(quota.excessSeconds)}`
                      : quota.isWarn
                        ? 'Gần giới hạn'
                        : 'Trong giới hạn'}
                  </span>
                )}
              </div>
            </div>

            <QuotaBullet usedSeconds={safeTodayUsed} limitMinutes={dailyLimitMinutes} />
          </div>
        </div>

        <div className="kds-detail__kpi-cell">
          <div className="kds-detail__kpi">
            <div className="kds-detail__kpi-head">
              <span className="kds-detail__kpi-label">Tổng {days} ngày</span>
              <span
                className="kds-detail__kpi-medallion kds-detail__kpi-medallion--accent"
                aria-hidden="true"
              >
                <Icon name="activity" size={15} />
              </span>
            </div>

            <span className="kds-detail__kpi-val kds-num">
              {formatDuration(usage?.summary?.total_foreground_seconds)}
            </span>

            <div className="kds-detail__kpi-footer-chips">
              <span className="kds-detail__kpi-pill">
                <span>Trung bình</span>
                <strong className="kds-num">
                  {formatDuration(usage?.summary?.average_foreground_seconds)}/ngày
                </strong>
              </span>
            </div>
          </div>
        </div>

        <div className="kds-detail__kpi-cell">
          <div className="kds-detail__kpi">
            <div className="kds-detail__kpi-head">
              <span className="kds-detail__kpi-label">Ngày dùng cao nhất</span>
              <span
                className="kds-detail__kpi-medallion kds-detail__kpi-medallion--warn"
                aria-hidden="true"
              >
                <Icon name="trending-up" size={15} />
              </span>
            </div>

            <span className="kds-detail__kpi-val kds-num">
              {formatDuration(usage?.summary?.peak_foreground_seconds)}
            </span>

            <div className="kds-detail__kpi-footer-chips">
              <span className="kds-detail__kpi-pill kds-num">
                <Icon name="calendar" size={12} />
                <span>{usage?.summary?.peak_date || 'Chưa có dữ liệu'}</span>
              </span>
              {child.unread_alerts_count > 0 && (
                <Badge tone="danger">{child.unread_alerts_count} chưa đọc</Badge>
              )}
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
