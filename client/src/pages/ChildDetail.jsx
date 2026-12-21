import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api, formatApiError } from '../api/client.js';
import { AppRanking } from '../components/charts/AppRanking.jsx';
import { DailyHeatmap } from '../components/charts/DailyHeatmap.jsx';
import { UsageChart } from '../components/charts/UsageChart.jsx';
import { ChildCommandCard } from '../components/children/ChildCommandCard.jsx';
import { ChildRulesAndDevices } from '../components/children/ChildRulesAndDevices.jsx';
import { Avatar } from '../components/ui/Avatar.jsx';
import { Badge } from '../components/ui/Badge.jsx';
import { Button } from '../components/ui/Button.jsx';
import { Card } from '../components/ui/Card.jsx';
import { ErrorBanner } from '../components/ui/ErrorBanner.jsx';
import { Icon } from '../components/ui/Icon.jsx';
import { PageSkeleton, TableSkeleton } from '../components/ui/Skeleton.jsx';
import { Table } from '../components/ui/Table.jsx';
import { useToast } from '../components/ui/Toast.jsx';
import { useAsyncData } from '../hooks/useAsyncData.js';
import '../styles/components/page-header.css';
import '../styles/pages/child-detail.css';
import {
  formatDataSource,
  formatDuration,
  getAppLimitStatus,
} from '../utils/format.js';

const APP_TABLE_COLUMNS = [
  {
    key: 'app_name',
    label: 'Ứng dụng',
    render: (row) => {
      const { badge } = getAppLimitStatus(row, { watchedLabel: 'App cần cảnh báo' });

      return (
        <div className="kds-detail__app-cell">
          <Avatar name={row.app_name || row.package_name} seed={row.package_name} size="sm" />
          <div className="kds-detail__app-meta">
            <div className="kds-detail__app-name">
              <span>{row.app_name}</span>
              {badge && <Badge tone={badge.tone}>{badge.label}</Badge>}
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
  const { showToast } = useToast();
  const [days, setDays] = useState(14);
  const [sourceOverride, setSourceOverride] = useState('');
  const [selectedDate, setSelectedDate] = useState('');
  const [unlockingSource, setUnlockingSource] = useState(false);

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

  useEffect(() => {
    document.title = child?.display_name
      ? `${child.display_name} — KidsGuard`
      : 'Chi tiết hồ sơ trẻ — KidsGuard';
  }, [child?.display_name]);

  if (childLoading || (usageLoading && !usage && !childError && !usageError)) {
    return (
      <div className="kds-detail">
        <Link to="/children" className="kds-detail__breadcrumb">
          <Icon name="chevron-left" size={14} />
          <span>Hồ sơ trẻ</span>
        </Link>
        <PageSkeleton label="Đang tải chi tiết hồ sơ trẻ..." variant="detail" />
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
  const isAppsPending = appsLoading || (Boolean(selectedDate) && !appsData && !appsError);
  const dayTotalSeconds = appsError ? 0 : appsData?.total_foreground_seconds || 0;
  const showSourceUnlockBar = Boolean(
    child.primary_source_locked && !child.is_demo && child.status !== 'archived'
  );

  async function handleUnlockPrimarySource() {
    if (unlockingSource) return;
    setUnlockingSource(true);
    try {
      await api.updateChild(child.id, { primary_source_locked: false });
      showToast(
        'Đã mở khóa tự động nguồn. Hồ sơ sẽ tự chuyển sang thiết bị trẻ khi có dữ liệu mới.',
        'success'
      );
      await reloadChild();
    } catch (err) {
      showToast(formatApiError(err, 'Không mở khóa được tự động nguồn.'), 'danger');
    } finally {
      setUnlockingSource(false);
    }
  }

  return (
    <div className="kds-detail">
      <ChildCommandCard
        child={child}
        usage={usage}
        usageRefreshing={usageRefreshing}
        days={days}
        onDaysChange={setDays}
        activeSource={activeSource}
        activeSourceLabel={activeSourceLabel}
        onSourceChange={(val) => setSourceOverride(val === child.primary_source ? '' : val)}
        dailyLimitMinutes={dailyLimitMinutes}
        todayUsedSeconds={todayUsedSeconds}
      />

      {showSourceUnlockBar && (
        <div className="kds-detail__source-lock-bar" role="region" aria-label="Khóa nguồn dữ liệu">
          <div className="kds-detail__source-lock-copy">
            <Icon name="lock" size={16} />
            <span>
              Nguồn dữ liệu mặc định đang khóa thủ công. Mở khóa để hồ sơ tự chuyển sang dữ liệu
              từ thiết bị mới ghép nối.
            </span>
          </div>
          <Button
            size="compact"
            className="kds-detail__source-unlock-btn"
            disabled={unlockingSource}
            onClick={handleUnlockPrimarySource}
          >
            <Icon name="unlock" size={14} />
            <span>{unlockingSource ? 'Đang mở khóa...' : 'Mở khóa tự động nguồn'}</span>
          </Button>
        </div>
      )}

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
          ) : isAppsPending ? (
            <TableSkeleton label="Đang tải ứng dụng trong ngày..." rows={4} />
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
          subtitle={
            isAppsPending
              ? 'Đang tải tổng thời lượng...'
              : `Tổng thời lượng: ${formatDuration(dayTotalSeconds)}`
          }
        >
          {appsError ? (
            <div className="kds-detail__pad">
              <ErrorBanner message={appsError} onRetry={reloadApps} />
            </div>
          ) : isAppsPending ? (
            <div className="kds-detail__pad">
              <TableSkeleton label="Đang tải bảng ứng dụng..." rows={5} />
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

        <ChildRulesAndDevices child={child} onDeviceMutated={reloadChild} />
      </div>
    </div>
  );
}

export function ChildDetail() {
  const { id } = useParams();
  return <ChildDetailContent key={id} childId={id} />;
}
