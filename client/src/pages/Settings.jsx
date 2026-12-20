import { useEffect, useState } from 'react';
import { api, formatApiError } from '../api/client.js';
import { PageHeader } from '../components/layout/PageHeader.jsx';
import { Badge } from '../components/ui/Badge.jsx';
import { Button } from '../components/ui/Button.jsx';
import { ConfirmDialog } from '../components/ui/ConfirmDialog.jsx';
import { ErrorBanner } from '../components/ui/ErrorBanner.jsx';
import { Icon } from '../components/ui/Icon.jsx';
import { TimezoneSelect } from '../components/ui/TimezoneSelect.jsx';
import { useToast } from '../components/ui/Toast.jsx';
import '../styles/pages/settings.css';
import { DEFAULT_TIMEZONE } from '../utils/format.js';

export function Settings({
  parent,
  childrenList,
  onParentUpdated,
  onDataMutated,
  onAccountDeleted,
}) {
  const { showToast } = useToast();
  const [name, setName] = useState(parent?.name || '');
  const [timezone, setTimezone] = useState(parent?.timezone || DEFAULT_TIMEZONE);
  const [saving, setSaving] = useState(false);
  const [statusMsg, setStatusMsg] = useState('');
  const [error, setError] = useState('');

  const [demoCleared, setDemoCleared] = useState(false);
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

  const initialName = parent?.name || '';
  const initialTz = parent?.timezone || DEFAULT_TIMEZONE;
  const isDirty = name.trim() !== initialName.trim() || timezone !== initialTz;

  const derivedDemoCount = Array.isArray(childrenList)
    ? childrenList.filter((c) => c.is_demo).length
    : null;

  useEffect(() => {
    if (derivedDemoCount === 0 && demoCleared) {
      setDemoCleared(false);
    }
  }, [derivedDemoCount, demoCleared]);

  const noDemoData = demoCleared || derivedDemoCount === 0;

  function handleNameChange(nextVal) {
    setName(nextVal);
    if (statusMsg) setStatusMsg('');
    if (error) setError('');
  }

  function handleTimezoneChange(nextTz) {
    setTimezone(nextTz);
    if (statusMsg) setStatusMsg('');
    if (error) setError('');
  }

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
      const savedText = 'Đã lưu thông tin tài khoản và múi giờ.';
      setStatusMsg(savedText);
      showToast(savedText, 'success');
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
      const deletedCount = res.deleted_children_count ?? 0;
      const doneText = `Đã xóa ${deletedCount} hồ sơ mẫu (Demo).`;
      setConfirmDemoOpen(false);
      setDemoCleared(true);
      setStatusMsg(doneText);
      showToast(doneText, 'success');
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

  const parentEmail = parent?.email || '';

  return (
    <div className="kds-settings">
      <PageHeader
        title="Cài đặt"
        subtitle="Múi giờ gia đình, dữ liệu mẫu và quyền riêng tư."
        className="kds-settings__header"
      />

      {statusMsg && (
        <div className="kds-banner kds-banner--ok" role="status">
          <span className="kds-banner__lead">
            <Icon name="check-circle" size={16} />
            {statusMsg}
          </span>
        </div>
      )}
      <ErrorBanner message={error} />

      <div className="kds-settings__grid">
        {/* 1. Parent Account Bento Card */}
        <section
          className="kds-settings__card kds-settings__card--wide"
          aria-labelledby="kds-set-acc-title"
        >
          <header className="kds-settings__card-head">
            <span
              className="kds-settings__icon-box kds-settings__icon-box--accent"
              aria-hidden="true"
            >
              <Icon name="settings" size={17} />
            </span>
            <div className="kds-settings__card-heading">
              <h2 id="kds-set-acc-title" className="kds-settings__sec-title">
                Tài khoản phụ huynh
              </h2>
              <p className="kds-settings__sec-desc">
                Múi giờ mặc định để tính ngày sử dụng cho các hồ sơ chưa đặt riêng.
              </p>
            </div>
          </header>

          <form onSubmit={handleSaveProfile} noValidate>
            <div className="kds-settings__card-body kds-form-grid">
              <div className="kds-field">
                <label className="kds-field__label" htmlFor="kds-set-email">
                  Email tài khoản Google
                </label>
                <input
                  id="kds-set-email"
                  className="kds-input kds-mono"
                  value={parentEmail}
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
                  onChange={(e) => handleNameChange(e.target.value)}
                />
              </div>

              <div className="kds-field kds-form-grid__full">
                <label className="kds-field__label" htmlFor="kds-set-tz">
                  Múi giờ gia đình
                </label>
                <TimezoneSelect
                  id="kds-set-tz"
                  value={timezone}
                  onChange={handleTimezoneChange}
                />
              </div>
            </div>

            <div className="kds-settings__card-footer">
              <Button variant="primary" type="submit" disabled={saving || !isDirty}>
                <Icon name="check" size={15} />
                {saving ? 'Đang lưu...' : 'Lưu thay đổi'}
              </Button>
            </div>
          </form>
        </section>

        {/* 2. Android Device Pairing Bento Card */}
        <section className="kds-settings__card" aria-labelledby="kds-set-pair-title">
          <header className="kds-settings__card-head">
            <span
              className="kds-settings__icon-box kds-settings__icon-box--accent"
              aria-hidden="true"
            >
              <Icon name="smartphone" size={17} />
            </span>
            <div className="kds-settings__card-heading">
              <div className="kds-settings__title-row">
                <h2 id="kds-set-pair-title" className="kds-settings__sec-title">
                  Ghép nối thiết bị Android
                </h2>
                <Badge tone="accent" variant="outline">
                  Sắp ra mắt
                </Badge>
              </div>
              <p className="kds-settings__sec-desc">
                Đồng bộ trực tiếp từ thiết bị Android của trẻ.
              </p>
            </div>
          </header>

          <div className="kds-settings__card-body">
            <p className="kds-settings__text">
              Tính năng tạo mã ghép nối và đồng bộ máy thật sẽ mở ở bản kế tiếp; hiện bạn có thể
              trải nghiệm đầy đủ bằng dữ liệu mẫu.
            </p>
          </div>
        </section>

        {/* 3. Demo Data Cleanup Bento Card */}
        <section className="kds-settings__card" aria-labelledby="kds-set-demo-title">
          <header className="kds-settings__card-head">
            <span
              className="kds-settings__icon-box kds-settings__icon-box--warn"
              aria-hidden="true"
            >
              <Icon name="sparkles" size={17} />
            </span>
            <div className="kds-settings__card-heading">
              <div className="kds-settings__title-row">
                <h2 id="kds-set-demo-title" className="kds-settings__sec-title">
                  Dữ liệu mẫu (Demo)
                </h2>
                {derivedDemoCount !== null && (
                  <Badge variant="outline" className="kds-num">
                    {noDemoData ? 0 : derivedDemoCount} hồ sơ
                  </Badge>
                )}
              </div>
              <p className="kds-settings__sec-desc">
                Xóa toàn bộ hồ sơ, lịch sử sử dụng và cảnh báo có nhãn Demo.
              </p>
            </div>
          </header>

          <div className="kds-settings__card-body kds-settings__card-stack">
            <p className="kds-settings__text">
              {noDemoData
                ? 'Không còn hồ sơ mẫu nào trong tài khoản.'
                : 'Không tự tạo lại ở lần đăng nhập sau; hồ sơ trẻ thật giữ nguyên.'}
            </p>
            <div className="kds-settings__card-action">
              <Button
                variant="danger-subtle"
                disabled={noDemoData || deletingDemo}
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

        {/* 4. Danger Zone — Account Deletion Bento Card */}
        <section
          className="kds-settings__card kds-settings__card--wide kds-settings__card--danger"
          aria-labelledby="kds-set-danger-title"
        >
          <header className="kds-settings__card-head kds-settings__card-head--danger">
            <span
              className="kds-settings__icon-box kds-settings__icon-box--danger"
              aria-hidden="true"
            >
              <Icon name="alert-triangle" size={17} />
            </span>
            <div className="kds-settings__card-heading">
              <h2
                id="kds-set-danger-title"
                className="kds-settings__sec-title kds-settings__sec-title--danger"
              >
                Xóa tài khoản &amp; dữ liệu
              </h2>
              <p className="kds-settings__sec-desc">
                Xóa vĩnh viễn tài khoản, hồ sơ trẻ, lịch sử sử dụng và nhật ký hoạt động.
              </p>
            </div>
          </header>

          <div className="kds-settings__card-body kds-settings__row">
            <p className="kds-settings__text">
              Hành động không thể khôi phục; phiên đăng nhập hiện tại sẽ kết thúc ngay sau khi xác
              nhận.
            </p>
            <Button
              variant="danger-subtle"
              disabled={!parentEmail}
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
          Xóa vĩnh viễn toàn bộ hồ sơ, lịch sử sử dụng mẫu và cảnh báo Demo? Hồ sơ trẻ thật không
          bị ảnh hưởng.
        </p>
      </ConfirmDialog>

      <ConfirmDialog
        open={confirmAccountOpen}
        busy={deletingAccount}
        title="Xác nhận xóa tài khoản"
        confirmLabel="Xóa vĩnh viễn tài khoản"
        confirmDisabled={!parentEmail || confirmEmailInput.trim() !== parentEmail}
        error={accountError}
        onClose={() => {
          setConfirmAccountOpen(false);
          setConfirmEmailInput('');
        }}
        onConfirm={handleDeleteAccount}
      >
        <label className="kds-field__label" htmlFor="kds-confirm-delete-email">
          Nhập chính xác email{' '}
          <strong className="kds-settings__confirm-email kds-mono">{parentEmail}</strong> để xác
          nhận xóa tài khoản:
        </label>
        <input
          id="kds-confirm-delete-email"
          className="kds-input kds-mono"
          value={confirmEmailInput}
          onChange={(e) => setConfirmEmailInput(e.target.value)}
          placeholder={parentEmail}
        />
      </ConfirmDialog>
    </div>
  );
}
