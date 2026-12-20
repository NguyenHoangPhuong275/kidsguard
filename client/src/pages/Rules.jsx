import { useCallback, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api, formatApiError } from '../api/client.js';
import { RuleFormDialog } from '../components/rules/RuleFormDialog.jsx';
import { Avatar } from '../components/ui/Avatar.jsx';
import { Badge } from '../components/ui/Badge.jsx';
import { Button } from '../components/ui/Button.jsx';
import { ChildMenu } from '../components/ui/ChildMenu.jsx';
import { ConfirmDialog } from '../components/ui/ConfirmDialog.jsx';
import { ErrorBanner } from '../components/ui/ErrorBanner.jsx';
import { Icon } from '../components/ui/Icon.jsx';
import { Switch } from '../components/ui/Switch.jsx';
import { useToast } from '../components/ui/Toast.jsx';
import { useAsyncData } from '../hooks/useAsyncData.js';
import '../styles/pages/rules.css';
import {
  formatRuleParts,
  hasDemoLabel,
  RULE_TYPE_LABELS,
  RULE_TYPE_TONES,
} from '../utils/format.js';

export function Rules({ childrenList = [], onDataMutated }) {
  const { showToast } = useToast();
  const [searchParams, setSearchParams] = useSearchParams();
  const filterChildId = searchParams.get('childId') || '';

  const {
    data: rules,
    setData: setRules,
    loading,
    refreshing,
    error,
    setError,
    reload,
  } = useAsyncData(
    async (signal) => {
      const res = await api.getRules(filterChildId || undefined, { signal });
      return res.data || [];
    },
    [filterChildId],
    { initialData: [], fallbackError: 'Không tải được danh sách quy tắc.' }
  );

  const [modalOpen, setModalOpen] = useState(false);
  const [editingRule, setEditingRule] = useState(null);
  const [createChildId, setCreateChildId] = useState('');
  const [busyRuleIds, setBusyRuleIds] = useState(() => new Set());

  const [deleteConfirmOpen, setDeleteConfirmOpen] = useState(false);
  const [deletingRule, setDeletingRule] = useState(null);
  const [deleteError, setDeleteError] = useState('');
  const [deleting, setDeleting] = useState(false);

  const inFlightCountRef = useRef(0);
  const pendingSilentReloadRef = useRef(false);

  const handleRuleSaved = useCallback(
    async (info) => {
      await reload();
      onDataMutated?.();
      const ruleLabel = info?.type ? RULE_TYPE_LABELS[info.type] || '' : '';
      if (info?.isEdit) {
        showToast(ruleLabel ? `Đã cập nhật quy tắc ${ruleLabel}.` : 'Đã cập nhật quy tắc.', 'success');
      } else {
        showToast(ruleLabel ? `Đã tạo quy tắc ${ruleLabel}.` : 'Đã tạo quy tắc mới.', 'success');
      }
    },
    [reload, onDataMutated, showToast]
  );

  const summary = useMemo(() => {
    let enabled = 0;
    let limits = 0;
    let watched = 0;
    let schedules = 0;

    for (const row of rules) {
      if (row.enabled) enabled += 1;
      if (row.type === 'daily_limit' || row.type === 'app_limit') limits += 1;
      else if (row.type === 'app_block') watched += 1;
      else if (row.type === 'bedtime' || row.type === 'school_time') schedules += 1;
    }

    return {
      total: rules.length,
      enabled,
      limits,
      watched,
      schedules,
    };
  }, [rules]);

  const groupedRules = useMemo(() => {
    const map = new Map();
    for (const row of rules) {
      const key = String(row.child_id);
      let group = map.get(key);
      if (!group) {
        group = {
          childId: key,
          childName: row.child_name || 'Hồ sơ trẻ',
          childIsDemo: Boolean(row.child_is_demo),
          enabledCount: 0,
          items: [],
        };
        map.set(key, group);
      }
      if (row.enabled) group.enabledCount += 1;
      group.items.push(row);
    }
    return Array.from(map.values());
  }, [rules]);

  async function handleToggle(rule) {
    const prevEnabled = Boolean(rule.enabled);
    const nextEnabled = !prevEnabled;
    const ruleLabel = RULE_TYPE_LABELS[rule.type] || rule.type;

    inFlightCountRef.current += 1;
    setError('');
    setRules((prev) =>
      prev.map((r) => (r.id === rule.id ? { ...r, enabled: nextEnabled } : r))
    );
    setBusyRuleIds((prev) => {
      const next = new Set(prev);
      next.add(rule.id);
      return next;
    });

    try {
      const res = await api.updateRule(rule.id, { enabled: nextEnabled });
      const serverRule = res?.data;
      if (serverRule && typeof serverRule === 'object') {
        setRules((prev) =>
          prev.map((r) => (r.id === rule.id ? { ...r, ...serverRule } : r))
        );
      }
      pendingSilentReloadRef.current = true;
      onDataMutated?.();
      showToast(
        nextEnabled ? `Đã bật quy tắc ${ruleLabel}.` : `Đã tắt quy tắc ${ruleLabel}.`,
        'success'
      );
    } catch (err) {
      setRules((prev) =>
        prev.map((r) => (r.id === rule.id ? { ...r, enabled: prevEnabled } : r))
      );
      setError(formatApiError(err, 'Cập nhật trạng thái quy tắc thất bại.'));
    } finally {
      setBusyRuleIds((prev) => {
        if (!prev.has(rule.id)) return prev;
        const next = new Set(prev);
        next.delete(rule.id);
        return next;
      });
      inFlightCountRef.current = Math.max(0, inFlightCountRef.current - 1);
      if (inFlightCountRef.current === 0 && pendingSilentReloadRef.current) {
        pendingSilentReloadRef.current = false;
        reload({ silent: true });
      }
    }
  }

  async function handleConfirmDelete() {
    if (!deletingRule) return;
    const ruleLabel = RULE_TYPE_LABELS[deletingRule.type] || deletingRule.type;
    setDeleting(true);
    setDeleteError('');
    try {
      await api.deleteRule(deletingRule.id);
      await reload();
      onDataMutated?.();
      setDeleting(false);
      setDeleteConfirmOpen(false);
      showToast(`Đã xóa quy tắc ${ruleLabel}.`, 'success');
    } catch (err) {
      setDeleteError(formatApiError(err, 'Xóa quy tắc thất bại.'));
    } finally {
      setDeleting(false);
    }
  }

  const noChildren = childrenList.length === 0;

  return (
    <div className="kds-rules">
      <div className="kds-page-header">
        <div>
          <div className="kds-rules__title-row">
            <h1 className="kds-page-header__title">Quy tắc cảnh báo</h1>
            {!loading && <Badge variant="outline">{rules.length} quy tắc</Badge>}
          </div>
          <p className="kds-page-header__subtitle">
            Chỉ gửi cảnh báo trên KidsGuard (chưa khóa máy). Lịch ngủ/học lưu tham chiếu.
          </p>
        </div>
        <div className="kds-page-header__actions">
          <ChildMenu
            childrenList={childrenList}
            value={filterChildId}
            onChange={(val) => {
              if (val) setSearchParams({ childId: val }, { replace: true });
              else setSearchParams({}, { replace: true });
            }}
            allowEmpty
            emptyLabel="Tất cả hồ sơ trẻ"
            ariaLabel="Lọc quy tắc theo trẻ"
            className="kds-rules__filter"
            align="right"
          />

          <span
            className="kds-rules__create-wrap"
            title={noChildren ? 'Thêm ít nhất 1 hồ sơ trẻ trước khi tạo quy tắc' : undefined}
          >
            <Button
              variant="primary"
              disabled={noChildren}
              onClick={() => {
                setEditingRule(null);
                setCreateChildId(filterChildId || childrenList[0]?.id || '');
                setModalOpen(true);
              }}
            >
              <Icon name="plus" size={16} />
              Tạo quy tắc
            </Button>
          </span>
        </div>
      </div>

      <ErrorBanner message={error} onRetry={reload} className="kds-rules__error" />

      {loading ? (
        <div className="kds-banner" role="status">
          Đang tải danh sách quy tắc...
        </div>
      ) : rules.length === 0 ? (
        <div className={`kds-empty ${refreshing ? 'kds-refreshing' : ''}`.trim()}>
          <span className="kds-empty__icon" aria-hidden="true">
            <Icon name="shield-check" size={18} />
          </span>
          <p className="kds-empty__title">Chưa có quy tắc nào</p>
          {noChildren ? (
            <>
              <p className="kds-field__hint">
                Thêm ít nhất 1 hồ sơ trẻ trước khi tạo quy tắc cảnh báo.
              </p>
              <Link to="/children" className="kds-btn kds-btn--secondary kds-btn--compact">
                <Icon name="users" size={14} />
                Đi tới Hồ sơ trẻ
              </Link>
            </>
          ) : (
            <p className="kds-field__hint">Bấm Tạo quy tắc để thiết lập giới hạn hoặc cảnh báo ứng dụng.</p>
          )}
        </div>
      ) : (
        <div className={`kds-rules__workspace ${refreshing ? 'kds-refreshing' : ''}`.trim()}>
          <div className="kds-rules__summary-strip" aria-label="Tóm tắt quy tắc cảnh báo">
            <span className="kds-rules__summary-item">
              <span className="kds-rules__summary-dot kds-rules__summary-dot--accent" aria-hidden="true" />
              Đang bật{' '}
              <strong className="kds-rules__summary-val kds-num">
                {summary.enabled}/{summary.total}
              </strong>
            </span>
            <span className="kds-rules__summary-sep" aria-hidden="true" />
            <span className="kds-rules__summary-item">
              <span className="kds-rules__summary-dot kds-rules__summary-dot--warn" aria-hidden="true" />
              Giới hạn{' '}
              <strong className="kds-rules__summary-val kds-num">{summary.limits}</strong>
            </span>
            <span className="kds-rules__summary-sep" aria-hidden="true" />
            <span className="kds-rules__summary-item">
              <span className="kds-rules__summary-dot kds-rules__summary-dot--danger" aria-hidden="true" />
              Cảnh báo app{' '}
              <strong className="kds-rules__summary-val kds-num">{summary.watched}</strong>
            </span>
            <span className="kds-rules__summary-sep" aria-hidden="true" />
            <span className="kds-rules__summary-item">
              <span className="kds-rules__summary-dot kds-rules__summary-dot--neutral" aria-hidden="true" />
              Lịch <strong className="kds-rules__summary-val kds-num">{summary.schedules}</strong>
            </span>
          </div>

          <div className="kds-rules__groups">
            {groupedRules.map((group) => {
              const showDemoBadge = group.childIsDemo && !hasDemoLabel(group.childName);

              return (
                <section
                  key={group.childId}
                  className="kds-rules__group"
                  aria-label={`Quy tắc của ${group.childName}`}
                >
                  <header className="kds-rules__group-head">
                    <div className="kds-rules__group-child">
                      <Avatar name={group.childName} seed={group.childId} size="sm" />
                      <h2 className="kds-rules__group-name">{group.childName}</h2>
                      {showDemoBadge && (
                        <Badge tone="neutral" variant="outline">
                          Demo
                        </Badge>
                      )}
                    </div>

                    <div className="kds-rules__group-meta">
                      <span className="kds-rules__group-count kds-num">
                        {group.enabledCount}/{group.items.length} đang bật
                      </span>
                      <Button
                        variant="ghost"
                        size="compact"
                        onClick={() => {
                          setEditingRule(null);
                          setCreateChildId(group.childId);
                          setModalOpen(true);
                        }}
                      >
                        <Icon name="plus" size={14} />
                        Thêm
                      </Button>
                    </div>
                  </header>

                  <ul
                    className="kds-rules__list"
                    role="list"
                    aria-label={`Danh sách quy tắc của ${group.childName}`}
                  >
                    {group.items.map((row) => {
                      const tone = RULE_TYPE_TONES[row.type] || 'neutral';
                      const ruleLabel = RULE_TYPE_LABELS[row.type] || row.type;
                      const busy = busyRuleIds.has(row.id);
                      const { target, isMonoTarget, condition } = formatRuleParts(row);
                      const isPackageTarget =
                        isMonoTarget && (row.type === 'app_limit' || row.type === 'app_block');
                      const targetClass = isPackageTarget
                        ? 'kds-mono'
                        : isMonoTarget
                          ? 'kds-num'
                          : '';

                      return (
                        <li
                          key={row.id}
                          role="listitem"
                          data-rule-card={row.target_package || row.type}
                          className={`kds-rules__item kds-rules__item--${tone} ${row.enabled ? '' : 'kds-rules__item--off'}`}
                        >
                          <div className="kds-rules__col-type">
                            <Badge tone={tone}>{ruleLabel}</Badge>
                          </div>

                          <div className="kds-rules__col-target">
                            <span className={`kds-rules__target ${targetClass}`.trim()}>
                              {target}
                            </span>
                          </div>

                          <div className="kds-rules__col-cond">
                            <span className="kds-rules__condition kds-num">{condition}</span>
                          </div>

                          <div className="kds-rules__col-controls">
                            <div className="kds-rules__switch-wrap">
                              <Switch
                                checked={Boolean(row.enabled)}
                                disabled={busy}
                                label={row.enabled ? 'Đang bật' : 'Đang tắt'}
                                ariaLabel={`${row.enabled ? 'Tắt' : 'Bật'} quy tắc ${ruleLabel} của ${group.childName}`}
                                onChange={() => handleToggle(row)}
                              />
                            </div>

                            <span className="kds-rules__divider" aria-hidden="true" />

                            <div className="kds-rules__actions">
                              <Button
                                variant="ghost"
                                size="compact"
                                disabled={busy}
                                onClick={() => {
                                  setEditingRule(row);
                                  setModalOpen(true);
                                }}
                              >
                                <Icon name="pencil" size={15} />
                                Sửa
                              </Button>
                              <Button
                                variant="danger-ghost"
                                size="compact"
                                disabled={busy}
                                onClick={() => {
                                  setDeleteError('');
                                  setDeletingRule(row);
                                  setDeleteConfirmOpen(true);
                                }}
                              >
                                <Icon name="trash" size={15} />
                                Xóa
                              </Button>
                            </div>
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                </section>
              );
            })}
          </div>
        </div>
      )}

      <RuleFormDialog
        open={modalOpen}
        editingRule={editingRule}
        defaultChildId={createChildId || filterChildId || childrenList[0]?.id || ''}
        childrenList={childrenList}
        onClose={() => setModalOpen(false)}
        onSaved={handleRuleSaved}
      />

      <ConfirmDialog
        open={deleteConfirmOpen}
        busy={deleting}
        title="Xác nhận xóa quy tắc"
        confirmLabel="Xóa quy tắc"
        error={deleteError}
        onClose={() => setDeleteConfirmOpen(false)}
        onConfirm={handleConfirmDelete}
      >
        <p className="kds-rules__confirm-text">
          Xóa quy tắc{' '}
          <strong>{RULE_TYPE_LABELS[deletingRule?.type] || deletingRule?.type}</strong> của{' '}
          <strong>{deletingRule?.child_name}</strong>? Cảnh báo đã tạo vẫn được giữ nguyên.
        </p>
      </ConfirmDialog>
    </div>
  );
}
