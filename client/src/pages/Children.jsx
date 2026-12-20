import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, formatApiError } from '../api/client.js';
import { ChildFormDialog } from '../components/children/ChildFormDialog.jsx';
import { Avatar } from '../components/ui/Avatar.jsx';
import { Badge } from '../components/ui/Badge.jsx';
import { Button } from '../components/ui/Button.jsx';
import { ConfirmDialog } from '../components/ui/ConfirmDialog.jsx';
import { ErrorBanner } from '../components/ui/ErrorBanner.jsx';
import { Icon } from '../components/ui/Icon.jsx';
import { useAsyncData } from '../hooks/useAsyncData.js';
import '../styles/pages/children.css';
import { formatDuration } from '../utils/format.js';

export function Children({ onChildrenChanged, onDataMutated }) {
  const {
    data: children,
    loading,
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
    const real = [];
    const demo = [];
    let realSec = 0;
    let demoSec = 0;
    let rRules = 0;
    let dRules = 0;
    let devices = 0;

    for (const row of children) {
      const sec = Number(row.today_foreground_seconds) || 0;
      const rulesCount = Number(row.active_rules_count) || 0;
      devices += Number(row.devices_count) || 0;

      if (row.is_demo) {
        demo.push(row);
        demoSec += sec;
        dRules += rulesCount;
      } else {
        real.push(row);
        realSec += sec;
        rRules += rulesCount;
      }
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

  async function handleDelete() {
    if (!deletingChild) return;
    setDeleting(true);
    setDeleteError('');
    try {
      await api.deleteChild(deletingChild.id);
      await reload();
      onDataMutated?.();
      setDeleting(false);
      setDeletingChild(null);
    } catch (err) {
      setDeleteError(formatApiError(err, 'Xóa hồ sơ trẻ thất bại.'));
    } finally {
      setDeleting(false);
    }
  }

  function renderGroupSection({ headingId, title, rows, todaySec, listLabel }) {
    return (
      <section className="kds-children__group" aria-labelledby={headingId}>
        <div className="kds-section-head kds-children__group-head">
          <div className="kds-section-head__left">
            <h2 id={headingId} className="kds-section-head__title">
              {title}
            </h2>
            <Badge variant="outline">{rows.length} hồ sơ</Badge>
          </div>
          <span className="kds-section-head__sub kds-num">
            {formatDuration(todaySec)} hôm nay
          </span>
        </div>

        <div className="kds-children__sheet">
          <div className="kds-children__col-head" aria-hidden="true">
            <span>HỒ SƠ</span>
            <span>PHÂN LOẠI &amp; NGUỒN</span>
            <span>MÚI GIỜ &amp; THIẾT BỊ</span>
            <span>HÔM NAY</span>
            <span>QUY TẮC</span>
            <span className="kds-children__col-head-actions">THAO TÁC</span>
          </div>

          <div className="kds-children__list" role="list" aria-label={listLabel}>
            {rows.map((row) => (
              <article
                key={row.id}
                role="listitem"
                data-child-card={row.display_name}
                className="kds-children__row"
              >
                <div className="kds-children__col-id">
                  <Avatar name={row.display_name} seed={row.id} size="md" />
                  <div className="kds-children__name-cell">
                    <Link
                      to={`/children/${row.id}`}
                      className="kds-inline-link kds-children__name-link"
                    >
                      {row.display_name}
                    </Link>
                    <div className="kds-children__sub">
                      {row.google_email || 'Chưa gắn email nhận diện'}
                      {row.birth_year ? ` · Sinh năm ${row.birth_year}` : ''}
                    </div>
                  </div>
                </div>

                <div className="kds-children__col-badges">
                  {row.is_demo ? (
                    <Badge tone="neutral" variant="outline">
                      Demo
                    </Badge>
                  ) : (
                    <Badge tone="ok">Hồ sơ thật</Badge>
                  )}
                  {row.status !== 'active' && <Badge tone="warn">{row.status}</Badge>}
                  <Badge variant="outline" mono>
                    {row.primary_source}
                  </Badge>
                  {row.primary_source_locked && <Badge tone="warn">Đã khóa thủ công</Badge>}
                </div>

                <div className="kds-children__col-tz">
                  <span className="kds-children__mobile-label">Thiết bị</span>
                  <span className="kds-children__tz kds-mono" title={row.effective_timezone}>
                    {row.effective_timezone || '—'}
                  </span>
                  <span className="kds-children__devices kds-num">
                    {row.devices_count ?? 0} thiết bị
                  </span>
                </div>

                <div className="kds-children__col-today">
                  <span className="kds-children__mobile-label">Hôm nay</span>
                  <strong className="kds-children__metric-val kds-num">
                    {formatDuration(row.today_foreground_seconds)}
                  </strong>
                  <span className="kds-children__metric-sub kds-num">
                    {row.today_launches ?? 0} lượt mở
                  </span>
                </div>

                <div className="kds-children__col-rules">
                  <span className="kds-children__mobile-label">Quy tắc</span>
                  <strong className="kds-children__metric-val kds-num">
                    {row.active_rules_count ?? 0}
                  </strong>
                  <span className="kds-children__metric-sub">Đang bật</span>
                </div>

                <div className="kds-children__col-actions">
                  <Link
                    to={`/children/${row.id}`}
                    className="kds-btn kds-btn--ghost kds-btn--compact kds-children__action-btn"
                  >
                    <Icon name="eye" size={15} />
                    Xem
                  </Link>
                  <Button
                    variant="ghost"
                    size="compact"
                    className="kds-children__action-btn"
                    onClick={() => {
                      setEditingChild(row);
                      setModalOpen(true);
                    }}
                  >
                    <Icon name="pencil" size={15} />
                    Sửa
                  </Button>
                  <Button
                    variant="danger-ghost"
                    size="compact"
                    className="kds-children__action-btn"
                    onClick={() => {
                      setDeleteError('');
                      setDeletingChild(row);
                    }}
                  >
                    <Icon name="trash" size={15} />
                    Xóa
                  </Button>
                </div>
              </article>
            ))}
          </div>
        </div>
      </section>
    );
  }

  return (
    <div className="kds-children">
      <div className="kds-page-header">
        <div>
          <div className="kds-children__title-row">
            <h1 className="kds-page-header__title">Hồ sơ trẻ</h1>
            {!loading && <Badge variant="outline">{children.length} hồ sơ</Badge>}
          </div>
          <p className="kds-page-header__subtitle">
            Quản lý danh sách trẻ, múi giờ và nguồn dữ liệu mặc định (<code>mock</code> hoặc{' '}
            <code>agent</code>).
          </p>
        </div>
        <div className="kds-page-header__actions">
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
        </div>
      </div>

      <ErrorBanner message={error} onRetry={reload} className="kds-children__error" />

      {loading ? (
        <div className="kds-banner" role="status">
          Đang tải danh sách hồ sơ...
        </div>
      ) : children.length === 0 ? (
        <div className="kds-empty">
          <span className="kds-empty__icon" aria-hidden="true">
            <Icon name="users" size={18} />
          </span>
          <p className="kds-empty__title">Chưa có hồ sơ trẻ nào</p>
          <p className="kds-field__hint">Bấm Thêm hồ sơ trẻ để bắt đầu theo dõi.</p>
        </div>
      ) : (
        <>
          <section className="kds-children__strip" aria-label="Tổng quan hồ sơ gia đình">
            <div className="kds-children__strip-cell">
              <span className="kds-children__strip-label">Hồ sơ thật</span>
              <strong className="kds-children__strip-val kds-num">{realChildren.length}</strong>
              <span className="kds-children__strip-sub kds-num">
                {formatDuration(realTodaySec)} hôm nay
              </span>
            </div>

            <div className="kds-children__strip-cell">
              <span className="kds-children__strip-label">Hồ sơ mẫu (Demo)</span>
              <strong className="kds-children__strip-val kds-num">{demoChildren.length}</strong>
              <span className="kds-children__strip-sub kds-num">
                {formatDuration(demoTodaySec)} hôm nay
              </span>
            </div>

            <div className="kds-children__strip-cell">
              <span className="kds-children__strip-label">Quy tắc đang bật</span>
              <strong className="kds-children__strip-val kds-num">{totalActiveRules}</strong>
              <span className="kds-children__strip-sub kds-num">
                {realRules} thật · {demoRules} mẫu
              </span>
            </div>

            <div className="kds-children__strip-cell">
              <span className="kds-children__strip-label">Thiết bị hoạt động</span>
              <strong className="kds-children__strip-val kds-num">{totalDevices}</strong>
              <span className="kds-children__strip-sub">Nguồn mock · Phase 2 agent</span>
            </div>
          </section>

          <div className="kds-children__groups">
            {realChildren.length > 0 &&
              renderGroupSection({
                headingId: 'kds-children-real-heading',
                title: 'Hồ sơ trẻ thật',
                rows: realChildren,
                todaySec: realTodaySec,
                listLabel: 'Danh sách hồ sơ trẻ thật',
              })}

            {demoChildren.length > 0 &&
              renderGroupSection({
                headingId: 'kds-children-demo-heading',
                title: 'Dữ liệu mẫu (Demo)',
                rows: demoChildren,
                todaySec: demoTodaySec,
                listLabel: 'Danh sách dữ liệu mẫu (Demo)',
              })}
          </div>
        </>
      )}

      <ChildFormDialog
        open={modalOpen}
        editingChild={editingChild}
        onClose={() => setModalOpen(false)}
        onSaved={reload}
      />

      <ConfirmDialog
        open={Boolean(deletingChild)}
        busy={deleting}
        title="Xác nhận xóa hồ sơ trẻ"
        confirmLabel="Xóa vĩnh viễn"
        error={deleteError}
        onClose={() => setDeletingChild(null)}
        onConfirm={handleDelete}
      >
        <p className="kds-children__confirm-text">
          Xóa hồ sơ <strong>{deletingChild?.display_name}</strong> sẽ xóa toàn bộ thiết bị, lịch sử
          sử dụng, quy tắc, cảnh báo của trẻ và ẩn dữ liệu cá nhân (redact) trong audit log. Hành
          động này không thể hoàn tác.
        </p>
      </ConfirmDialog>
    </div>
  );
}
