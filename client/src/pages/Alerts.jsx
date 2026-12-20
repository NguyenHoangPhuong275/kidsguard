import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { api, formatApiError } from '../api/client.js';
import { AlertItem } from '../components/alerts/AlertItem.jsx';
import { PageHeader } from '../components/layout/PageHeader.jsx';
import { Button } from '../components/ui/Button.jsx';
import { ChildMenu } from '../components/ui/ChildMenu.jsx';
import { ErrorBanner } from '../components/ui/ErrorBanner.jsx';
import { Icon } from '../components/ui/Icon.jsx';
import { SegmentedControl } from '../components/ui/SegmentedControl.jsx';
import { PageSkeleton } from '../components/ui/Skeleton.jsx';
import { useToast } from '../components/ui/Toast.jsx';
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
  const { showToast } = useToast();
  const [childId, setChildId] = useState('');
  const [isRead, setIsRead] = useState('');
  const [page, setPage] = useState(1);
  const [globalUnreadCount, setGlobalUnreadCount] = useState(null);

  const [busyAlertIds, setBusyAlertIds] = useState(() => new Set());
  const [markingAll, setMarkingAll] = useState(false);

  const filterKey = `${childId}:${isRead}:${page}`;
  const unreadControllerRef = useRef(null);
  const filterKeyRef = useRef(filterKey);
  const pageRef = useRef(page);
  const inFlightByFilterRef = useRef(new Map());
  const pendingSyncFilterRef = useRef(null);
  const pendingClampFilterRef = useRef(null);
  const rollbackForFilterRef = useRef(null);
  const prefetchedClampRef = useRef(null);

  useLayoutEffect(() => {
    filterKeyRef.current = filterKey;
    pageRef.current = page;
    if (pendingSyncFilterRef.current !== filterKey) {
      pendingSyncFilterRef.current = null;
    }
    if (pendingClampFilterRef.current !== filterKey) {
      pendingClampFilterRef.current = null;
    }
    if (rollbackForFilterRef.current !== filterKey) {
      rollbackForFilterRef.current = null;
    }
  }, [filterKey, page]);

  const selectedChild = useMemo(
    () => childrenList.find((c) => String(c.id) === String(childId)) || null,
    [childrenList, childId]
  );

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
        const totalUnread = res.pagination?.total ?? 0;
        setGlobalUnreadCount(totalUnread);
        onUnreadCountChange?.(totalUnread);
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
    setData: setAlertsState,
    loading,
    refreshing,
    error,
    setError,
    reload,
  } = useAsyncData(
    async (signal) => {
      const currentKey = `${childId}:${isRead}:${page}`;
      if (prefetchedClampRef.current && prefetchedClampRef.current.key === currentKey) {
        const cached = prefetchedClampRef.current.data;
        prefetchedClampRef.current = null;
        return cached;
      }
      prefetchedClampRef.current = null;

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

      if (nextPag.pages > 0 && page > nextPag.pages) {
        const targetPage = nextPag.pages;
        const clampedRes = await api.getAlerts({
          childId: childId || undefined,
          isRead: isRead || undefined,
          page: targetPage,
          limit: ALERTS_PAGE_SIZE,
          signal,
        });
        if (signal.aborted) return undefined;

        const clampedPag = clampedRes.pagination || {
          page: targetPage,
          limit: ALERTS_PAGE_SIZE,
          total: 0,
          pages: targetPage,
        };
        const clampedResult = {
          items: clampedRes.data || [],
          pagination: clampedPag,
        };

        if (!childId && isRead === 'false') {
          setGlobalUnreadCount(clampedPag.total);
          onUnreadCountChange?.(clampedPag.total);
        }
        prefetchedClampRef.current = {
          key: `${childId}:${isRead}:${targetPage}`,
          data: clampedResult,
        };
        setPage(targetPage);
        return clampedResult;
      }

      if (!childId && isRead === 'false') {
        setGlobalUnreadCount(nextPag.total);
        onUnreadCountChange?.(nextPag.total);
      }

      return { items, pagination: nextPag };
    },
    [childId, isRead, page, onUnreadCountChange],
    {
      initialData: INITIAL_ALERTS_STATE,
      fallbackError: 'Không tải được danh sách cảnh báo.',
    }
  );

  const { items: alerts, pagination } = alertsState;

  const hasUnreadInScope = useMemo(() => {
    if (isRead === 'false') {
      return (pagination.total || 0) > 0 || alerts.some((a) => !a.is_read);
    }
    if (globalUnreadCount === 0) return false;
    if (!childId) {
      if (globalUnreadCount !== null) return globalUnreadCount > 0;
      return alerts.some((a) => !a.is_read);
    }
    if (isRead === '' && (pagination.pages || 0) <= 1) {
      return alerts.some((a) => !a.is_read);
    }
    return globalUnreadCount === null ? true : globalUnreadCount > 0;
  }, [isRead, pagination.total, pagination.pages, alerts, globalUnreadCount, childId]);

  async function handleMarkRead(alertId) {
    const activeFilterKey = filterKeyRef.current;
    const filterIsUnread = isRead === 'false';
    const targetIndex = alerts.findIndex((a) => a.id === alertId);
    const targetAlert = targetIndex >= 0 ? alerts[targetIndex] : null;
    const remainingUnreadOnPage = alerts.filter((a) => !a.is_read && a.id !== alertId).length;
    const willEmptyTailPage = filterIsUnread && pageRef.current > 1 && remainingUnreadOnPage === 0;

    const prevInFlight = inFlightByFilterRef.current.get(activeFilterKey) || 0;
    if (prevInFlight === 0 && rollbackForFilterRef.current === activeFilterKey) {
      rollbackForFilterRef.current = null;
    }
    inFlightByFilterRef.current.set(activeFilterKey, prevInFlight + 1);

    setError('');
    setBusyAlertIds((prev) => {
      const next = new Set(prev);
      next.add(alertId);
      return next;
    });

    // Keep last item mounted while clamping page > 1 so empty state never flashes
    if (filterIsUnread && !willEmptyTailPage) {
      setAlertsState((prev) => ({
        items: prev.items.filter((a) => a.id !== alertId),
        pagination: {
          ...prev.pagination,
          total: Math.max(0, (prev.pagination.total || 0) - 1),
        },
      }));
    } else {
      setAlertsState((prev) => ({
        items: prev.items.map((a) => (a.id === alertId ? { ...a, is_read: true } : a)),
        pagination: filterIsUnread
          ? {
              ...prev.pagination,
              total: Math.max(0, (prev.pagination.total || 0) - 1),
            }
          : prev.pagination,
      }));
    }

    setGlobalUnreadCount((prev) => (prev === null ? null : Math.max(0, prev - 1)));

    try {
      await api.markAlertRead(alertId);
      if (filterKeyRef.current === activeFilterKey) {
        pendingSyncFilterRef.current = activeFilterKey;
        if (willEmptyTailPage && rollbackForFilterRef.current !== activeFilterKey) {
          pendingClampFilterRef.current = activeFilterKey;
        }
      } else {
        syncGlobalUnread();
      }
      showToast('Đã đánh dấu cảnh báo đã đọc.', 'success');
    } catch (err) {
      const msg = formatApiError(err, 'Không đánh dấu đã đọc được.');
      setGlobalUnreadCount((prev) => (prev === null ? null : prev + 1));
      if (pendingClampFilterRef.current === activeFilterKey) {
        pendingClampFilterRef.current = null;
      }
      rollbackForFilterRef.current = activeFilterKey;
      if (filterKeyRef.current === activeFilterKey) {
        if (filterIsUnread && !willEmptyTailPage && targetAlert) {
          setAlertsState((prev) => {
            if (prev.items.some((a) => a.id === alertId)) return prev;
            const nextItems = [...prev.items];
            nextItems.splice(Math.min(targetIndex, nextItems.length), 0, targetAlert);
            return {
              items: nextItems,
              pagination: {
                ...prev.pagination,
                total: (prev.pagination.total || 0) + 1,
              },
            };
          });
        } else {
          setAlertsState((prev) => ({
            items: prev.items.map((a) => (a.id === alertId ? { ...a, is_read: false } : a)),
            pagination: filterIsUnread
              ? {
                  ...prev.pagination,
                  total: (prev.pagination.total || 0) + 1,
                }
              : prev.pagination,
          }));
        }
        setError(msg);
      }
      showToast(msg, 'danger');
    } finally {
      setBusyAlertIds((prev) => {
        if (!prev.has(alertId)) return prev;
        const next = new Set(prev);
        next.delete(alertId);
        return next;
      });
      const remaining = Math.max(
        0,
        (inFlightByFilterRef.current.get(activeFilterKey) || 1) - 1
      );
      const hadRollback = rollbackForFilterRef.current === activeFilterKey;
      if (remaining === 0) {
        inFlightByFilterRef.current.delete(activeFilterKey);
        if (hadRollback) {
          rollbackForFilterRef.current = null;
        }
      } else {
        inFlightByFilterRef.current.set(activeFilterKey, remaining);
      }

      if (
        remaining === 0 &&
        filterKeyRef.current === activeFilterKey &&
        pendingSyncFilterRef.current === activeFilterKey
      ) {
        const shouldClamp = !hadRollback && pendingClampFilterRef.current === activeFilterKey;
        pendingSyncFilterRef.current = null;
        pendingClampFilterRef.current = null;
        syncGlobalUnread();
        if (shouldClamp && pageRef.current > 1) {
          setPage((p) => Math.max(1, p - 1));
        } else if (!hadRollback) {
          reload({ silent: true });
        }
      }
    }
  }

  async function handleReadAll() {
    if (busyAlertIds.size > 0) return;
    setMarkingAll(true);
    setError('');
    const targetChildId = childId;
    const targetChildName = selectedChild?.display_name || '';
    try {
      await api.markAllAlertsRead(targetChildId || undefined);
      if (!targetChildId) {
        setGlobalUnreadCount(0);
        onUnreadCountChange?.(0);
      } else {
        syncGlobalUnread();
      }
      showToast(
        targetChildName
          ? `Đã đánh dấu tất cả cảnh báo của ${targetChildName} là đã đọc.`
          : 'Đã đánh dấu tất cả cảnh báo là đã đọc.',
        'success'
      );
      if (pageRef.current !== 1) {
        setPage(1);
      } else {
        await reload();
      }
    } catch (err) {
      const msg = formatApiError(err, 'Không cập nhật được tất cả cảnh báo.');
      setError(msg);
      showToast(msg, 'danger');
    } finally {
      setMarkingAll(false);
    }
  }

  function handlePageChange(nextPage) {
    setPage(nextPage);
    window.scrollTo?.({ top: 0, behavior: 'auto' });
  }

  const readAllLabel = markingAll
    ? 'Đang cập nhật...'
    : selectedChild
      ? `Đánh dấu tất cả đã đọc (${selectedChild.display_name})`
      : 'Đánh dấu tất cả đã đọc';

  return (
    <div className="kds-alerts">
      <PageHeader
        title="Cảnh báo"
        subtitle={
          <>
            <strong className="kds-alerts__count kds-num">{pagination.total}</strong> cảnh báo
            {selectedChild ? ` của ${selectedChild.display_name}` : ''}
          </>
        }
        actions={
          <Button
            variant="primary"
            className="kds-alerts__read-all-btn"
            onClick={handleReadAll}
            disabled={markingAll || loading || busyAlertIds.size > 0 || !hasUnreadInScope}
          >
            <Icon name="check-circle" size={16} />
            <span className="kds-alerts__read-all-label">{readAllLabel}</span>
          </Button>
        }
      />

      <ErrorBanner message={error} onRetry={reload} className="kds-alerts__error" />

      <section className="kds-alerts__ledger" aria-label="Danh sách cảnh báo">
        <div className="kds-alerts__toolbar">
          <SegmentedControl
            options={READ_TABS}
            value={isRead}
            onChange={(val) => {
              setIsRead(val);
              setPage(1);
            }}
            ariaLabel="Lọc trạng thái đọc"
          />

          <ChildMenu
            childrenList={childrenList}
            value={childId}
            onChange={(val) => {
              setChildId(val);
              setPage(1);
            }}
            allowEmpty
            emptyLabel="Tất cả hồ sơ trẻ"
            ariaLabel="Lọc theo trẻ"
            className="kds-alerts__select"
            align="right"
          />
        </div>

        {loading ? (
          <div className="kds-alerts__pad">
            <PageSkeleton label="Đang tải cảnh báo..." variant="list" />
          </div>
        ) : alerts.length === 0 ? (
          <div className={`kds-alerts__pad ${refreshing ? 'kds-refreshing' : ''}`.trim()}>
            <div className="kds-empty">
              <span className="kds-empty__icon" aria-hidden="true">
                <Icon name="check-circle" size={18} />
              </span>
              <p className="kds-empty__title">Không có cảnh báo nào</p>
            </div>
          </div>
        ) : (
          <>
            <ul className={`kds-alerts__list ${refreshing ? 'kds-refreshing' : ''}`.trim()}>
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
                  onClick={() => handlePageChange(Math.max(1, page - 1))}
                >
                  Trang trước
                </Button>
                <span className="kds-num kds-alerts__page-info">
                  Trang {pagination.page} / {pagination.pages}
                </span>
                <Button
                  size="compact"
                  disabled={page >= pagination.pages}
                  onClick={() => handlePageChange(Math.min(pagination.pages, page + 1))}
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
