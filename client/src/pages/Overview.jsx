import { Link } from 'react-router-dom';
import { api } from '../api/client.js';
import { AlertItem } from '../components/alerts/AlertItem.jsx';
import { Avatar } from '../components/ui/Avatar.jsx';
import { Badge } from '../components/ui/Badge.jsx';
import { ErrorBanner } from '../components/ui/ErrorBanner.jsx';
import { Icon } from '../components/ui/Icon.jsx';
import { QuotaBullet } from '../components/ui/QuotaBullet.jsx';
import { useAsyncData } from '../hooks/useAsyncData.js';
import '../styles/pages/overview.css';
import { formatDuration } from '../utils/format.js';

const SHARE_BAR_COLORS = ['#1d4e78', '#7c8b99', '#8a7968', '#2a6b4e'];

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

function getGridModifier(count) {
  if (count <= 1) return 'kds-overview__child-grid--one';
  if (count === 2 || count === 4) return 'kds-overview__child-grid--two';
  return 'kds-overview__child-grid--three';
}

function getQuotaStatus(usedSeconds, limitMinutes) {
  const used = Math.max(0, Math.round(Number(usedSeconds) || 0));
  const limitSec = limitMinutes ? limitMinutes * 60 : 0;
  if (!limitSec) {
    return { tone: 'neutral', label: 'Chưa đặt giới hạn' };
  }
  const pct = Math.round((used / limitSec) * 100);
  if (used > limitSec) {
    return {
      tone: 'danger',
      label: `${pct}% · +${formatDuration(used - limitSec)}`,
    };
  }
  if (pct >= 80) {
    return { tone: 'warn', label: `${pct}%` };
  }
  return { tone: 'ok', label: `${pct}%` };
}

function SummarySheet({ title, badgeTone, badgeLabel, summary, childrenList, headerAction = null }) {
  const totalSec = Number(summary.total_foreground_seconds) || 0;
  const overLimit = (Number(summary.over_limit_count) || 0) > 0;

  return (
    <section className="kds-overview__sheet">
      <div className="kds-overview__sheet-head">
        <div className="kds-overview__sheet-title-wrap">
          <h2 className="kds-overview__sheet-title">{title}</h2>
          <Badge tone={badgeTone}>
            {badgeLabel}
          </Badge>
        </div>
        {headerAction}
      </div>

      <div className="kds-overview__kpi-strip">
        <div className="kds-overview__kpi-cell kds-overview__kpi-cell--primary">
          <span className="kds-overview__kpi-label">Tổng hôm nay</span>
          <strong className="kds-overview__kpi-hero kds-num">{formatDuration(totalSec)}</strong>
        </div>
        <div className="kds-overview__kpi-cell">
          <span className="kds-overview__kpi-label">Hồ sơ</span>
          <strong className="kds-overview__kpi-val kds-num">{summary.children_count}</strong>
        </div>
        <div className="kds-overview__kpi-cell">
          <span className="kds-overview__kpi-label">Lượt mở</span>
          <strong className="kds-overview__kpi-val kds-num">{summary.total_launches}</strong>
        </div>
        <div
          className={`kds-overview__kpi-cell ${overLimit ? 'kds-overview__kpi-cell--danger' : ''}`}
        >
          <span className="kds-overview__kpi-label">Vượt hạn</span>
          <strong className="kds-overview__kpi-val kds-num">{summary.over_limit_count}</strong>
        </div>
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
                  <span>
                    {c.display_name} ·{' '}
                    <strong className="kds-num">{formatDuration(c.today_foreground_seconds)}</strong>
                  </span>
                </span>
              );
            })}
          </div>
        </div>
      )}
    </section>
  );
}

function RealOnboardingCard() {
  return (
    <section className="kds-overview__onboarding">
      <div className="kds-overview__onboarding-head">
        <div className="kds-overview__sheet-title-wrap">
          <h2 className="kds-overview__sheet-title">Hồ sơ trẻ thật</h2>
          <Badge tone="neutral">Chưa có hồ sơ</Badge>
        </div>
      </div>

      <p className="kds-overview__onboarding-desc">
        Chưa có hồ sơ trẻ thật nào. Thêm trẻ để theo dõi độc lập — số liệu tách biệt hoàn toàn và
        không bao giờ cộng trộn với dữ liệu mẫu (Demo).
      </p>

      <div className="kds-overview__onboarding-actions">
        <Link to="/children" className="kds-btn kds-btn--secondary">
          <Icon name="plus" size={15} />
          <span>Thêm hồ sơ trẻ</span>
        </Link>
        <Link to="/settings" className="kds-btn kds-btn--ghost">
          Quản lý dữ liệu mẫu
        </Link>
      </div>
    </section>
  );
}

function ChildMonitorGrid({ childrenList }) {
  const sharedScaleMax = computeSharedScaleMax(childrenList);
  const gridMod = getGridModifier(childrenList.length);

  return (
    <div
      className={`kds-overview__child-grid ${gridMod}`}
      data-count={childrenList.length}
    >
      {childrenList.map((child) => {
        const status = getQuotaStatus(child.today_foreground_seconds, child.daily_limit_minutes);

        return (
          <article key={child.id} className="kds-overview__child-card">
            <div className="kds-overview__child-body">
              <div className="kds-overview__child-top">
                <div className="kds-overview__child-id">
                  <Avatar name={child.display_name} seed={child.id} size="md" />
                  <div className="kds-overview__child-meta">
                    <Link to={`/children/${child.id}`} className="kds-overview__child-name">
                      {child.display_name}
                    </Link>
                    <span className="kds-overview__source-tag kds-mono">
                      {child.primary_source}
                    </span>
                  </div>
                </div>

                {child.unread_alerts_count > 0 && (
                  <Badge tone="danger">
                    {child.unread_alerts_count} mới
                  </Badge>
                )}
              </div>

              <div className="kds-overview__child-telemetry">
                <div className="kds-overview__child-metric-row">
                  <span className="kds-overview__child-time kds-num">
                    {formatDuration(child.today_foreground_seconds)}
                  </span>
                  <span
                    className={`kds-overview__status-tag kds-overview__status-tag--${status.tone} kds-num`}
                  >
                    {status.label}
                  </span>
                </div>

                <QuotaBullet
                  usedSeconds={child.today_foreground_seconds}
                  limitMinutes={child.daily_limit_minutes}
                  scaleMaxRatio={sharedScaleMax}
                />
              </div>
            </div>

            <div className="kds-overview__child-foot">
              <span className="kds-overview__child-app-summary">
                {child.top_app ? (
                  <>
                    Top app: <strong>{child.top_app.app_name}</strong> (
                    <span className="kds-num">
                      {formatDuration(child.top_app.foreground_seconds)}
                    </span>
                    ) · <span className="kds-num">{child.today_launches}</span> lượt mở
                  </>
                ) : (
                  <>
                    Chưa có app · <span className="kds-num">{child.today_launches}</span> lượt mở
                  </>
                )}
              </span>

              <Link to={`/children/${child.id}`} className="kds-overview__detail-link">
                <span>Chi tiết</span>
                <Icon name="chevron-right" size={14} />
              </Link>
            </div>
          </article>
        );
      })}
    </div>
  );
}

export function Overview({ onUnreadCountChange }) {
  const { data, loading, error, reload } = useAsyncData(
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

  if (error || !data) {
    return (
      <ErrorBanner
        message={error || 'Không tải được dữ liệu tổng quan.'}
        onRetry={reload}
      />
    );
  }

  const hasReal = data.real_children.length > 0;
  const hasDemo = data.demo_children.length > 0;
  const summaryBandMod =
    hasReal && hasDemo
      ? 'kds-overview__band-summary--equal'
      : !hasReal && hasDemo
        ? 'kds-overview__band-summary--demo-focus'
        : 'kds-overview__band-summary--single';

  return (
    <div className="kds-overview">
      {/* Page Intro Row */}
      <div className="kds-overview__intro">
        <div className="kds-overview__intro-copy">
          <h1 className="kds-page-header__title">Tổng quan hôm nay</h1>
          <p className="kds-overview__meta">
            <span className="kds-mono">{data.date}</span>
            <span aria-hidden="true">·</span>
            <span className="kds-mono">{data.timezone}</span>
            <span aria-hidden="true">·</span>
            <span>
              {data.unread_alerts_count > 0
                ? `${data.unread_alerts_count} cảnh báo chưa đọc`
                : 'Không có cảnh báo chưa đọc'}
            </span>
          </p>
        </div>

        <div className="kds-overview__intro-actions">
          <Link to="/children" className="kds-btn kds-btn--primary">
            <Icon name="plus" size={16} />
            <span>Quản lý hồ sơ trẻ</span>
          </Link>
          <Link to="/rules" className="kds-btn">
            <Icon name="shield-check" size={16} />
            <span>Quy tắc cảnh báo</span>
          </Link>
        </div>
      </div>

      {/* Band 1: Equal-Height Real vs Demo Hairline KPI Summary Row */}
      <div className={`kds-overview__band-summary ${summaryBandMod}`}>
        {hasReal && hasDemo && (
          <>
            <SummarySheet
              title="Hồ sơ trẻ thật"
              badgeTone="ok"
              badgeLabel="Tách riêng Demo"
              summary={data.real_summary}
              childrenList={data.real_children}
            />
            <SummarySheet
              title="Dữ liệu mẫu (Demo)"
              badgeTone="accent"
              badgeLabel="Demo"
              summary={data.demo_summary}
              childrenList={data.demo_children}
              headerAction={
                <Link to="/settings" className="kds-overview__quiet-link">
                  Quản lý
                </Link>
              }
            />
          </>
        )}

        {!hasReal && hasDemo && (
          <>
            <SummarySheet
              title="Dữ liệu mẫu (Demo)"
              badgeTone="accent"
              badgeLabel="Demo"
              summary={data.demo_summary}
              childrenList={data.demo_children}
            />
            <RealOnboardingCard />
          </>
        )}

        {hasReal && !hasDemo && (
          <SummarySheet
            title="Hồ sơ trẻ thật"
            badgeTone="ok"
            badgeLabel="Tách riêng Demo"
            summary={data.real_summary}
            childrenList={data.real_children}
          />
        )}

        {!hasReal && !hasDemo && <RealOnboardingCard />}
      </div>

      {/* Band 2: Adaptive Zero-Orphan Child Monitor Section(s) */}
      {hasReal && (
        <section className="kds-overview__band-children" aria-label="Hồ sơ trẻ thật đang theo dõi">
          <div className="kds-section-head">
            <div className="kds-section-head__left">
              <span className="kds-overview__band-label">ĐANG THEO DÕI · HỒ SƠ THẬT</span>
              <Badge tone="ok">
                {data.real_children.length}
              </Badge>
            </div>
          </div>
          <ChildMonitorGrid childrenList={data.real_children} />
        </section>
      )}

      {hasDemo && (
        <section className="kds-overview__band-children" aria-label="Hồ sơ mẫu Demo">
          <div className="kds-section-head">
            <div className="kds-section-head__left">
              <span className="kds-overview__band-label">HỒ SƠ MẪU (DEMO)</span>
              <Badge tone="accent">
                {data.demo_children.length}
              </Badge>
            </div>
            <Link to="/settings" className="kds-btn kds-btn--ghost kds-btn--compact">
              Quản lý dữ liệu mẫu
            </Link>
          </div>
          <ChildMonitorGrid childrenList={data.demo_children} />
        </section>
      )}

      {/* Band 3: Full-Width Recent Alerts Ledger */}
      <section className="kds-overview__ledger" aria-label="Cảnh báo gần đây">
        <div className="kds-overview__ledger-head">
          <div className="kds-overview__ledger-title-wrap">
            <Icon name="bell" size={16} className="kds-overview__ledger-icon" />
            <h2 className="kds-overview__ledger-title">Cảnh báo gần đây</h2>
            {data.unread_alerts_count > 0 ? (
              <Badge tone="danger">{data.unread_alerts_count} chưa đọc</Badge>
            ) : (
              <Badge tone="neutral">{data.recent_alerts.length}</Badge>
            )}
          </div>
          <Link to="/alerts" className="kds-btn kds-btn--ghost kds-btn--compact">
            Xem tất cả
          </Link>
        </div>

        {data.recent_alerts.length === 0 ? (
          <div className="kds-overview__ledger-empty">
            <span className="kds-empty__icon" aria-hidden="true">
              <Icon name="check-circle" size={18} />
            </span>
            <div>
              <p className="kds-empty__title">Chưa có cảnh báo nào</p>
              <p className="kds-field__hint">
                Cảnh báo sẽ tự ghi nhận khi trẻ vượt quy tắc đang bật.
              </p>
            </div>
          </div>
        ) : (
          <ul className="kds-overview__alerts">
            {data.recent_alerts.map((alert) => (
              <AlertItem key={alert.id} alert={alert} timeZone={data.timezone} />
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
