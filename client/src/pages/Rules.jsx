import { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api, formatApiError } from '../api/client.js';
import { PageHeader } from '../components/layout/PageHeader.jsx';
import { ChildRulesGroup } from '../components/rules/ChildRulesGroup.jsx';
import { RuleFormDialog } from '../components/rules/RuleFormDialog.jsx';
import { RulesSummaryStrip } from '../components/rules/RulesSummaryStrip.jsx';
import { Badge } from '../components/ui/Badge.jsx';
import { Button } from '../components/ui/Button.jsx';
import { ChildMenu } from '../components/ui/ChildMenu.jsx';
import { ConfirmDialog } from '../components/ui/ConfirmDialog.jsx';
import { ErrorBanner } from '../components/ui/ErrorBanner.jsx';
import { Icon } from '../components/ui/Icon.jsx';
import { PageSkeleton } from '../components/ui/Skeleton.jsx';
import { useToast } from '../components/ui/Toast.jsx';
import { useAsyncData } from '../hooks/useAsyncData.js';
import '../styles/pages/rules.css';
import { RULE_TYPE_LABELS } from '../utils/format.js';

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

  const filterChildIdRef = useRef(filterChildId);
  const inFlightByFilterRef = useRef(new Map());
  const pendingSilentReloadFilterRef = useRef(null);

  useLayoutEffect(() => {
    filterChildIdRef.current = filterChildId;
    if (pendingSilentReloadFilterRef.current !== filterChildId) {
      pendingSilentReloadFilterRef.current = null;
    }
  }, [filterChildId]);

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

  const handleAddForChild = useCallback((childId) => {
    setEditingRule(null);
    setCreateChildId(childId);
    setModalOpen(true);
  }, []);

  const handleEditRule = useCallback((row) => {
    setEditingRule(row);
    setModalOpen(true);
  }, []);

  const handleRequestDelete = useCallback((row) => {
    setDeleteError('');
    setDeletingRule(row);
    setDeleteConfirmOpen(true);
  }, []);

  const handleToggle = useCallback(
    async (rule) => {
      const activeFilterChildId = filterChildIdRef.current;
      const prevEnabled = Boolean(rule.enabled);
      const nextEnabled = !prevEnabled;
      const ruleLabel = RULE_TYPE_LABELS[rule.type] || rule.type;

      inFlightByFilterRef.current.set(
        activeFilterChildId,
        (inFlightByFilterRef.current.get(activeFilterChildId) || 0) + 1
      );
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
        if (filterChildIdRef.current === activeFilterChildId) {
          const serverRule = res?.data;
          if (serverRule && typeof serverRule === 'object') {
            setRules((prev) =>
              prev.map((r) => (r.id === rule.id ? { ...r, ...serverRule } : r))
            );
          }
          pendingSilentReloadFilterRef.current = activeFilterChildId;
        }
        onDataMutated?.();
        showToast(
          nextEnabled ? `Đã bật quy tắc ${ruleLabel}.` : `Đã tắt quy tắc ${ruleLabel}.`,
          'success'
        );
      } catch (err) {
        const msg = formatApiError(err, 'Cập nhật trạng thái quy tắc thất bại.');
        if (filterChildIdRef.current === activeFilterChildId) {
          setRules((prev) =>
            prev.map((r) => (r.id === rule.id ? { ...r, enabled: prevEnabled } : r))
          );
          setError(msg);
        }
        showToast(msg, 'danger');
      } finally {
        setBusyRuleIds((prev) => {
          if (!prev.has(rule.id)) return prev;
          const next = new Set(prev);
          next.delete(rule.id);
          return next;
        });
        const remaining = Math.max(
          0,
          (inFlightByFilterRef.current.get(activeFilterChildId) || 1) - 1
        );
        if (remaining === 0) {
          inFlightByFilterRef.current.delete(activeFilterChildId);
        } else {
          inFlightByFilterRef.current.set(activeFilterChildId, remaining);
        }
        if (
          remaining === 0 &&
          filterChildIdRef.current === activeFilterChildId &&
          pendingSilentReloadFilterRef.current === activeFilterChildId
        ) {
          pendingSilentReloadFilterRef.current = null;
          reload({ silent: true });
        }
      }
    },
    [onDataMutated, reload, setError, setRules, showToast]
  );

  async function handleConfirmDelete() {
    if (!deletingRule) return;
    const ruleLabel = RULE_TYPE_LABELS[deletingRule.type] || deletingRule.type;
    setDeleting(true);
    setDeleteError('');
    try {
      await api.deleteRule(deletingRule.id);
      await reload();
      onDataMutated?.();
      setDeleteConfirmOpen(false);
      showToast(`Đã xóa quy tắc ${ruleLabel}.`, 'success');
    } catch (err) {
      const msg = formatApiError(err, 'Xóa quy tắc thất bại.');
      setDeleteError(msg);
      showToast(msg, 'danger');
    } finally {
      setDeleting(false);
    }
  }

  const noChildren = childrenList.length === 0;

  return (
    <div className="kds-rules">
      <PageHeader
        title="Quy tắc cảnh báo"
        badge={!loading ? <Badge variant="outline">{rules.length} quy tắc</Badge> : null}
        subtitle="Chỉ gửi cảnh báo trên KidsGuard (chưa khóa máy). Lịch ngủ/học lưu tham chiếu."
        actions={
          <>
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

            <span className="kds-rules__create-wrap">
              <Button
                variant="primary"
                disabled={noChildren}
                aria-describedby={noChildren ? 'kds-rules-no-children-hint' : undefined}
                onClick={() => {
                  setEditingRule(null);
                  setCreateChildId(filterChildId || childrenList[0]?.id || '');
                  setModalOpen(true);
                }}
              >
                <Icon name="plus" size={16} />
                Tạo quy tắc
              </Button>
              {noChildren && (
                <span id="kds-rules-no-children-hint" className="kds-sr-only">
                  Thêm ít nhất 1 hồ sơ trẻ trước khi tạo quy tắc cảnh báo.
                </span>
              )}
            </span>
          </>
        }
      />

      <ErrorBanner message={error} onRetry={reload} className="kds-rules__error" />

      {loading ? (
        <PageSkeleton label="Đang tải danh sách quy tắc..." variant="list" />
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
              <Link to="/children" className="kds-btn kds-btn--compact">
                <Icon name="users" size={14} />
                Đi tới Hồ sơ trẻ
              </Link>
            </>
          ) : (
            <p className="kds-field__hint">
              Bấm Tạo quy tắc để thiết lập giới hạn hoặc cảnh báo ứng dụng.
            </p>
          )}
        </div>
      ) : (
        <div className={`kds-rules__workspace ${refreshing ? 'kds-refreshing' : ''}`.trim()}>
          <RulesSummaryStrip summary={summary} />

          <div className="kds-rules__groups">
            {groupedRules.map((group) => (
              <ChildRulesGroup
                key={group.childId}
                group={group}
                busyRuleIds={busyRuleIds}
                onAddForChild={handleAddForChild}
                onToggle={handleToggle}
                onEdit={handleEditRule}
                onDelete={handleRequestDelete}
              />
            ))}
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
