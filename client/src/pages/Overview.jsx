import { useCallback } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api/client.js';
import { QuotaBullet } from '../components/charts/QuotaBullet.jsx';
import { RadialQuotaRing } from '../components/charts/RadialQuotaRing.jsx';
import { Avatar } from '../components/ui/Avatar.jsx';
import { Badge } from '../components/ui/Badge.jsx';
import { Card } from '../components/ui/Card.jsx';
import { ErrorBanner } from '../components/ui/ErrorBanner.jsx';
import { Icon } from '../components/ui/Icon.jsx';
import { useAsyncData } from '../hooks/useAsyncData.js';
import { preloadRoute } from '../routes/loaders.js';
import '../styles/pages/overview.css';
import {
  ALERT_TYPE_LABELS,
  formatDataSource,
  formatDateTime,
  formatDuration,
} from '../utils/format.js';

const WARN_RATIO_THRESHOLD = 0.85;
const SHARE_BAR_COLORS = ['#2563eb', '#6366f1', '#10b981', '#f59e0b'];

function computeSharedScaleMax(childrenList) {
  let maxChildRatio = 0;
  for (const child of childrenList) {
    const limitSec = child.daily_limit_minutes ? child.daily_limit_minutes * 60 : 0;
    if (limitSec > 0) {
      const ratio = (Number(child.today_foreground_seconds) || 0) / limitSec;
      if (ratio > maxChildRatio) maxChildRatio = ratio;
    }
  }
  return maxChildRatio > 1 ? Math.ceil(maxChildRatio * 2) / 2 : 1;
}

function computeCohortRing(childrenList) {
  let usedWithLimit = 0;
  let totalLimitSec = 0;
  for (const child of childrenList) {
    const limitMin = Number(child.daily_limit_minutes) || 0;
    if (limitMin > 0) {
      totalLimitSec += limitMin * 60;
      usedWithLimit += Math.max(0, Number(child.today_foreground_seconds) || 0);
    }
  }
  if (totalLimitSec <= 0) {
    return { hasLimit: false, percent: 0, overLimit: false, warn: false };
  }
  const ratio = usedWithLimit / totalLimitSec;
  return {
    hasLimit: true,
    percent: Math.round(ratio * 100),
    overLimit: usedWithLimit > totalLimitSec,
    warn: ratio >= WARN_RATIO_THRESHOLD && usedWithLimit <= totalLimitSec,
  };
}

function getQuotaMetrics(usedSeconds, limitMinutes) {
  const used = Math.max(0, Math.round(Number(usedSeconds) || 0));
  const limitSec = limitMinutes && limitMinutes > 0 ? limitMinutes * 60 : 0;
  if (!limitSec) {
    return {
      hasLimit: false,
      percent: 0,
      overLimit: false,
      warn: false,
      status: null,
    };
  }
  const ratio = used / limitSec;
  const percent = Math.round(ratio * 100);
  const overLimit = used > limitSec;
  const warn = !overLimit && ratio >= WARN_RATIO_THRESHOLD;

  if (overLimit) {
    return {
      hasLimit: true,
      percent,
      overLimit: true,
      warn: false,
      status: { tone: 'danger', label: `Vượt +${formatDuration(used - limitSec)}` },
    };
  }
  if (warn) {
    return {
      hasLimit: true,
      percent,
      overLimit: false,
      warn: true,
      status: { tone: 'warn', label: 'Gần giới hạn' },
    };
  }
  return {
    hasLimit: true,
    percent,
    overLimit: false,
    warn: false,
    status: { tone: 'ok', label: 'Trong hạn' },
  };
}

function handleSpotlightPointerMove(event) {
  const rect = event.currentTarget.getBoundingClientRect();
  event.currentTarget.style.setProperty('--mx', `${event.clientX - rect.left}px`);
  event.currentTarget.style.setProperty('--my', `${event.clientY - rect.top}px`);
}

function CohortHeroCard({
  title,
  badgeTone = null,
  badgeLabel = null,
  subtitle = '',
  summary,
  childrenList,
  unreadAlertsCount = 0,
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
    <Card spotlight className={`kds-overview__hero-card ${compact ? 'kds-overview__hero-card--compact' : ''} ${className}`.trim()}>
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
          overLimit={ring.overLimit}
          warn={ring.warn}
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

function RealGuidedSetupCard({ showDemoLink = true, className = '' }) {
  return (
    <section
      className={`kds-card kds-card--spotlight kds-overview__setup ${className}`.trim()}
      onPointerMove={handleSpotlightPointerMove}
    >
      <div className="kds-overview__setup-top">
        <span className="kds-overview__setup-badge" aria-hidden="true">
          <Icon name="user-plus" size={18} />
        </span>
        <div className="kds-overview__setup-heading">
          <div className="kds-overview__hero-title-wrap">
            <h2 className="kds-overview__sheet-title">Hồ sơ trẻ thật</h2>
            <Badge tone="accent">Sẵn sàng</Badge>
          </div>
          <p className="kds-overview__setup-desc">
            Theo dõi độc lập, không cộng trộn với dữ liệu mẫu.
          </p>
        </div>
      </div>

      <div className="kds-overview__setup-points">
        <div className="kds-overview__setup-point">
          <Icon name="shield-check" size={15} />
          <span>Quy tắc giới hạn ngày &amp; cảnh báo ứng dụng riêng từng trẻ</span>
        </div>
        <div className="kds-overview__setup-point">
          <Icon name="smartphone" size={15} />
          <span>Sẵn sàng đồng bộ dữ liệu thiết bị Android của gia đình</span>
        </div>
      </div>

      <div className="kds-overview__setup-actions">
        <Link to="/children" className="kds-btn kds-btn--primary">
          <Icon name="plus" size={15} />
          <span>Thêm hồ sơ trẻ</span>
        </Link>
        {showDemoLink && (
          <Link to="/settings" className="kds-btn kds-btn--ghost">
            <span>Quản lý dữ liệu mẫu</span>
          </Link>
        )}
      </div>
    </section>
  );
}

function ChildMonitorPanel({ label, count, badgeTone = 'accent', manageTo = '/children', childrenList }) {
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
          const quota = getQuotaMetrics(child.today_foreground_seconds, child.daily_limit_minutes);

          return (
            <article
              key={child.id}
              className="kds-overview__child-row"
              onPointerMove={handleSpotlightPointerMove}
            >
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
                    {quota.status && (
                      <span
                        className={`kds-overview__status-tag kds-overview__status-tag--${quota.status.tone} kds-num`}
                      >
                        {quota.status.label}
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
                    overLimit={quota.overLimit}
                    warn={quota.warn}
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

function LiveAlertsFeedCard({ alerts = [], unreadCount = 0, timeZone }) {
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
            const severityTone =
              alert.severity === 'critical'
                ? 'danger'
                : alert.severity === 'warning'
                  ? 'warn'
                  : 'accent';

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

export function Overview({ onUnreadCountChange }) {
  const { data, loading, refreshing, error, reload } = useAsyncData(
    async (signal) => {
      const res = await api.getOverview({ signal });
      if (!signal.aborted) {
        onUnreadCountChange?.(res.unread_alerts_count ?? 0);
      }
      return res;
    },
    [onUnreadCountChange],
    { fallbackError: 'Không tải được dữ liệu tổng quan.' }
  );

  if (loading) {
    return (
      <div className="kds-banner" role="status">
        Đang tải tổng quan hôm nay...
      </div>
    );
  }

  if (!data) {
    return (
      <ErrorBanner
        message={error || 'Không tải được dữ liệu tổng quan.'}
        onRetry={reload}
      />
    );
  }

  const hasReal = data.real_children.length > 0;
  const hasDemo = data.demo_children.length > 0;
  const hasAnyChild = hasReal || hasDemo;

  return (
    <div className={`kds-overview ${refreshing ? 'kds-refreshing' : ''}`.trim()}>
      <ErrorBanner message={error} onRetry={reload} />

      {/* Page Intro Row — compact, zero duplicate Topbar chips */}
      <div className="kds-overview__intro">
        <div className="kds-overview__intro-copy">
          <h1 className="kds-page-header__title">Tổng quan hôm nay</h1>
          <p className="kds-page-header__subtitle kds-overview__intro-meta">
            <span className="kds-num">{data.date}</span>
            <span className="kds-overview__chip-sep" aria-hidden="true" />
            <span className="kds-mono">{data.timezone}</span>
          </p>
        </div>

        <div className="kds-overview__intro-actions">
          <Link to="/children" className="kds-btn kds-btn--primary">
            <Icon name="plus" size={16} />
            <span>Hồ sơ trẻ</span>
          </Link>
          <Link to="/rules" className="kds-btn">
            <Icon name="shield-check" size={16} />
            <span>Quy tắc</span>
          </Link>
        </div>
      </div>

      {/* Row 1: 12-Col Asymmetric Bento (7fr / 5fr) */}
      <div className="kds-overview__bento-row">
        {hasReal && hasDemo && (
          <>
            <CohortHeroCard
              className="kds-overview__span-7"
              title="Hồ sơ trẻ thật"
              badgeTone="ok"
              badgeLabel="Độc lập"
              subtitle="Số liệu theo dõi thực tế của gia đình"
              summary={data.real_summary}
              childrenList={data.real_children}
            />
            <CohortHeroCard
              className="kds-overview__span-5"
              compact
              title="Dữ liệu mẫu (Demo)"
              subtitle="Tách riêng hoàn toàn để trải nghiệm nhanh"
              summary={data.demo_summary}
              childrenList={data.demo_children}
              headerAction={
                <Link to="/settings" className="kds-overview__quiet-link">
                  Quản lý dữ liệu mẫu
                </Link>
              }
            />
          </>
        )}

        {!hasReal && hasDemo && (
          <>
            <CohortHeroCard
              className="kds-overview__span-7"
              title="Dữ liệu mẫu (Demo)"
              subtitle="Tách riêng hoàn toàn để phụ huynh xem thử quy trình theo dõi"
              summary={data.demo_summary}
              childrenList={data.demo_children}
              unreadAlertsCount={data.unread_alerts_count}
            />
            <RealGuidedSetupCard className="kds-overview__span-5" showDemoLink />
          </>
        )}

        {hasReal && !hasDemo && (
          <CohortHeroCard
            className="kds-overview__span-12"
            title="Hồ sơ trẻ thật"
            badgeTone="ok"
            badgeLabel="Độc lập"
            subtitle="Số liệu theo dõi thực tế của gia đình"
            summary={data.real_summary}
            childrenList={data.real_children}
            unreadAlertsCount={data.unread_alerts_count}
          />
        )}

        {!hasReal && !hasDemo && (
          <RealGuidedSetupCard className="kds-overview__span-12" showDemoLink={false} />
        )}
      </div>

      {/* Row 2: Unified Profiles Panel (span 7) + Live Alerts Panel (span 5) aligned to same baseline */}
      <div className="kds-overview__bento-row kds-overview__bento-row--main">
        {hasAnyChild && (
          <div className="kds-overview__span-7 kds-overview__profiles-col">
            {hasReal && (
              <ChildMonitorPanel
                label="HỒ SƠ TRẺ THẬT"
                count={data.real_children.length}
                badgeTone="ok"
                manageTo="/children"
                childrenList={data.real_children}
              />
            )}

            {hasDemo && (
              <ChildMonitorPanel
                label="HỒ SƠ MẪU (DEMO)"
                count={data.demo_children.length}
                badgeTone="accent"
                manageTo="/settings"
                childrenList={data.demo_children}
              />
            )}
          </div>
        )}

        <div
          className={`${hasAnyChild ? 'kds-overview__span-5' : 'kds-overview__span-12'} kds-overview__alerts-col`}
        >
          <LiveAlertsFeedCard
            alerts={data.recent_alerts}
            unreadCount={data.unread_alerts_count}
            timeZone={data.timezone}
          />
        </div>
      </div>
    </div>
  );
}
