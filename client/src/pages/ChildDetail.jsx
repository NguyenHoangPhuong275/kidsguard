import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api } from '../api/client.js';
import { AppRanking } from '../components/charts/AppRanking.jsx';
import { DailyHeatmap } from '../components/charts/DailyHeatmap.jsx';
import { UsageChart } from '../components/charts/UsageChart.jsx';
import { Avatar } from '../components/ui/Avatar.jsx';
import { Badge } from '../components/ui/Badge.jsx';
import { Card } from '../components/ui/Card.jsx';
import { ErrorBanner } from '../components/ui/ErrorBanner.jsx';
import { Icon } from '../components/ui/Icon.jsx';
import { QuotaBullet } from '../components/ui/QuotaBullet.jsx';
import { Table } from '../components/ui/Table.jsx';
import { useAsyncData } from '../hooks/useAsyncData.js';
import '../styles/pages/child-detail.css';
import {
  describeRuleSummary,
  formatDateTime,
  formatDuration,
  hasDemoLabel,
  RULE_TYPE_LABELS,
  RULE_TYPE_TONES,
} from '../utils/format.js';

const DAY_WINDOWS = [7, 14, 30];

const APP_TABLE_COLUMNS = [
  {
    key: 'app_name',
    label: 'Ứng dụng',
    render: (row) => (
      <div className="kds-detail__app-cell">
        <Avatar name={row.app_name || row.package_name} seed={row.package_name} size="sm" />
        <div className="kds-detail__app-meta">
          <div className="kds-detail__app-name">
            <span>{row.app_name}</span>
            {row.is_watched && <Badge tone="danger">App cần cảnh báo</Badge>}
            {row.limit_minutes && <Badge tone="warn">Hạn {row.limit_minutes}p</Badge>}
          </div>
          <div className="kds-detail__pkg kds-mono">{row.package_name}</div>
        </div>
      </div>
    ),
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
  const todayFromUsage = usage?.daily?.find((d) => d.date === child.today_date)?.foreground_seconds;
  const todayUsedSeconds =
    sourceOverride && todayFromUsage !== undefined
      ? todayFromUsage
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
  const todayDeltaTone =
    todayOverageSeconds > 0 ? 'danger' : todayRatio >= 0.85 ? 'warn' : 'ok';
  const dayTotalSeconds = appsError ? 0 : appsData?.total_foreground_seconds || 0;

  return (
    <div className="kds-detail">
      <section className="kds-detail__hero">
        <div className="kds-detail__hero-main">
          <Link to="/children" className="kds-detail__breadcrumb">
            ← Hồ sơ trẻ
          </Link>

          <div className="kds-detail__hero-id">
            <Avatar name={child.display_name} seed={child.id} size="xl" />
            <div className="kds-detail__hero-copy">
              <div className="kds-detail__title-row">
                <h1 className="kds-page-header__title">{child.display_name}</h1>
                {child.is_demo && !hasDemoLabel(child.display_name) && (
                  <Badge tone="neutral">Demo</Badge>
                )}
                <Badge tone="neutral" className="kds-mono">
                  Nguồn: {activeSource}
                </Badge>
                {child.primary_source_locked && <Badge tone="warn">Khóa nguồn thủ công</Badge>}
              </div>
              <p className="kds-detail__hero-sub">
                <span>{child.google_email || 'Chưa gắn email nhận diện'}</span>
                <span aria-hidden="true">·</span>
                <span>
                  Múi giờ <span className="kds-mono">{child.effective_timezone}</span>
                </span>
              </p>
            </div>
          </div>
        </div>

        <div className="kds-detail__hero-controls">
          <div className="kds-detail__segment" role="group" aria-label="Khoảng ngày">
            {DAY_WINDOWS.map((d) => (
              <button
                key={d}
                type="button"
                aria-pressed={days === d}
                className={`kds-detail__seg-btn ${days === d ? 'kds-detail__seg-btn--active' : ''}`}
                onClick={() => setDays(d)}
              >
                {d} ngày
              </button>
            ))}
          </div>

          <select
            aria-label="Chọn nguồn dữ liệu để xem"
            className="kds-select kds-detail__source-select"
            value={activeSource}
            onChange={(e) => setSourceOverride(e.target.value)}
          >
            <option value="mock">Xem nguồn: mock</option>
            <option value="agent">Xem nguồn: agent</option>
          </select>

          <Link to={`/rules?childId=${child.id}`} className="kds-btn">
            <Icon name="sliders" size={15} />
            Chỉnh quy tắc
          </Link>
        </div>
      </section>

      <ErrorBanner message={usageError} onRetry={reloadUsage} />

      <div className="kds-detail__kpis">
        <div className="kds-detail__kpi">
          <div className="kds-detail__kpi-head">
            <span className="kds-detail__kpi-label">Hôm nay · {child.today_date}</span>
            <span className="kds-detail__kpi-source kds-mono">{activeSource}</span>
          </div>
          <div className="kds-detail__kpi-val-row">
            <span className="kds-detail__kpi-val kds-num">{formatDuration(safeTodayUsed)}</span>
            {todayLimitSeconds > 0 && (
              <span
                className={`kds-detail__kpi-delta kds-detail__kpi-delta--${todayDeltaTone} kds-num`}
              >
                {todayOverageSeconds > 0
                  ? `${todayPct}% · +${formatDuration(todayOverageSeconds)}`
                  : `${todayPct}%`}
              </span>
            )}
          </div>
          <QuotaBullet usedSeconds={safeTodayUsed} limitMinutes={dailyLimitMinutes} />
        </div>

        <div className="kds-detail__kpi">
          <div className="kds-detail__kpi-head">
            <span className="kds-detail__kpi-label">Tổng {days} ngày</span>
            <Icon name="activity" size={15} className="kds-detail__kpi-icon" />
          </div>
          <span className="kds-detail__kpi-val kds-num">
            {formatDuration(usage?.summary?.total_foreground_seconds)}
          </span>
          <span className="kds-detail__kpi-sub">
            Trung bình{' '}
            <span className="kds-detail__kpi-emphasis kds-num">
              {formatDuration(usage?.summary?.average_foreground_seconds)}
            </span>
            /ngày
          </span>
        </div>

        <div className="kds-detail__kpi">
          <div className="kds-detail__kpi-head">
            <span className="kds-detail__kpi-label">Ngày dùng cao nhất</span>
            <Icon
              name="flame"
              size={15}
              className="kds-detail__kpi-icon kds-detail__kpi-icon--warn"
            />
          </div>
          <span className="kds-detail__kpi-val kds-num">
            {formatDuration(usage?.summary?.peak_foreground_seconds)}
          </span>
          <div className="kds-detail__kpi-sub kds-detail__kpi-sub--row">
            <span className="kds-mono">{usage?.summary?.peak_date || 'Chưa có dữ liệu'}</span>
            {child.unread_alerts_count > 0 && (
              <span className="kds-detail__kpi-alert-note">
                · {child.unread_alerts_count} cảnh báo chưa đọc
              </span>
            )}
          </div>
        </div>
      </div>

      <div className="kds-detail__charts-primary">
        <Card
          title={`Lịch sử sử dụng ${days} ngày`}
          subtitle={`Chỉ hiển thị nguồn "${activeSource}", không cộng trộn các nguồn.`}
        >
          <UsageChart
            data={usage?.daily || []}
            dailyLimitMinutes={dailyLimitMinutes}
            dailyLimitDays={usage?.daily_limit_days}
            selectedDate={selectedDate}
            onSelectDate={setSelectedDate}
          />
        </Card>

        <Card title="Biểu đồ nhiệt theo ngày" subtitle="Calendar grid từ tổng thời gian mỗi ngày.">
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
          subtitle="Xếp hạng theo thời gian foreground trong ngày đã chọn."
        >
          {appsError ? (
            <ErrorBanner message={appsError} onRetry={reloadApps} />
          ) : appsLoading ? (
            <div className="kds-banner" role="status">
              Đang tải ứng dụng trong ngày...
            </div>
          ) : (
            <AppRanking
              apps={appsData?.apps || []}
              totalSeconds={appsData?.total_foreground_seconds}
            />
          )}
        </Card>

        <Card
          title={`Xếp hạng tổng ${days} ngày`}
          subtitle="Top ứng dụng tiêu tốn thời gian nhiều nhất toàn giai đoạn."
        >
          <AppRanking
            apps={usage?.top_apps || []}
            totalSeconds={usage?.summary?.total_foreground_seconds}
          />
        </Card>
      </div>

      <div className="kds-detail__bottom-a">
        <Card
          className="kds-card--flush kds-detail__app-table-card"
          title={`Chi tiết ứng dụng ngày ${selectedDate || child.today_date}`}
          subtitle={`Tổng thời gian: ${formatDuration(dayTotalSeconds)}`}
        >
          {appsError ? (
            <div className="kds-detail__pad">
              <ErrorBanner message={appsError} onRetry={reloadApps} />
            </div>
          ) : (
            <Table
              ariaLabel={`Chi tiết ứng dụng ngày ${selectedDate || child.today_date}`}
              columns={APP_TABLE_COLUMNS}
              rows={appsData?.apps || []}
              rowKey={(r) => r.package_name}
              emptyMessage="Không có ứng dụng nào được ghi nhận trong ngày này."
            />
          )}
        </Card>

        <Card
          className="kds-card--flush"
          title="Quy tắc hiện tại"
          subtitle="MVP tạo cảnh báo trong dashboard, chưa khóa thiết bị."
          actions={
            <Link
              to={`/rules?childId=${child.id}`}
              className="kds-btn kds-btn--ghost kds-btn--compact"
            >
              Quản lý
              <Icon name="chevron-right" size={14} />
            </Link>
          }
        >
          {child.rules.length === 0 ? (
            <div className="kds-detail__pad">
              <div className="kds-empty">
                <p className="kds-empty__title">Chưa có quy tắc nào cho trẻ này</p>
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
      </div>

      <Card
        className="kds-card--flush"
        title="Thiết bị gắn với trẻ"
        subtitle="Ghép nối Android agent thật sẽ mở ở Phase 2."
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
                  <Icon name="smartphone" size={16} className="kds-detail__device-icon" />
                  <span className="kds-detail__device-name">{d.name}</span>
                  <Badge tone="neutral" className="kds-mono">
                    {d.platform}
                  </Badge>
                  {d.is_demo && !hasDemoLabel(d.name) && <Badge tone="neutral">Demo</Badge>}
                </div>

                <div className="kds-detail__device-meta kds-mono">
                  <span>
                    Đồng bộ cuối: {formatDateTime(d.last_seen_at, child.effective_timezone)}
                  </span>
                  {d.battery_level !== null && d.battery_level !== undefined && (
                    <span className="kds-detail__battery">
                      <Icon name="battery" size={14} />
                      Pin {d.battery_level}%
                    </span>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}

export function ChildDetail() {
  const { id } = useParams();
  return <ChildDetailContent key={id} childId={id} />;
}
