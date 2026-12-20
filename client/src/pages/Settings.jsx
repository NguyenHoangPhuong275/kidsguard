import { useEffect, useState } from 'react';
import { api, formatApiError } from '../api/client.js';
import { Badge } from '../components/ui/Badge.jsx';
import { Button } from '../components/ui/Button.jsx';
import { ConfirmDialog } from '../components/ui/ConfirmDialog.jsx';
import { ErrorBanner } from '../components/ui/ErrorBanner.jsx';
import { Icon } from '../components/ui/Icon.jsx';
import { TimezoneSelect } from '../components/ui/TimezoneSelect.jsx';
import '../styles/pages/settings.css';
import { DEFAULT_TIMEZONE } from '../utils/format.js';

export function Settings({ parent, onParentUpdated, onDataMutated, onAccountDeleted }) {
  const [name, setName] = useState(parent?.name || '');
  const [timezone, setTimezone] = useState(parent?.timezone || DEFAULT_TIMEZONE);
  const [saving, setSaving] = useState(false);
  const [statusMsg, setStatusMsg] = useState('');
  const [error, setError] = useState('');

  const [confirmDemoOpen, setConfirmDemoOpen] = useState(false);
  const [demoError, setDemoError] = useState('');
  const [deletingDemo, setDeletingDemo] = useState(false);

  const [confirmAccountOpen, setConfirmAccountOpen] = useState(false);
  const [confirmEmailInput, setConfirmEmailInput] = useState('');
  const [accountError, setAccountError] = useState('');
  const [deletingAccount, setDeletingAccount] = useState(false);

  useEffect(() => {
    if (parent) {
      setName(parent.name || '');
      setTimezone(parent.timezone || DEFAULT_TIMEZONE);
    }
  }, [parent]);

  async function handleSaveProfile(e) {
    e.preventDefault();
    const trimmed = name.trim();
    if (!trimmed) {
      setError('Tên hiển thị không được để trống.');
      return;
    }
    setSaving(true);
    setError('');
    setStatusMsg('');
    try {
      const res = await api.updateMe({ name: trimmed, timezone });
      onParentUpdated?.(res.parent);
      setStatusMsg('Đã lưu thông tin tài khoản và múi giờ.');
    } catch (err) {
      setError(formatApiError(err, 'Cập nhật thất bại.'));
    } finally {
      setSaving(false);
    }
  }

  async function handleDeleteDemo() {
    setDeletingDemo(true);
    setDemoError('');
    setStatusMsg('');
    try {
      const res = await api.deleteDemoData();
      setDeletingDemo(false);
      setConfirmDemoOpen(false);
      setStatusMsg(`Đã xóa ${res.deleted_children_count ?? 0} hồ sơ mẫu (Demo).`);
      onDataMutated?.();
    } catch (err) {
      setDemoError(formatApiError(err, 'Xóa dữ liệu mẫu thất bại.'));
    } finally {
      setDeletingDemo(false);
    }
  }

  async function handleDeleteAccount() {
    setDeletingAccount(true);
    setAccountError('');
    try {
      await api.deleteAccount();
      setConfirmAccountOpen(false);
      setConfirmEmailInput('');
      onAccountDeleted?.();
    } catch (err) {
      setAccountError(formatApiError(err, 'Xóa tài khoản thất bại.'));
      setDeletingAccount(false);
    }
  }

  return (
    <div className="kds-settings">
      <div className="kds-page-header kds-settings__header">
        <div>
          <h1 className="kds-page-header__title">Cài đặt</h1>
          <p className="kds-page-header__subtitle">
            Cấu hình múi giờ gia đình, dọn dữ liệu demo và quản lý quyền riêng tư tài khoản.
          </p>
        </div>
      </div>

      {statusMsg && (
        <div className="kds-banner kds-banner--ok" role="status">
          <span className="kds-banner__lead">
            <Icon name="check-circle" size={16} />
            {statusMsg}
          </span>
        </div>
      )}
      <ErrorBanner message={error} />

      <div className="kds-settings__sections">
        {/* 1. Parent Account */}
        <section className="kds-settings__section">
          <div className="kds-settings__aside">
            <h2 className="kds-settings__sec-title">Tài khoản phụ huynh</h2>
            <p className="kds-settings__sec-desc">
              Múi giờ gia đình dùng để xác định ranh giới ngày sử dụng mặc định cho các hồ sơ chưa
              đặt múi giờ riêng.
            </p>
          </div>

          <div className="kds-settings__panel">
            <form onSubmit={handleSaveProfile}>
              <div className="kds-settings__panel-body kds-form-grid">
                <div className="kds-field">
                  <label className="kds-field__label" htmlFor="kds-set-email">
                    Email Google (chỉ đọc)
                  </label>
                  <input
                    id="kds-set-email"
                    className="kds-input kds-mono"
                    value={parent?.email || ''}
                    disabled
                  />
                </div>

                <div className="kds-field">
                  <label className="kds-field__label" htmlFor="kds-set-name">
                    Tên hiển thị *
                  </label>
                  <input
                    id="kds-set-name"
                    className="kds-input"
                    required
                    maxLength={120}
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                  />
                </div>

                <div className="kds-field kds-form-grid__full">
                  <label className="kds-field__label" htmlFor="kds-set-tz">
                    Múi giờ gia đình (IANA)
                  </label>
                  <TimezoneSelect id="kds-set-tz" value={timezone} onChange={setTimezone} />
                </div>
              </div>

              <div className="kds-settings__panel-footer">
                <Button variant="primary" type="submit" disabled={saving}>
                  <Icon name="check" size={15} />
                  {saving ? 'Đang lưu...' : 'Lưu thay đổi'}
                </Button>
              </div>
            </form>
          </div>
        </section>

        {/* 2. Android Agent Pairing (Phase 2) */}
        <section className="kds-settings__section">
          <div className="kds-settings__aside">
            <div className="kds-settings__title-row">
              <h2 className="kds-settings__sec-title">Ghép nối thiết bị Android</h2>
              <Badge tone="accent" variant="outline">
                Phase 2
              </Badge>
            </div>
            <p className="kds-settings__sec-desc">
              Nguồn dữ liệu thời gian thực gửi từ thiết bị của trẻ qua Android agent.
            </p>
          </div>

          <div className="kds-settings__panel">
            <div className="kds-settings__panel-body kds-settings__info-row">
              <span className="kds-settings__icon-box" aria-hidden="true">
                <Icon name="smartphone" size={18} />
              </span>
              <p className="kds-settings__text">
                Tính năng tạo mã ghép nối (QR / base32) và nhận dữ liệu từ Android agent (
                <code>POST /api/usage</code>) chưa bật trong bản MVP Phase 1. Bản hiện tại chỉ vận
                hành với dữ liệu mẫu (mock).
              </p>
            </div>
          </div>
        </section>

        {/* 3. Demo Data Cleanup */}
        <section className="kds-settings__section">
          <div className="kds-settings__aside">
            <h2 className="kds-settings__sec-title">Dữ liệu mẫu (Demo)</h2>
            <p className="kds-settings__sec-desc">
              Xóa riêng toàn bộ hồ sơ trẻ, thiết bị, usage, quy tắc và cảnh báo có nhãn Demo.
            </p>
          </div>

          <div className="kds-settings__panel">
            <div className="kds-settings__panel-body kds-settings__row">
              <p className="kds-settings__text">
                Sau khi xóa, các lần đăng nhập tiếp theo sẽ không tự tạo lại dữ liệu mẫu. Hồ sơ trẻ
                thật không bị ảnh hưởng.
              </p>
              <Button
                variant="danger-subtle"
                onClick={() => {
                  setDemoError('');
                  setConfirmDemoOpen(true);
                }}
              >
                <Icon name="trash" size={15} />
                Xóa dữ liệu demo
              </Button>
            </div>
          </div>
        </section>

        {/* 4. Danger Zone — Account Deletion */}
        <section className="kds-settings__section">
          <div className="kds-settings__aside">
            <h2 className="kds-settings__sec-title kds-settings__sec-title--danger">
              Xóa tài khoản và toàn bộ dữ liệu
            </h2>
            <p className="kds-settings__sec-desc">
              Xóa vĩnh viễn tài khoản phụ huynh, toàn bộ hồ sơ trẻ, thiết bị, lịch sử usage, quy
              tắc, cảnh báo và audit log.
            </p>
          </div>

          <div className="kds-settings__panel kds-settings__panel--danger">
            <div className="kds-settings__panel-body kds-settings__row">
              <div className="kds-settings__danger-lead">
                <span
                  className="kds-settings__icon-box kds-settings__icon-box--danger"
                  aria-hidden="true"
                >
                  <Icon name="alert-triangle" size={18} />
                </span>
                <p className="kds-settings__text">
                  Hành động này không thể khôi phục. Phiên đăng nhập hiện tại sẽ bị thu hồi ngay lập
                  tức.
                </p>
              </div>
              <Button
                variant="danger-subtle"
                onClick={() => {
                  setAccountError('');
                  setConfirmEmailInput('');
                  setConfirmAccountOpen(true);
                }}
              >
                <Icon name="trash" size={15} />
                Xóa tài khoản
              </Button>
            </div>
          </div>
        </section>
      </div>

      <ConfirmDialog
        open={confirmDemoOpen}
        busy={deletingDemo}
        title="Xác nhận xóa dữ liệu demo"
        confirmLabel="Xóa dữ liệu demo"
        error={demoError}
        onClose={() => setConfirmDemoOpen(false)}
        onConfirm={handleDeleteDemo}
      >
        <p className="kds-settings__text">
          Toàn bộ trẻ mẫu (<code>is_demo = true</code>), dữ liệu usage mẫu và cảnh báo đi kèm sẽ bị
          xóa vĩnh viễn. Hồ sơ trẻ thật không bị ảnh hưởng.
        </p>
      </ConfirmDialog>

      <ConfirmDialog
        open={confirmAccountOpen}
        busy={deletingAccount}
        title="Xác nhận xóa tài khoản"
        confirmLabel="Xóa vĩnh viễn tài khoản"
        confirmDisabled={confirmEmailInput.trim() !== (parent?.email || '')}
        error={accountError}
        onClose={() => {
          setConfirmAccountOpen(false);
          setConfirmEmailInput('');
        }}
        onConfirm={handleDeleteAccount}
      >
        <label className="kds-field__label" htmlFor="kds-confirm-delete-email">
          Nhập chính xác email{' '}
          <strong className="kds-settings__confirm-email kds-mono">{parent?.email}</strong> để xác
          nhận xóa toàn bộ dữ liệu gia đình khỏi KidsGuard:
        </label>
        <input
          id="kds-confirm-delete-email"
          className="kds-input kds-mono"
          value={confirmEmailInput}
          onChange={(e) => setConfirmEmailInput(e.target.value)}
          placeholder={parent?.email || ''}
        />
      </ConfirmDialog>
    </div>
  );
}
