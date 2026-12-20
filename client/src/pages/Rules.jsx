import { useCallback, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { api, formatApiError } from '../api/client.js';
import { RuleFormDialog } from '../components/rules/RuleFormDialog.jsx';
import { Avatar } from '../components/ui/Avatar.jsx';
import { Badge } from '../components/ui/Badge.jsx';
import { Button } from '../components/ui/Button.jsx';
import { ChildSelect } from '../components/ui/ChildSelect.jsx';
import { ConfirmDialog } from '../components/ui/ConfirmDialog.jsx';
import { ErrorBanner } from '../components/ui/ErrorBanner.jsx';
import { Icon } from '../components/ui/Icon.jsx';
import { Switch } from '../components/ui/Switch.jsx';
import { useAsyncData } from '../hooks/useAsyncData.js';
import '../styles/pages/rules.css';
import {
  formatRuleParts,
  hasDemoLabel,
  RULE_TYPE_LABELS,
  RULE_TYPE_TONES,
} from '../utils/format.js';

export function Rules({ childrenList = [], onDataMutated }) {
  const [searchParams, setSearchParams] = useSearchParams();
  const filterChildId = searchParams.get('childId') || '';

  const {
    data: rules,
    loading,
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

  const [deletingRule, setDeletingRule] = useState(null);
  const [deleteError, setDeleteError] = useState('');
  const [deleting, setDeleting] = useState(false);

  const handleRuleSaved = useCallback(async () => {
    await reload();
    onDataMutated?.();
  }, [reload, onDataMutated]);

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
    setError('');
    setBusyRuleIds((prev) => {
      const next = new Set(prev);
      next.add(rule.id);
      return next;
    });
    try {
      await api.updateRule(rule.id, { enabled: !rule.enabled });
      await reload();
      onDataMutated?.();
    } catch (err) {
      setError(formatApiError(err, 'Cập nhật trạng thái quy tắc thất bại.'));
    } finally {
      setBusyRuleIds((prev) => {
        if (!prev.has(rule.id)) return prev;
        const next = new Set(prev);
        next.delete(rule.id);
        return next;
      });
    }
  }

  async function handleConfirmDelete() {
    if (!deletingRule) return;
    setDeleting(true);
    setDeleteError('');
    try {
      await api.deleteRule(deletingRule.id);
      await reload();
      onDataMutated?.();
      setDeleting(false);
      setDeletingRule(null);
    } catch (err) {
      setDeleteError(formatApiError(err, 'Xóa quy tắc thất bại.'));
    } finally {
      setDeleting(false);
    }
  }

  return (
    <div className="kds-rules">
      <div className="kds-page-header">
        <div>
          <div className="kds-rules__title-row">
            <h1 className="kds-page-header__title">Quy tắc cảnh báo</h1>
            {!loading && <Badge variant="outline">{rules.length} quy tắc</Badge>}
          </div>
          <p className="kds-page-header__subtitle">
            Bản MVP tạo cảnh báo trong dashboard (không chặn ứng dụng/khóa thiết bị). Lịch giờ ngủ
            và giờ học chỉ lưu tham chiếu, chưa sinh cảnh báo ở MVP.
          </p>
        </div>
        <div className="kds-page-header__actions">
          <ChildSelect
            ariaLabel="Lọc quy tắc theo trẻ"
            className="kds-rules__filter"
            childrenList={childrenList}
            value={filterChildId}
            onChange={(val) => {
              if (val) setSearchParams({ childId: val });
              else setSearchParams({});
            }}
          />

          <Button
            variant="primary"
            disabled={childrenList.length === 0}
            onClick={() => {
              setEditingRule(null);
              setCreateChildId(filterChildId || childrenList[0]?.id || '');
              setModalOpen(true);
            }}
          >
            <Icon name="plus" size={16} />
            Tạo quy tắc
          </Button>
        </div>
      </div>

      <ErrorBanner message={error} onRetry={reload} className="kds-rules__error" />

      {loading ? (
        <div className="kds-banner" role="status">
          Đang tải danh sách quy tắc...
        </div>
      ) : rules.length === 0 ? (
        <div className="kds-empty">
          <span className="kds-empty__icon" aria-hidden="true">
            <Icon name="shield-check" size={18} />
          </span>
          <p className="kds-empty__title">Chưa có quy tắc nào</p>
        </div>
      ) : (
        <>
          <div className="kds-rules__summary-strip" aria-label="Tóm tắt quy tắc cảnh báo">
            <span className="kds-rules__summary-item">
              Đang bật:{' '}
              <strong className="kds-rules__summary-val kds-num">
                {summary.enabled}/{summary.total}
              </strong>
            </span>
            <span className="kds-rules__summary-sep" aria-hidden="true">
              ·
            </span>
            <span className="kds-rules__summary-item">
              Giới hạn thời lượng:{' '}
              <strong className="kds-rules__summary-val kds-num">{summary.limits}</strong>
            </span>
            <span className="kds-rules__summary-sep" aria-hidden="true">
              ·
            </span>
            <span className="kds-rules__summary-item">
              App cần cảnh báo:{' '}
              <strong className="kds-rules__summary-val kds-num">{summary.watched}</strong>
            </span>
            <span className="kds-rules__summary-sep" aria-hidden="true">
              ·
            </span>
            <span className="kds-rules__summary-item">
              Lịch tham chiếu:{' '}
              <strong className="kds-rules__summary-val kds-num">{summary.schedules}</strong>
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
                      const busy = busyRuleIds.has(row.id);
                      const { target, isMonoTarget, condition } = formatRuleParts(row);

                      return (
                        <li
                          key={row.id}
                          role="listitem"
                          data-rule-card={row.target_package || row.type}
                          className={`kds-rules__item kds-rules__item--${tone} ${row.enabled ? '' : 'kds-rules__item--off'}`}
                        >
                          <div className="kds-rules__col-type">
                            <Badge tone={tone}>{RULE_TYPE_LABELS[row.type] || row.type}</Badge>
                          </div>

                          <div className="kds-rules__col-target">
                            <span
                              className={`kds-rules__target ${isMonoTarget ? 'kds-mono' : ''}`}
                            >
                              {target}
                            </span>
                          </div>

                          <div className="kds-rules__col-cond">
                            <span className="kds-rules__condition">{condition}</span>
                          </div>

                          <div className="kds-rules__col-controls">
                            <div className="kds-rules__switch-wrap">
                              <Switch
                                checked={Boolean(row.enabled)}
                                disabled={busy}
                                label={row.enabled ? 'Đang bật' : 'Đang tắt'}
                                ariaLabel={row.enabled ? 'Tắt quy tắc' : 'Bật quy tắc'}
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
        </>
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
        open={Boolean(deletingRule)}
        busy={deleting}
        title="Xác nhận xóa quy tắc"
        confirmLabel="Xóa quy tắc"
        error={deleteError}
        onClose={() => setDeletingRule(null)}
        onConfirm={handleConfirmDelete}
      >
        <p className="kds-rules__confirm-text">
          Xóa quy tắc{' '}
          <strong>{RULE_TYPE_LABELS[deletingRule?.type] || deletingRule?.type}</strong> của{' '}
          <strong>{deletingRule?.child_name}</strong>? Các cảnh báo đã sinh trước đó vẫn được giữ
          nguyên.
        </p>
      </ConfirmDialog>
    </div>
  );
}
