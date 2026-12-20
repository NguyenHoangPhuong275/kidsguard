import { useCallback, useMemo, useState } from 'react';
import { api, formatApiError } from '../api/client.js';
import { ChildFormDialog } from '../components/children/ChildFormDialog.jsx';
import { ChildrenGroupSheet } from '../components/children/ChildrenGroupSheet.jsx';
import { ChildrenKpiStrip } from '../components/children/ChildrenKpiStrip.jsx';
import { PageHeader } from '../components/layout/PageHeader.jsx';
import { Badge } from '../components/ui/Badge.jsx';
import { Button } from '../components/ui/Button.jsx';
import { ConfirmDialog } from '../components/ui/ConfirmDialog.jsx';
import { ErrorBanner } from '../components/ui/ErrorBanner.jsx';
import { Icon } from '../components/ui/Icon.jsx';
import { PageSkeleton } from '../components/ui/Skeleton.jsx';
import { useToast } from '../components/ui/Toast.jsx';
import { useAsyncData } from '../hooks/useAsyncData.js';
import '../styles/pages/children.css';
import { partitionChildrenByDemo } from '../utils/format.js';

export function Children({ onChildrenChanged, onDataMutated }) {
  const { showToast } = useToast();
  const {
    data: children,
    loading,
    refreshing,
    error,
    reload,
  } = useAsyncData(
    async (signal) => {
      const res = await api.getChildren({ signal });
      const rows = res.data || [];
      if (!signal.aborted) {
        onChildrenChanged?.(rows);
      }
      return rows;
    },
    [onChildrenChanged],
    { initialData: [], fallbackError: 'Không tải được danh sách hồ sơ trẻ.' }
  );

  const [modalOpen, setModalOpen] = useState(false);
  const [editingChild, setEditingChild] = useState(null);

  const [deleteConfirmOpen, setDeleteConfirmOpen] = useState(false);
  const [deletingChild, setDeletingChild] = useState(null);
  const [deleteError, setDeleteError] = useState('');
  const [deleting, setDeleting] = useState(false);

  const {
    realChildren,
    demoChildren,
    realTodaySec,
    demoTodaySec,
    realRules,
    demoRules,
    totalActiveRules,
    totalDevices,
  } = useMemo(() => {
    const { realChildren: real, demoChildren: demo } = partitionChildrenByDemo(children);
    let realSec = 0;
    let demoSec = 0;
    let rRules = 0;
    let dRules = 0;
    let devices = 0;

    for (const row of real) {
      realSec += Number(row.today_foreground_seconds) || 0;
      rRules += Number(row.active_rules_count) || 0;
      devices += Number(row.devices_count) || 0;
    }

    for (const row of demo) {
      demoSec += Number(row.today_foreground_seconds) || 0;
      dRules += Number(row.active_rules_count) || 0;
      devices += Number(row.devices_count) || 0;
    }

    return {
      realChildren: real,
      demoChildren: demo,
      realTodaySec: realSec,
      demoTodaySec: demoSec,
      realRules: rRules,
      demoRules: dRules,
      totalActiveRules: rRules + dRules,
      totalDevices: devices,
    };
  }, [children]);

  const handleChildSaved = useCallback(
    async (info) => {
      await reload();
      if (info?.isEdit) {
        showToast(`Đã cập nhật hồ sơ "${info.name}".`, 'success');
      } else if (info?.name) {
        showToast(`Đã thêm hồ sơ "${info.name}".`, 'success');
      }
    },
    [reload, showToast]
  );

  const handleEditChild = useCallback((row) => {
    setEditingChild(row);
    setModalOpen(true);
  }, []);

  const handleRequestDelete = useCallback((row) => {
    setDeleteError('');
    setDeletingChild(row);
    setDeleteConfirmOpen(true);
  }, []);

  async function handleDelete() {
    if (!deletingChild) return;
    const deletedName = deletingChild.display_name;
    setDeleting(true);
    setDeleteError('');
    try {
      await api.deleteChild(deletingChild.id);
      await reload();
      onDataMutated?.();
      setDeleteConfirmOpen(false);
      showToast(`Đã xóa hồ sơ "${deletedName}".`, 'success');
    } catch (err) {
      setDeleteError(formatApiError(err, 'Xóa hồ sơ trẻ thất bại.'));
    } finally {
      setDeleting(false);
    }
  }

  return (
    <div className="kds-children">
      <PageHeader
        title="Hồ sơ trẻ"
        badge={!loading ? <Badge variant="outline">{children.length} hồ sơ</Badge> : null}
        subtitle="Quản lý hồ sơ, múi giờ và nguồn theo dõi."
        actions={
          <Button
            variant="primary"
            onClick={() => {
              setEditingChild(null);
              setModalOpen(true);
            }}
          >
            <Icon name="plus" size={16} />
            Thêm hồ sơ trẻ
          </Button>
        }
      />

      <ErrorBanner message={error} onRetry={reload} className="kds-children__error" />

      {loading ? (
        <PageSkeleton label="Đang tải danh sách hồ sơ..." variant="list" />
      ) : children.length === 0 ? (
        <div className={`kds-empty ${refreshing ? 'kds-refreshing' : ''}`.trim()}>
          <span className="kds-empty__icon" aria-hidden="true">
            <Icon name="users" size={18} />
          </span>
          <p className="kds-empty__title">Chưa có hồ sơ trẻ nào</p>
          <p className="kds-field__hint">Bấm Thêm hồ sơ trẻ để bắt đầu.</p>
        </div>
      ) : (
        <>
          <ChildrenKpiStrip
            realCount={realChildren.length}
            demoCount={demoChildren.length}
            realTodaySec={realTodaySec}
            demoTodaySec={demoTodaySec}
            realRules={realRules}
            demoRules={demoRules}
            totalActiveRules={totalActiveRules}
            totalDevices={totalDevices}
            refreshing={refreshing}
          />

          <div className={`kds-children__groups ${refreshing ? 'kds-refreshing' : ''}`.trim()}>
            {realChildren.length > 0 && (
              <ChildrenGroupSheet
                headingId="kds-children-real-heading"
                title="Hồ sơ trẻ thật"
                rows={realChildren}
                todaySec={realTodaySec}
                listLabel="Danh sách hồ sơ trẻ thật"
                onEdit={handleEditChild}
                onDelete={handleRequestDelete}
              />
            )}

            {demoChildren.length > 0 && (
              <ChildrenGroupSheet
                headingId="kds-children-demo-heading"
                title="Dữ liệu mẫu (Demo)"
                rows={demoChildren}
                todaySec={demoTodaySec}
                listLabel="Danh sách dữ liệu mẫu (Demo)"
                onEdit={handleEditChild}
                onDelete={handleRequestDelete}
              />
            )}
          </div>
        </>
      )}

      <ChildFormDialog
        open={modalOpen}
        editingChild={editingChild}
        onClose={() => setModalOpen(false)}
        onSaved={handleChildSaved}
      />

      <ConfirmDialog
        open={deleteConfirmOpen}
        busy={deleting}
        title="Xác nhận xóa hồ sơ trẻ"
        confirmLabel="Xóa vĩnh viễn"
        error={deleteError}
        onClose={() => setDeleteConfirmOpen(false)}
        onConfirm={handleDelete}
      >
        <p className="kds-children__confirm-text">
          Xóa hồ sơ <strong>{deletingChild?.display_name}</strong> cùng toàn bộ lịch sử sử dụng, quy
          tắc và cảnh báo liên quan? Hành động này không thể hoàn tác.
        </p>
      </ConfirmDialog>
    </div>
  );
}
