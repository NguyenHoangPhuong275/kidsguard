import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api } from '../api/client.js';
import { AppRanking } from '../components/charts/AppRanking.jsx';
import { DailyHeatmap } from '../components/charts/DailyHeatmap.jsx';
import { QuotaBullet } from '../components/charts/QuotaBullet.jsx';
import { RadialQuotaRing } from '../components/charts/RadialQuotaRing.jsx';
import { UsageChart } from '../components/charts/UsageChart.jsx';
import { Avatar } from '../components/ui/Avatar.jsx';
import { Badge } from '../components/ui/Badge.jsx';
import { Card } from '../components/ui/Card.jsx';
import { ErrorBanner } from '../components/ui/ErrorBanner.jsx';
import { Icon } from '../components/ui/Icon.jsx';
import { SegmentedControl } from '../components/ui/SegmentedControl.jsx';
import { SelectMenu } from '../components/ui/SelectMenu.jsx';
import { Table } from '../components/ui/Table.jsx';
import { useAsyncData } from '../hooks/useAsyncData.js';
import '../styles/pages/child-detail.css';
import {
  describeRuleSummary,
  formatDataSource,
  formatDateTime,
  formatDevicePlatform,
  formatDuration,
  hasDemoLabel,
  RULE_TYPE_LABELS,
  RULE_TYPE_TONES,
} from '../utils/format.js';

const WARN_RATIO_THRESHOLD = 0.85;

const DAY_WINDOW_OPTIONS = [
  { value: 7, label: '7 ngày' },
  { value: 14, label: '14 ngày' },
  { value: 30, label: '30 ngày' },
];

const DATA_SOURCE_OPTIONS = [
  { value: 'mock', label: 'Nguồn: Dữ liệu mẫu', icon: 'sparkles' },
  { value: 'agent', label: 'Nguồn: Thiết bị trẻ', icon: 'smartphone' },
];

const APP_TABLE_COLUMNS = [
  {
    key: 'app_name',
    label: 'Ứng dụng',
    render: (row) => {
      const limitSecs = row.limit_minutes ? Number(row.limit_minutes) * 60 : 0;
      const isOverLimit = Boolean(
        limitSecs > 0 && (Number(row.foreground_seconds) || 0) > limitSecs
      );

      return (
        <div className="kds-detail__app-cell">
          <Avatar name={row.app_name || row.package_name} seed={row.package_name} size="sm" />
          <div className="kds-detail__app-meta">
            <div className="kds-detail__app-name">
              <span>{row.app_name}</span>
              {row.is_watched && <Badge tone="danger">App cần cảnh báo</Badge>}
              {!row.is_watched && isOverLimit && (
                <Badge tone="danger">Vượt {row.limit_minutes}p</Badge>
              )}
              {!row.is_watched && row.limit_minutes && !isOverLimit && (
                <Badge tone="neutral">Hạn {row.limit_minutes}p</Badge>
              )}
            </div>
            <div className="kds-detail__pkg kds-mono">{row.package_name}</div>
          </div>
        </div>
      );
    },
  },
  {
    key: 'launch_count',
    label: 'Lượt mở',
    align: 'right',
    render: (row) => <span className="kds-num">{row.launch_count}</span>,
  },
  {
    key: 'share_percent',
    label: 'Tỷ trọng',
    align: 'right',
    render: (row) => (
      <span className="kds-num kds-detail__muted-num">
        {Number(row.share_percent || 0).toFixed(1)}%
      </span>
    ),
  },
  {
    key: 'foreground_seconds',
    label: 'Thời gian',
    align: 'right',
    render: (row) => (
      <div className="kds-detail__dur-cell">
        <span className="kds-detail__dur-val kds-num">{formatDuration(row.foreground_seconds)}</span>
        <span className="kds-detail__share-inline kds-num">
          {Number(row.share_percent || 0).toFixed(1)}%
        </span>
      </div>
    ),
  },
];

function ChildDetailContent({ childId }) {
  const [days, setDays] = useState(14);
  const [sourceOverride, setSourceOverride] = useState('');
  const [selectedDate, setSelectedDate] = useState('');

  const {
    data: child,
    loading: childLoading,
    error: childError,
    reload: reloadChild,
  } = useAsyncData(
    async (signal) => {
      const res = await api.getChild(childId, { signal });
      return res.data;
    },
    [childId],
    { fallbackError: 'Không tải được chi tiết hồ sơ trẻ.' }
  );

  const {
    data: usage,
    loading: usageLoading,
    refreshing: usageRefreshing,
    error: usageError,
    reload: reloadUsage,
  } = useAsyncData(
    async (signal) => {
      const res = await api.getChildUsage(childId, {
        days,
        source: sourceOverride || undefined,
        signal,
      });
      if (!signal.aborted) {
        setSelectedDate((prev) =>
          prev && res.daily.some((d) => d.date === prev) ? prev : res.to
        );
      }
      return res;
    },
    [childId, days, sourceOverride],
    { fallbackError: 'Không tải được dữ liệu sử dụng của trẻ.' }
  );

  const {
    data: appsData,
    loading: appsLoading,
    refreshing: appsRefreshing,
    error: appsError,
    reload: reloadApps,
  } = useAsyncData(
    (signal) =>
      api.getChildApps(childId, {
        date: selectedDate,
        source: sourceOverride || undefined,
        signal,
      }),
    [childId, selectedDate, sourceOverride],
    {
      enabled: Boolean(selectedDate),
      fallbackError: 'Không tải được danh sách ứng dụng trong ngày.',
    }
  );

  if (childLoading || (usageLoading && !usage && !childError && !usageError)) {
    return (
      <div className="kds-banner" role="status">
        Đang tải dữ liệu chi tiết...
      </div>
    );
  }

  if (childError || !child) {
    return (
      <ErrorBanner
        message={childError || 'Không tìm thấy hồ sơ trẻ.'}
        onRetry={reloadChild}
        actions={
          <Link to="/children" className="kds-btn kds-btn--compact">
            Quay lại danh sách
          </Link>
        }
      />
    );
  }

  const activeSource = sourceOverride || child.primary_source;
  const activeSourceLabel = formatDataSource(activeSource);
  const isAlternateSource = Boolean(sourceOverride && sourceOverride !== child.primary_source);
  const todayRow = usage?.daily?.find((d) => d.date === child.today_date);
  const todayUsedSeconds = isAlternateSource
    ? todayRow
      ? Number(todayRow.foreground_seconds) || 0
      : 0
    : todayRow !== undefined
      ? Number(todayRow.foreground_seconds) || 0
      : child.today_foreground_seconds;

  const dailyLimitMinutes = usage?.daily_limit_minutes || null;
  const todayLimitSeconds = dailyLimitMinutes && dailyLimitMinutes > 0 ? dailyLimitMinutes * 60 : 0;
  const safeTodayUsed = Math.max(0, Number(todayUsedSeconds) || 0);
  const todayRatio = todayLimitSeconds > 0 ? safeTodayUsed / todayLimitSeconds : 0;
  const todayPct = todayLimitSeconds > 0 ? Math.round(todayRatio * 100) : 0;
  const todayOverageSeconds =
    todayLimitSeconds > 0 && safeTodayUsed > todayLimitSeconds
      ? safeTodayUsed - todayLimitSeconds
      : 0;
  const todayWarn = todayLimitSeconds > 0 && todayOverageSeconds === 0 && todayRatio >= WARN_RATIO_THRESHOLD;
  const todayDeltaTone = todayOverageSeconds > 0 ? 'danger' : todayWarn ? 'warn' : 'ok';
  const dayTotalSeconds = appsError ? 0 : appsData?.total_foreground_seconds || 0;

  return (
    <div className="kds-detail">
      {/* Unified Command Card: Profile Hero + Controls + Attached 3-Column KPI Strip */}
      <section className="kds-card kds-card--flush kds-detail__command-card" aria-label="Tổng quan hồ sơ trẻ">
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
              onChange={setDays}
              ariaLabel="Khoảng ngày"
              className="kds-detail__segment"
              itemClassName="kds-detail__seg-btn"
              activeItemClassName="kds-detail__seg-btn--active"
            />

            <SelectMenu
              ariaLabel="Chọn nguồn dữ liệu để xem"
              className="kds-detail__source-select"
              options={DATA_SOURCE_OPTIONS}
              value={activeSource}
              onChange={setSourceOverride}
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
                  percent={todayPct}
                  hasLimit={todayLimitSeconds > 0}
                  overLimit={todayOverageSeconds > 0}
                  warn={todayWarn}
                  ariaLabel={
                    todayLimitSeconds > 0
                      ? `Đã dùng ${todayPct}% giới hạn hôm nay`
                      : 'Chưa đặt giới hạn ngày'
                  }
                />

                <div className="kds-detail__kpi-metric-copy">
                  <span className="kds-detail__kpi-val kds-num">{formatDuration(safeTodayUsed)}</span>
                  {todayLimitSeconds > 0 && (
                    <span
                      className={`kds-detail__kpi-delta kds-detail__kpi-delta--${todayDeltaTone} kds-num`}
                    >
                      {todayOverageSeconds > 0
                        ? `Vượt +${formatDuration(todayOverageSeconds)}`
                        : todayWarn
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
                <span className="kds-detail__kpi-medallion kds-detail__kpi-medallion--accent" aria-hidden="true">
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
                <span className="kds-detail__kpi-medallion kds-detail__kpi-medallion--warn" aria-hidden="true">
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

      <ErrorBanner message={usageError} onRetry={reloadUsage} />

      <div
        className={`kds-detail__charts-primary ${usageRefreshing ? 'kds-refreshing' : ''}`.trim()}
      >
        <Card
          title={`Lịch sử sử dụng ${days} ngày`}
          subtitle={`Nguồn: ${activeSourceLabel}`}
          icon={<Icon name="activity" size={16} />}
        >
          <UsageChart
            data={usage?.daily || []}
            dailyLimitMinutes={dailyLimitMinutes}
            dailyLimitDays={usage?.daily_limit_days}
            selectedDate={selectedDate}
            onSelectDate={setSelectedDate}
          />
        </Card>

        <Card
          title="Biểu đồ nhiệt theo ngày"
          subtitle="Lịch tuần (T2–CN)"
          icon={<Icon name="calendar" size={16} />}
        >
          <DailyHeatmap
            data={usage?.daily || []}
            dailyLimitMinutes={dailyLimitMinutes}
            dailyLimitDays={usage?.daily_limit_days}
            selectedDate={selectedDate}
            onSelectDate={setSelectedDate}
          />
        </Card>
      </div>

      <div className="kds-detail__grid">
        <Card
          title={`Ứng dụng ngày ${selectedDate || child.today_date}`}
          subtitle="Sử dụng trực tiếp trong ngày đã chọn"
        >
          {appsError ? (
            <ErrorBanner message={appsError} onRetry={reloadApps} />
          ) : appsLoading ? (
            <div className="kds-banner" role="status">
              Đang tải ứng dụng trong ngày...
            </div>
          ) : (
            <div className={appsRefreshing ? 'kds-refreshing' : ''}>
              <AppRanking
                apps={appsData?.apps || []}
                totalSeconds={appsData?.total_foreground_seconds}
              />
            </div>
          )}
        </Card>

        <Card
          title={`Xếp hạng tổng ${days} ngày`}
          subtitle={`Tổng hợp ứng dụng nhiều nhất ${days} ngày`}
        >
          <div className={usageRefreshing ? 'kds-refreshing' : ''}>
            <AppRanking
              apps={usage?.top_apps || []}
              totalSeconds={usage?.summary?.total_foreground_seconds}
            />
          </div>
        </Card>
      </div>

      <div className="kds-detail__bottom-a">
        <Card
          className="kds-card--flush kds-detail__app-table-card"
          title={`Chi tiết ứng dụng ngày ${selectedDate || child.today_date}`}
          subtitle={`Tổng thời lượng: ${formatDuration(dayTotalSeconds)}`}
        >
          {appsError ? (
            <div className="kds-detail__pad">
              <ErrorBanner message={appsError} onRetry={reloadApps} />
            </div>
          ) : (
            <div className={appsRefreshing ? 'kds-refreshing' : ''}>
              <Table
                ariaLabel={`Chi tiết ứng dụng ngày ${selectedDate || child.today_date}`}
                columns={APP_TABLE_COLUMNS}
                rows={appsData?.apps || []}
                rowKey={(r) => r.package_name}
                emptyMessage="Chưa có ứng dụng nào trong ngày này."
              />
            </div>
          )}
        </Card>

        <div className="kds-detail__bottom-side">
          <Card
            className="kds-card--flush"
            title="Quy tắc hiện tại"
            subtitle="Chỉ gửi cảnh báo, chưa khóa máy"
            actions={
              <Link
                to={`/rules?childId=${child.id}`}
                className="kds-btn kds-btn--ghost kds-btn--compact"
              >
                <span>Quản lý</span>
                <Icon name="chevron-right" size={14} />
              </Link>
            }
          >
            {child.rules.length === 0 ? (
              <div className="kds-detail__pad">
                <div className="kds-empty">
                  <p className="kds-empty__title">Chưa có quy tắc nào</p>
                </div>
              </div>
            ) : (
              <ul className="kds-detail__list">
                {child.rules.map((r) => (
                  <li key={r.id} className="kds-detail__rule-item">
                    <div className="kds-detail__rule-head">
                      <Badge tone={RULE_TYPE_TONES[r.type] || 'neutral'}>
                        {RULE_TYPE_LABELS[r.type] || r.type}
                      </Badge>
                      <Badge tone={r.enabled ? 'ok' : 'neutral'}>
                        {r.enabled ? 'Đang bật' : 'Đang tắt'}
                      </Badge>
                    </div>
                    <p className="kds-detail__rule-summary">{describeRuleSummary(r)}</p>
                  </li>
                ))}
              </ul>
            )}
          </Card>

          <Card
            className="kds-card--flush"
            title="Thiết bị đang gắn"
            subtitle="Ghép thiết bị Android sẽ mở ở bản kế tiếp"
            icon={<Icon name="smartphone" size={16} />}
          >
            {child.devices.length === 0 ? (
              <div className="kds-detail__pad">
                <div className="kds-empty">
                  <p className="kds-empty__title">Chưa có thiết bị nào</p>
                </div>
              </div>
            ) : (
              <ul className="kds-detail__device-list">
                {child.devices.map((d) => (
                  <li key={d.id} className="kds-detail__device-strip">
                    <div className="kds-detail__device-id">
                      <span className="kds-detail__device-badge" aria-hidden="true">
                        <Icon name="smartphone" size={15} />
                      </span>
                      <span className="kds-detail__device-name">{d.name}</span>
                      <Badge tone="neutral">{formatDevicePlatform(d.platform)}</Badge>
                      {d.is_demo && !hasDemoLabel(d.name) && <Badge tone="neutral">Demo</Badge>}
                    </div>

                    <div className="kds-detail__device-meta">
                      <span className="kds-detail__device-seen">
                        Cập nhật:{' '}
                        <span className="kds-num">
                          {formatDateTime(d.last_seen_at, child.effective_timezone)}
                        </span>
                      </span>
                      {d.battery_level !== null && d.battery_level !== undefined && (
                        <span className="kds-detail__battery kds-num">
                          <Icon name="battery" size={14} />
                          <span>Pin {d.battery_level}%</span>
                        </span>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>
      </div>
    </div>
  );
}

export function ChildDetail() {
  const { id } = useParams();
  return <ChildDetailContent key={id} childId={id} />;
}
