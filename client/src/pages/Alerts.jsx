import { useCallback, useEffect, useRef, useState } from 'react';
import { api, formatApiError } from '../api/client.js';
import { AlertItem } from '../components/alerts/AlertItem.jsx';
import { Button } from '../components/ui/Button.jsx';
import { ChildSelect } from '../components/ui/ChildSelect.jsx';
import { ErrorBanner } from '../components/ui/ErrorBanner.jsx';
import { Icon } from '../components/ui/Icon.jsx';
import { useAsyncData } from '../hooks/useAsyncData.js';
import '../styles/pages/alerts.css';

const ALERTS_PAGE_SIZE = 20;

const READ_TABS = [
  { value: '', label: 'Tất cả' },
  { value: 'false', label: 'Chưa đọc' },
  { value: 'true', label: 'Đã đọc' },
];

const INITIAL_ALERTS_STATE = {
  items: [],
  pagination: {
    page: 1,
    limit: ALERTS_PAGE_SIZE,
    total: 0,
    pages: 0,
  },
};

export function Alerts({ parent, childrenList = [], onUnreadCountChange }) {
  const [childId, setChildId] = useState('');
  const [isRead, setIsRead] = useState('');
  const [page, setPage] = useState(1);
  const [reloadTick, setReloadTick] = useState(0);

  const [busyAlertIds, setBusyAlertIds] = useState(() => new Set());
  const [markingAll, setMarkingAll] = useState(false);

  const unreadControllerRef = useRef(null);

  const syncGlobalUnread = useCallback(async () => {
    unreadControllerRef.current?.abort();
    const controller = new AbortController();
    unreadControllerRef.current = controller;
    try {
      const res = await api.getAlerts({
        isRead: 'false',
        page: 1,
        limit: 1,
        signal: controller.signal,
      });
      if (!controller.signal.aborted) {
        onUnreadCountChange?.(res.pagination?.total ?? 0);
      }
    } catch {
      // Non-blocking badge sync
    } finally {
      if (unreadControllerRef.current === controller) {
        unreadControllerRef.current = null;
      }
    }
  }, [onUnreadCountChange]);

  useEffect(() => {
    syncGlobalUnread();
    return () => {
      unreadControllerRef.current?.abort();
      unreadControllerRef.current = null;
    };
  }, [syncGlobalUnread]);

  const {
    data: alertsState,
    loading,
    error,
    setError,
    reload,
  } = useAsyncData(
    async (signal) => {
      const res = await api.getAlerts({
        childId: childId || undefined,
        isRead: isRead || undefined,
        page,
        limit: ALERTS_PAGE_SIZE,
        signal,
      });
      if (signal.aborted) return undefined;

      const nextPag = res.pagination || {
        page,
        limit: ALERTS_PAGE_SIZE,
        total: 0,
        pages: 0,
      };
      const items = res.data || [];

      if (items.length === 0 && page > 1 && nextPag.pages > 0) {
        setPage(nextPag.pages);
        return undefined;
      }

      if (!childId && isRead === 'false') {
        onUnreadCountChange?.(nextPag.total);
      }

      return { items, pagination: nextPag };
    },
    [childId, isRead, page, reloadTick, onUnreadCountChange],
    {
      initialData: INITIAL_ALERTS_STATE,
      fallbackError: 'Không tải được danh sách cảnh báo.',
    }
  );

  const { items: alerts, pagination } = alertsState;

  async function handleMarkRead(alertId) {
    setError('');
    setBusyAlertIds((prev) => {
      const next = new Set(prev);
      next.add(alertId);
      return next;
    });
    try {
      await api.markAlertRead(alertId);
      setReloadTick((t) => t + 1);
      if (childId || isRead !== 'false') {
        syncGlobalUnread();
      }
    } catch (err) {
      setError(formatApiError(err, 'Không đánh dấu đã đọc được.'));
    } finally {
      setBusyAlertIds((prev) => {
        if (!prev.has(alertId)) return prev;
        const next = new Set(prev);
        next.delete(alertId);
        return next;
      });
    }
  }

  async function handleReadAll() {
    setMarkingAll(true);
    setError('');
    const targetChildId = childId;
    try {
      await api.markAllAlertsRead(targetChildId || undefined);
      if (!targetChildId) {
        onUnreadCountChange?.(0);
      } else {
        syncGlobalUnread();
      }
      setPage(1);
      setReloadTick((t) => t + 1);
    } catch (err) {
      setError(formatApiError(err, 'Không cập nhật được tất cả cảnh báo.'));
    } finally {
      setMarkingAll(false);
    }
  }

  return (
    <div className="kds-alerts">
      <div className="kds-page-header">
        <div>
          <h1 className="kds-page-header__title">Cảnh báo</h1>
          <p className="kds-page-header__subtitle">
            Tổng cộng <strong className="kds-alerts__count kds-num">{pagination.total}</strong>{' '}
            cảnh báo khớp bộ lọc.
          </p>
        </div>
        <div className="kds-page-header__actions">
          <Button variant="primary" onClick={handleReadAll} disabled={markingAll}>
            <Icon name="check-circle" size={16} />
            {markingAll ? 'Đang cập nhật...' : 'Đánh dấu tất cả đã đọc'}
          </Button>
        </div>
      </div>

      <ErrorBanner message={error} onRetry={reload} className="kds-alerts__error" />

      <section className="kds-alerts__ledger" aria-label="Sổ nhật ký cảnh báo">
        <div className="kds-alerts__toolbar">
          <div className="kds-alerts__tabs" role="group" aria-label="Lọc trạng thái đọc">
            {READ_TABS.map((tab) => (
              <button
                key={tab.label}
                type="button"
                aria-pressed={isRead === tab.value}
                className={`kds-alerts__tab ${isRead === tab.value ? 'kds-alerts__tab--active' : ''}`}
                onClick={() => {
                  setIsRead(tab.value);
                  setPage(1);
                }}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <ChildSelect
            ariaLabel="Lọc theo trẻ"
            className="kds-alerts__select"
            childrenList={childrenList}
            value={childId}
            onChange={(val) => {
              setChildId(val);
              setPage(1);
            }}
          />
        </div>

        {loading ? (
          <div className="kds-alerts__pad">
            <div className="kds-banner" role="status">
              Đang tải cảnh báo...
            </div>
          </div>
        ) : alerts.length === 0 ? (
          <div className="kds-alerts__pad">
            <div className="kds-empty">
              <span className="kds-empty__icon" aria-hidden="true">
                <Icon name="check-circle" size={18} />
              </span>
              <p className="kds-empty__title">Không có cảnh báo nào</p>
            </div>
          </div>
        ) : (
          <>
            <ul className="kds-alerts__list">
              {alerts.map((alert) => {
                const isBusy = busyAlertIds.has(alert.id);
                return (
                  <AlertItem
                    key={alert.id}
                    alert={alert}
                    timeZone={parent?.timezone}
                    showChildBadge
                    action={
                      !alert.is_read ? (
                        <Button
                          variant="secondary"
                          size="compact"
                          disabled={isBusy || markingAll}
                          onClick={() => handleMarkRead(alert.id)}
                        >
                          <Icon name="check" size={14} />
                          {isBusy ? 'Đang lưu...' : 'Đã đọc'}
                        </Button>
                      ) : (
                        <span className="kds-alerts__read-done">
                          <Icon name="check" size={14} />
                          Đã đọc
                        </span>
                      )
                    }
                  />
                );
              })}
            </ul>

            {pagination.pages > 1 && (
              <div className="kds-alerts__pager">
                <Button
                  size="compact"
                  disabled={page <= 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                >
                  Trang trước
                </Button>
                <span className="kds-mono kds-alerts__page-info">
                  Trang {pagination.page} / {pagination.pages}
                </span>
                <Button
                  size="compact"
                  disabled={page >= pagination.pages}
                  onClick={() => setPage((p) => Math.min(pagination.pages, p + 1))}
                >
                  Trang sau
                </Button>
              </div>
            )}
          </>
        )}
      </section>
    </div>
  );
}
