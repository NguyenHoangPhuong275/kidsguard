import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { api, formatApiError } from '../../api/client.js';
import { useAsyncData } from '../../hooks/useAsyncData.js';
import '../../styles/components/connectors.css';
import {
  DEFAULT_TIMEZONE,
  formatConnectorStatus,
  formatConnectorType,
  formatDateTime,
  formatDeliveryDirection,
  getConnectorCategory,
  getConnectorStatusTone,
  partitionChildrenByDemo,
} from '../../utils/format.js';
import { Badge } from '../ui/Badge.jsx';
import { Button } from '../ui/Button.jsx';
import { ConfirmDialog } from '../ui/ConfirmDialog.jsx';
import { ErrorBanner } from '../ui/ErrorBanner.jsx';
import { Icon } from '../ui/Icon.jsx';
import { TableSkeleton } from '../ui/Skeleton.jsx';
import { Switch } from '../ui/Switch.jsx';
import { useToast } from '../ui/Toast.jsx';
import { ConnectorFormDialog } from './ConnectorFormDialog.jsx';
import { WorkflowTemplatesDialog } from './WorkflowTemplatesDialog.jsx';

const CONNECTOR_ICONS = {
  telegram: 'send',
  discord: 'message-square',
  webhook: 'link',
  nextdns: 'shield-check',
  adguard_home: 'router',
};

function getConnectorEndpointHint(connector) {
  const cfg = connector?.config || {};
  if (connector?.type === 'telegram' && cfg.chat_id) return `Chat ${cfg.chat_id}`;
  if (connector?.type === 'webhook' && cfg.url) return cfg.url;
  if (connector?.type === 'nextdns' && cfg.profile_id) return `Hồ sơ ${cfg.profile_id}`;
  if (connector?.type === 'adguard_home' && cfg.base_url) {
    return cfg.client_filter ? `${cfg.base_url} · ${cfg.client_filter}` : cfg.base_url;
  }
  return '';
}

export function ConnectorsSection({
  childrenList = [],
  parentTimezone = DEFAULT_TIMEZONE,
  onDataMutated,
}) {
  const { showToast } = useToast();
  const [formOpen, setFormOpen] = useState(false);
  const [workflowsOpen, setWorkflowsOpen] = useState(false);
  const [editingConnector, setEditingConnector] = useState(null);
  const [deletingTarget, setDeletingTarget] = useState(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState('');

  const [togglingIds, setTogglingIds] = useState(() => new Set());
  const [testingIds, setTestingIds] = useState(() => new Set());
  const [syncingIds, setSyncingIds] = useState(() => new Set());
  const [expandedIds, setExpandedIds] = useState(() => new Set());
  const [deliveriesById, setDeliveriesById] = useState(() => ({}));

  const deliveryControllersRef = useRef(new Map());
  const expandedIdsRef = useRef(expandedIds);

  useLayoutEffect(() => {
    expandedIdsRef.current = expandedIds;
  }, [expandedIds]);

  const { realChildren } = useMemo(
    () => partitionChildrenByDemo(childrenList),
    [childrenList]
  );
  const activeRealChildren = useMemo(
    () => realChildren.filter((c) => c.status !== 'archived'),
    [realChildren]
  );

  const {
    data: connectorsData,
    setData: setConnectorsData,
    loading,
    refreshing,
    error,
    reload,
  } = useAsyncData(
    async (signal) => {
      const res = await api.listConnectors({ signal });
      return Array.isArray(res?.connectors) ? res.connectors : [];
    },
    [],
    {
      fallbackError: 'Không tải được danh sách kết nối nền tảng ngoài.',
      initialData: [],
    }
  );

  const connectors = useMemo(
    () => (Array.isArray(connectorsData) ? connectorsData : []),
    [connectorsData]
  );

  useEffect(() => {
    const map = deliveryControllersRef.current;
    return () => {
      for (const ctrl of map.values()) {
        ctrl.abort();
      }
      map.clear();
    };
  }, []);

  const loadDeliveries = useCallback(async (connectorId) => {
    const idKey = String(connectorId);
    deliveryControllersRef.current.get(idKey)?.abort();
    const controller = new AbortController();
    deliveryControllersRef.current.set(idKey, controller);

    setDeliveriesById((prev) => ({
      ...prev,
      [idKey]: {
        items: prev[idKey]?.items || [],
        loading: true,
        error: '',
      },
    }));

    try {
      const res = await api.listConnectorDeliveries(connectorId, { signal: controller.signal });
      if (controller.signal.aborted) return;
      setDeliveriesById((prev) => ({
        ...prev,
        [idKey]: {
          items: Array.isArray(res?.deliveries) ? res.deliveries : [],
          loading: false,
          error: '',
        },
      }));
    } catch (err) {
      if (err?.name === 'AbortError' || controller.signal.aborted) return;
      const msg = formatApiError(err, 'Không tải được lịch sử kết nối.');
      setDeliveriesById((prev) => ({
        ...prev,
        [idKey]: {
          items: prev[idKey]?.items || [],
          loading: false,
          error: msg,
        },
      }));
    } finally {
      if (deliveryControllersRef.current.get(idKey) === controller) {
        deliveryControllersRef.current.delete(idKey);
      }
    }
  }, []);

  function mergeUpdatedConnector(updated) {
    if (!updated?.id) return;
    setConnectorsData((prev) => {
      const list = Array.isArray(prev) ? prev : [];
      const exists = list.some((item) => String(item.id) === String(updated.id));
      if (!exists) return [updated, ...list];
      return list.map((item) => (String(item.id) === String(updated.id) ? updated : item));
    });
  }

  function handleOpenCreate() {
    setEditingConnector(null);
    setFormOpen(true);
  }

  function handleOpenEdit(connector) {
    setEditingConnector(connector);
    setFormOpen(true);
  }

  async function handleFormSaved({ isEdit, connector, name }) {
    if (connector) {
      mergeUpdatedConnector(connector);
    }
    showToast(
      isEdit ? `Đã cập nhật kết nối ${name}.` : `Đã thêm kết nối ${name}.`,
      'success'
    );
    await reload({ silent: true });
  }

  async function handleToggleEnabled(connector, nextEnabled) {
    const idKey = String(connector.id);
    if (togglingIds.has(idKey)) return;

    const prevSnapshot = connector;
    setTogglingIds((prev) => new Set(prev).add(idKey));
    setConnectorsData((prev) =>
      (Array.isArray(prev) ? prev : []).map((item) =>
        String(item.id) === idKey
          ? {
              ...item,
              enabled: nextEnabled,
              status: nextEnabled
                ? item.status === 'disabled'
                  ? 'active'
                  : item.status
                : 'disabled',
            }
          : item
      )
    );

    try {
      const res = await api.updateConnector(connector.id, { enabled: nextEnabled });
      if (res?.connector) {
        mergeUpdatedConnector(res.connector);
      }
      showToast(
        nextEnabled ? `Đã bật kết nối ${connector.name}.` : `Đã tạm tắt kết nối ${connector.name}.`,
        'success'
      );
    } catch (err) {
      setConnectorsData((prev) =>
        (Array.isArray(prev) ? prev : []).map((item) =>
          String(item.id) === idKey
            ? {
                ...item,
                enabled: prevSnapshot.enabled,
                status: prevSnapshot.status,
              }
            : item
        )
      );
      showToast(formatApiError(err, 'Không đổi được trạng thái kết nối.'), 'danger');
    } finally {
      setTogglingIds((prev) => {
        const next = new Set(prev);
        next.delete(idKey);
        return next;
      });
    }
  }

  async function handleTest(connector) {
    const idKey = String(connector.id);
    if (testingIds.has(idKey) || syncingIds.has(idKey)) return;

    setTestingIds((prev) => new Set(prev).add(idKey));
    try {
      const res = await api.testConnector(connector.id);
      if (res?.connector) {
        mergeUpdatedConnector(res.connector);
      }
      const latencyText =
        res?.latency_ms !== null && res?.latency_ms !== undefined ? ` (${res.latency_ms} ms)` : '';
      if (res?.ok) {
        showToast(
          res.message
            ? `${res.message}${latencyText}`
            : `Kiểm tra kết nối ${connector.name} thành công${latencyText}.`,
          'success'
        );
      } else {
        showToast(
          `Kiểm tra ${connector.name} thất bại: ${res?.message || 'Không thể kết nối'}${latencyText}.`,
          'danger'
        );
      }
      if (expandedIdsRef.current.has(idKey)) {
        loadDeliveries(connector.id);
      }
    } catch (err) {
      showToast(formatApiError(err, `Kiểm tra ${connector.name} thất bại.`), 'danger');
      await reload({ silent: true });
      if (expandedIdsRef.current.has(idKey)) {
        loadDeliveries(connector.id);
      }
    } finally {
      setTestingIds((prev) => {
        const next = new Set(prev);
        next.delete(idKey);
        return next;
      });
    }
  }

  async function handleSync(connector) {
    const idKey = String(connector.id);
    if (syncingIds.has(idKey) || testingIds.has(idKey)) return;

    setSyncingIds((prev) => new Set(prev).add(idKey));
    try {
      const res = await api.syncConnector(connector.id);
      if (res?.connector) {
        mergeUpdatedConnector(res.connector);
      } else {
        await reload({ silent: true });
      }
      const accepted = Number(res?.accepted) || 0;
      const alertsCreated = Number(res?.alerts_created) || 0;
      showToast(
        alertsCreated > 0
          ? `Đã đồng bộ ${accepted} mục dữ liệu từ ${connector.name} (${alertsCreated} cảnh báo mới).`
          : `Đã đồng bộ ${accepted} mục dữ liệu từ ${connector.name}.`,
        'success'
      );
      onDataMutated?.();
      if (expandedIdsRef.current.has(idKey)) {
        loadDeliveries(connector.id);
      }
    } catch (err) {
      showToast(formatApiError(err, `Đồng bộ ${connector.name} thất bại.`), 'danger');
      await reload({ silent: true });
      if (expandedIdsRef.current.has(idKey)) {
        loadDeliveries(connector.id);
      }
    } finally {
      setSyncingIds((prev) => {
        const next = new Set(prev);
        next.delete(idKey);
        return next;
      });
    }
  }

  function handleToggleHistory(connector) {
    const idKey = String(connector.id);
    const willOpen = !expandedIds.has(idKey);
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (willOpen) next.add(idKey);
      else next.delete(idKey);
      return next;
    });
    if (willOpen) {
      loadDeliveries(connector.id);
    } else {
      deliveryControllersRef.current.get(idKey)?.abort();
      deliveryControllersRef.current.delete(idKey);
    }
  }

  async function handleConfirmDelete() {
    if (!deletingTarget || deleting) return;
    const idKey = String(deletingTarget.id);
    const targetName = deletingTarget.name;
    setDeleting(true);
    setDeleteError('');
    try {
      await api.deleteConnector(deletingTarget.id);
      deliveryControllersRef.current.get(idKey)?.abort();
      deliveryControllersRef.current.delete(idKey);
      setDeletingTarget(null);
      setExpandedIds((prev) => {
        const next = new Set(prev);
        next.delete(idKey);
        return next;
      });
      setConnectorsData((prev) =>
        (Array.isArray(prev) ? prev : []).filter((item) => String(item.id) !== idKey)
      );
      showToast(`Đã xóa kết nối ${targetName}.`, 'success');
    } catch (err) {
      const msg = formatApiError(err, 'Xóa kết nối thất bại.');
      setDeleteError(msg);
      showToast(msg, 'danger');
    } finally {
      setDeleting(false);
    }
  }

  const summary = useMemo(() => {
    let active = 0;
    let errored = 0;
    let disabled = 0;
    for (const c of connectors) {
      if (!c.enabled || c.status === 'disabled') disabled += 1;
      else if (c.status === 'error') errored += 1;
      else active += 1;
    }
    return { active, errored, disabled };
  }, [connectors]);

  return (
    <section
      className="kds-settings__card kds-settings__card--wide"
      aria-labelledby="kds-set-connectors-title"
    >
      <header className="kds-settings__card-head">
        <span
          className="kds-settings__icon-box kds-settings__icon-box--accent"
          aria-hidden="true"
        >
          <Icon name="link" size={17} />
        </span>
        <div className="kds-settings__card-heading">
          <div className="kds-settings__title-row">
            <h2 id="kds-set-connectors-title" className="kds-settings__sec-title">
              Kết nối nền tảng ngoài
            </h2>
            {!loading && !error && (
              <Badge variant="outline" className="kds-num">
                {connectors.length} kết nối
              </Badge>
            )}
          </div>
          <p className="kds-settings__sec-desc">
            Chuyển tiếp cảnh báo tới Telegram, Discord, Webhook hoặc đồng bộ tên miền từ NextDNS và
            AdGuard Home.
          </p>
        </div>
        <div className="kds-settings__card-head-actions">
          <Button variant="default" onClick={() => setWorkflowsOpen(true)}>
            <Icon name="sparkles" size={15} />
            <span>Mẫu tự động hóa</span>
          </Button>
          <Button variant="primary" onClick={handleOpenCreate}>
            <Icon name="plus" size={15} />
            <span>Thêm kết nối</span>
          </Button>
        </div>
      </header>

      <div className="kds-settings__card-body">
        <div className={`kds-connectors ${refreshing ? 'kds-refreshing' : ''}`.trim()}>
          {error && <ErrorBanner message={error} onRetry={reload} />}

          {loading ? (
            <TableSkeleton label="Đang tải danh sách kết nối nền tảng ngoài..." rows={3} />
          ) : connectors.length === 0 ? (
            !error && (
              <div className="kds-connectors__empty">
                <p>
                  Chưa có kết nối ngoài nào. Thêm Telegram, Discord, Webhook để nhận cảnh báo ngay,
                  hoặc gắn NextDNS / AdGuard Home để đồng bộ lịch sử web.
                </p>
                <Button onClick={handleOpenCreate}>
                  <Icon name="plus" size={15} />
                  <span>Thêm kết nối đầu tiên</span>
                </Button>
              </div>
            )
          ) : (
            <>
              <div className="kds-connectors__summary" aria-label="Tóm tắt trạng thái kết nối">
                <span className="kds-connectors__summary-item">
                  <span
                    className="kds-connectors__summary-dot kds-connectors__summary-dot--ok"
                    aria-hidden="true"
                  />
                  <span>Đang hoạt động:</span>
                  <strong className="kds-num">{summary.active}</strong>
                </span>
                {summary.errored > 0 && (
                  <span className="kds-connectors__summary-item">
                    <span
                      className="kds-connectors__summary-dot kds-connectors__summary-dot--danger"
                      aria-hidden="true"
                    />
                    <span>Lỗi kết nối:</span>
                    <strong className="kds-num">{summary.errored}</strong>
                  </span>
                )}
                {summary.disabled > 0 && (
                  <span className="kds-connectors__summary-item">
                    <span
                      className="kds-connectors__summary-dot kds-connectors__summary-dot--neutral"
                      aria-hidden="true"
                    />
                    <span>Tạm tắt:</span>
                    <strong className="kds-num">{summary.disabled}</strong>
                  </span>
                )}
              </div>

              <ul className="kds-connectors__list">
                {connectors.map((c) => {
                  const idKey = String(c.id);
                  const isDnsSync = getConnectorCategory(c.type) === 'dns_sync';
                  const effectiveStatus = !c.enabled ? 'disabled' : c.status || 'active';
                  const cardState =
                    effectiveStatus === 'disabled'
                      ? 'disabled'
                      : effectiveStatus === 'error'
                        ? 'error'
                        : 'active';
                  const isToggling = togglingIds.has(idKey);
                  const isTesting = testingIds.has(idKey);
                  const isSyncing = syncingIds.has(idKey);
                  const isExpanded = expandedIds.has(idKey);
                  const deliveryState = deliveriesById[idKey];
                  const endpointHint = getConnectorEndpointHint(c);

                  return (
                    <li
                      key={c.id}
                      data-connector-card={c.name}
                      className={`kds-connector-card kds-connector-card--${cardState}`}
                    >
                      <div className="kds-connector-card__top">
                        <div className="kds-connector-card__identity">
                          <span
                            className={`kds-connector-card__icon kds-connector-card__icon--${c.type}`}
                            aria-hidden="true"
                          >
                            <Icon name={CONNECTOR_ICONS[c.type] || 'link'} size={17} />
                          </span>

                          <div className="kds-connector-card__info">
                            <div className="kds-connector-card__title-row">
                              <span className="kds-connector-card__name">{c.name}</span>
                              <Badge tone="neutral">{formatConnectorType(c.type)}</Badge>
                              <Badge tone={getConnectorStatusTone(effectiveStatus)}>
                                {formatConnectorStatus(effectiveStatus)}
                              </Badge>
                              <Badge tone="accent" variant="outline">
                                {isDnsSync ? 'Đồng bộ DNS' : 'Nhận cảnh báo'}
                              </Badge>
                            </div>

                            <div className="kds-connector-card__meta">
                              <span className="kds-connector-card__meta-item">
                                {c.child_name
                                  ? `Hồ sơ: ${c.child_name}`
                                  : isDnsSync
                                    ? 'Chưa gắn hồ sơ trẻ'
                                    : 'Tất cả hồ sơ trẻ thật'}
                              </span>

                              {endpointHint && (
                                <span className="kds-connector-card__meta-item kds-mono">
                                  {endpointHint}
                                </span>
                              )}

                              {c.has_secret && c.secret_preview && (
                                <span className="kds-connector-card__meta-item">
                                  <span>Khóa:</span>
                                  <span className="kds-mono">{c.secret_preview}</span>
                                </span>
                              )}

                              {c.last_tested_at && (
                                <span className="kds-connector-card__meta-item">
                                  <span>Kiểm tra:</span>
                                  <span className="kds-num">
                                    {formatDateTime(c.last_tested_at, parentTimezone)}
                                  </span>
                                </span>
                              )}

                              {isDnsSync && c.last_synced_at && (
                                <span className="kds-connector-card__meta-item">
                                  <span>Đồng bộ:</span>
                                  <span className="kds-num">
                                    {formatDateTime(c.last_synced_at, parentTimezone)}
                                  </span>
                                </span>
                              )}
                            </div>
                          </div>
                        </div>

                        {c.last_error && (
                          <div className="kds-connector-card__error" role="status">
                            <Icon name="alert-triangle" size={14} />
                            <span>{c.last_error}</span>
                          </div>
                        )}
                      </div>

                      <div className="kds-connector-card__actions">
                        <div className="kds-connector-card__actions-group">
                          <Switch
                            checked={Boolean(c.enabled)}
                            disabled={isToggling}
                            label={c.enabled ? 'Đang bật' : 'Tạm tắt'}
                            ariaLabel={`${c.enabled ? 'Tắt' : 'Bật'} kết nối ${c.name}`}
                            onChange={(next) => handleToggleEnabled(c, next)}
                          />

                          <Button
                            size="compact"
                            disabled={isTesting || isSyncing}
                            onClick={() => handleTest(c)}
                          >
                            <Icon name="zap" size={14} />
                            <span>{isTesting ? 'Đang kiểm tra...' : 'Kiểm tra'}</span>
                          </Button>

                          {isDnsSync && (
                            <Button
                              size="compact"
                              disabled={isSyncing || isTesting || !c.enabled}
                              onClick={() => handleSync(c)}
                            >
                              <Icon name="refresh" size={14} />
                              <span>{isSyncing ? 'Đang đồng bộ...' : 'Đồng bộ ngay'}</span>
                            </Button>
                          )}
                        </div>

                        <div className="kds-connector-card__actions-group">
                          <Button
                            variant="ghost"
                            size="compact"
                            className="kds-connector-card__expand-btn"
                            aria-expanded={isExpanded}
                            aria-controls={`kds-conn-deliveries-${c.id}`}
                            onClick={() => handleToggleHistory(c)}
                          >
                            <Icon name="clock" size={14} />
                            <span>Lịch sử</span>
                            <span
                              className={`kds-connector-card__chevron ${isExpanded ? 'kds-connector-card__chevron--open' : ''}`.trim()}
                              aria-hidden="true"
                            >
                              <Icon name="chevron-down" size={14} />
                            </span>
                          </Button>

                          <Button
                            variant="ghost"
                            size="compact"
                            onClick={() => handleOpenEdit(c)}
                          >
                            <Icon name="pencil" size={14} />
                            <span>Sửa</span>
                          </Button>

                          <Button
                            variant="danger-ghost"
                            size="compact"
                            onClick={() => {
                              setDeleteError('');
                              setDeletingTarget(c);
                            }}
                          >
                            <Icon name="trash" size={14} />
                            <span>Xóa</span>
                          </Button>
                        </div>
                      </div>

                      {isExpanded && (
                        <div id={`kds-conn-deliveries-${c.id}`} className="kds-delivery-panel">
                          <div className="kds-delivery-panel__head">
                            <span className="kds-delivery-panel__title">
                              <Icon name="activity" size={14} />
                              <span>Lịch sử kết nối gần đây</span>
                            </span>
                            <Button
                              variant="ghost"
                              size="compact"
                              disabled={Boolean(deliveryState?.loading)}
                              onClick={() => loadDeliveries(c.id)}
                            >
                              <Icon name="refresh" size={14} />
                              <span>Làm mới</span>
                            </Button>
                          </div>

                          {deliveryState?.error && (
                            <div className="kds-delivery-panel__empty">
                              <ErrorBanner
                                message={deliveryState.error}
                                onRetry={() => loadDeliveries(c.id)}
                              />
                            </div>
                          )}

                          {deliveryState?.loading && !(deliveryState?.items?.length > 0) ? (
                            <div className="kds-delivery-panel__empty">
                              <TableSkeleton label="Đang tải lịch sử kết nối..." rows={2} />
                            </div>
                          ) : !deliveryState?.error &&
                            (!deliveryState?.items || deliveryState.items.length === 0) ? (
                            <p className="kds-delivery-panel__empty">
                              Chưa có lượt kiểm tra, gửi cảnh báo hoặc đồng bộ nào.
                            </p>
                          ) : (
                            <ul className="kds-delivery-list">
                              {(deliveryState?.items || []).map((item) => {
                                const isSuccess = item.status === 'success';
                                return (
                                  <li
                                    key={item.id}
                                    className={`kds-delivery-item kds-delivery-item--${isSuccess ? 'success' : 'failed'}`}
                                  >
                                    <div className="kds-delivery-item__lead">
                                      <span
                                        className={`kds-delivery-item__dot kds-delivery-item__dot--${isSuccess ? 'success' : 'failed'}`}
                                        aria-hidden="true"
                                      />
                                      <div className="kds-delivery-item__body">
                                        <div className="kds-delivery-item__meta">
                                          <span>{formatDeliveryDirection(item.direction)}</span>
                                          <Badge tone={isSuccess ? 'ok' : 'danger'}>
                                            {isSuccess ? 'Thành công' : 'Thất bại'}
                                          </Badge>
                                          {item.http_status !== null &&
                                            item.http_status !== undefined && (
                                              <Badge variant="outline" className="kds-num">
                                                HTTP {item.http_status}
                                              </Badge>
                                            )}
                                        </div>
                                        {item.summary && (
                                          <p className="kds-delivery-item__summary">
                                            {item.summary}
                                          </p>
                                        )}
                                        {item.error_message && (
                                          <p className="kds-delivery-item__error">
                                            {item.error_message}
                                          </p>
                                        )}
                                      </div>
                                    </div>

                                    <div className="kds-delivery-item__metrics">
                                      {item.latency_ms !== null &&
                                        item.latency_ms !== undefined && (
                                          <span className="kds-num">{item.latency_ms} ms</span>
                                        )}
                                      <span className="kds-num">
                                        {formatDateTime(item.created_at, parentTimezone)}
                                      </span>
                                    </div>
                                  </li>
                                );
                              })}
                            </ul>
                          )}
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
            </>
          )}
        </div>
      </div>

      <ConnectorFormDialog
        open={formOpen}
        editingConnector={editingConnector}
        activeRealChildren={activeRealChildren}
        onClose={() => setFormOpen(false)}
        onSaved={handleFormSaved}
      />

      <WorkflowTemplatesDialog
        open={workflowsOpen}
        onClose={() => setWorkflowsOpen(false)}
      />

      <ConfirmDialog
        open={Boolean(deletingTarget)}
        busy={deleting}
        title="Xác nhận xóa kết nối"
        confirmLabel="Xóa kết nối"
        error={deleteError}
        onClose={() => {
          if (!deleting) setDeletingTarget(null);
        }}
        onConfirm={handleConfirmDelete}
      >
        <p className="kds-settings__text">
          Xóa vĩnh viễn kết nối <strong>{deletingTarget?.name || ''}</strong> và toàn bộ lịch sử
          gửi của kết nối này? Các cảnh báo và dữ liệu đã đồng bộ trước đó trong KidsGuard vẫn được
          giữ nguyên.
        </p>
      </ConfirmDialog>
    </section>
  );
}
