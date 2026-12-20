import { Link } from 'react-router-dom';
import { api } from '../api/client.js';
import { ChildMonitorPanel } from '../components/overview/ChildMonitorPanel.jsx';
import { CohortHeroCard } from '../components/overview/CohortHeroCard.jsx';
import { LiveAlertsFeedCard } from '../components/overview/LiveAlertsFeedCard.jsx';
import { RealGuidedSetupCard } from '../components/overview/RealGuidedSetupCard.jsx';
import { ErrorBanner } from '../components/ui/ErrorBanner.jsx';
import { Icon } from '../components/ui/Icon.jsx';
import { PageSkeleton } from '../components/ui/Skeleton.jsx';
import { useAsyncData } from '../hooks/useAsyncData.js';
import '../styles/components/page-header.css';
import '../styles/pages/overview.css';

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
    return <PageSkeleton label="Đang tải tổng quan hôm nay..." variant="overview" />;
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
      <div className="kds-overview__bento-row">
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
