import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, formatApiError } from '../api/client.js';
import { PairDeviceDialog } from '../components/children/PairDeviceDialog.jsx';
import { PageHeader } from '../components/layout/PageHeader.jsx';
import { ConnectorsSection } from '../components/settings/ConnectorsSection.jsx';
import { Badge } from '../components/ui/Badge.jsx';
import { Button } from '../components/ui/Button.jsx';
import { ConfirmDialog } from '../components/ui/ConfirmDialog.jsx';
import { ErrorBanner } from '../components/ui/ErrorBanner.jsx';
import { Icon } from '../components/ui/Icon.jsx';
import { SelectMenu } from '../components/ui/SelectMenu.jsx';
import { TimezoneSelect } from '../components/ui/TimezoneSelect.jsx';
import { useToast } from '../components/ui/Toast.jsx';
import '../styles/pages/settings.css';
import { DEFAULT_TIMEZONE, partitionChildrenByDemo } from '../utils/format.js';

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
  const [error, setError] = useState('');
  const [nameError, setNameError] = useState('');

  const [demoCleared, setDemoCleared] = useState(false);
  const [confirmDemoOpen, setConfirmDemoOpen] = useState(false);
  const [demoError, setDemoError] = useState('');
  const [deletingDemo, setDeletingDemo] = useState(false);

  const [confirmAccountOpen, setConfirmAccountOpen] = useState(false);
  const [confirmEmailInput, setConfirmEmailInput] = useState('');
  const [accountError, setAccountError] = useState('');
  const [deletingAccount, setDeletingAccount] = useState(false);

  const [selectedPairChildId, setSelectedPairChildId] = useState('');
  const [pairDialogOpen, setPairDialogOpen] = useState(false);

  const nameInputRef = useRef(null);
  const confirmEmailInputRef = useRef(null);

  useEffect(() => {
    if (parent) {
      setName(parent.name || '');
      setTimezone(parent.timezone || DEFAULT_TIMEZONE);
    }
  }, [parent]);

  const initialName = parent?.name || '';
  const initialTz = parent?.timezone || DEFAULT_TIMEZONE;
  const isDirty = name.trim() !== initialName.trim() || timezone !== initialTz;

  const { realChildren, demoChildren } = partitionChildrenByDemo(childrenList);
  const activeRealChildren = realChildren.filter((c) => c.status !== 'archived');
  const pairChildOptions = activeRealChildren.map((c) => ({
    value: String(c.id),
    label: c.display_name,
    meta:
      c.devices_count !== undefined && c.devices_count !== null
        ? c.devices_count > 0
          ? `${c.devices_count} thiết bị`
          : 'Chưa gắn thiết bị'
        : '',
  }));

  const effectivePairChildId = activeRealChildren.some(
    (c) => String(c.id) === String(selectedPairChildId)
  )
    ? String(selectedPairChildId)
    : activeRealChildren[0]
      ? String(activeRealChildren[0].id)
      : '';
  const selectedPairChild =
    activeRealChildren.find((c) => String(c.id) === effectivePairChildId) || null;

  const derivedDemoCount = Array.isArray(childrenList) ? demoChildren.length : null;

  useEffect(() => {
    if (derivedDemoCount === 0 && demoCleared) {
      setDemoCleared(false);
    }
  }, [derivedDemoCount, demoCleared]);

  const noDemoData = demoCleared || derivedDemoCount === 0;

  function handleNameChange(nextVal) {
    setName(nextVal);
    if (nameError) setNameError('');
    if (error) setError('');
  }

  function handleTimezoneChange(nextTz) {
    setTimezone(nextTz);
    if (error) setError('');
  }

  async function handleSaveProfile(e) {
    e.preventDefault();
    const trimmed = name.trim();
    if (!trimmed) {
      const msg = 'Tên hiển thị không được để trống.';
      setNameError(msg);
      setError(msg);
      nameInputRef.current?.focus?.();
      nameInputRef.current?.scrollIntoView?.({ block: 'nearest' });
      return;
    }
    setSaving(true);
    setError('');
    setNameError('');
    try {
      const res = await api.updateMe({ name: trimmed, timezone });
      onParentUpdated?.(res.parent);
      showToast('Đã lưu thông tin tài khoản và múi giờ.', 'success');
    } catch (err) {
      const msg = formatApiError(err, 'Cập nhật thất bại.');
      setError(msg);
      showToast(msg, 'danger');
    } finally {
      setSaving(false);
    }
  }

  async function handleDeleteDemo() {
    setDeletingDemo(true);
    setDemoError('');
    try {
      const res = await api.deleteDemoData();
      const deletedCount = res.deleted_children_count ?? 0;
      const doneText = `Đã xóa ${deletedCount} hồ sơ mẫu (Demo).`;
      setConfirmDemoOpen(false);
      setDemoCleared(true);
      showToast(doneText, 'success');
      onDataMutated?.();
    } catch (err) {
      const msg = formatApiError(err, 'Xóa dữ liệu mẫu thất bại.');
      setDemoError(msg);
      showToast(msg, 'danger');
    } finally {
      setDeletingDemo(false);
    }
  }

  const parentEmail = parent?.email || '';
  const trimmedConfirmEmail = confirmEmailInput.trim();
  const isConfirmEmailMatched = Boolean(parentEmail) && trimmedConfirmEmail === parentEmail;
  const emailMismatch = trimmedConfirmEmail.length > 0 && !isConfirmEmailMatched;

  async function handleDeleteAccount() {
    if (!isConfirmEmailMatched || deletingAccount) return;
    setDeletingAccount(true);
    setAccountError('');
    try {
      await api.deleteAccount();
      setConfirmAccountOpen(false);
      setConfirmEmailInput('');
      showToast('Đã xóa tài khoản.', 'success');
      onAccountDeleted?.();
    } catch (err) {
      const msg = formatApiError(err, 'Xóa tài khoản thất bại.');
      setAccountError(msg);
      showToast(msg, 'danger');
      setDeletingAccount(false);
    }
  }

  function handleConfirmAccountSubmit(e) {
    e.preventDefault();
    if (!isConfirmEmailMatched || deletingAccount) {
      confirmEmailInputRef.current?.focus?.();
      return;
    }
    handleDeleteAccount();
  }

  return (
    <div className="kds-settings">
      <PageHeader
        title="Cài đặt"
        subtitle="Múi giờ gia đình, kết nối thiết bị đa nền tảng, nền tảng ngoài và quyền riêng tư."
        className="kds-settings__header"
      />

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
                  ref={nameInputRef}
                  id="kds-set-name"
                  className="kds-input"
                  required
                  maxLength={120}
                  autoComplete="name"
                  autoCapitalize="words"
                  enterKeyHint="done"
                  aria-invalid={nameError ? 'true' : undefined}
                  aria-describedby={nameError ? 'kds-set-name-error' : undefined}
                  value={name}
                  onChange={(e) => handleNameChange(e.target.value)}
                />
                {nameError && (
                  <span id="kds-set-name-error" className="kds-field-error">
                    {nameError}
                  </span>
                )}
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

        {/* 2. Multi-Platform Device Pairing Bento Card */}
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
                  Kết nối thiết bị đa nền tảng
                </h2>
                <Badge tone="ok" variant="outline">
                  Sẵn sàng
                </Badge>
              </div>
              <p className="kds-settings__sec-desc">
                Tạo mã dùng một lần để đồng bộ trực tiếp từ điện thoại, máy tính hoặc trình duyệt của trẻ.
              </p>
            </div>
          </header>

          <div className="kds-settings__card-body kds-settings__card-stack">
            <div className="kds-settings__platform-strip" aria-label="Các nền tảng hỗ trợ">
              <span className="kds-platform-chip kds-platform-chip--android">Android</span>
              <span className="kds-platform-chip kds-platform-chip--windows">Windows</span>
              <span className="kds-platform-chip kds-platform-chip--macos">macOS</span>
              <span className="kds-platform-chip kds-platform-chip--linux">Linux</span>
              <span className="kds-platform-chip kds-platform-chip--web">Trình duyệt Web</span>
              <span className="kds-platform-chip kds-platform-chip--ios">iOS</span>
            </div>

            {activeRealChildren.length > 0 ? (
              <>
                <div className="kds-field">
                  <label className="kds-field__label" htmlFor="kds-pair-child">
                    Chọn hồ sơ trẻ thật
                  </label>
                  <SelectMenu
                    id="kds-pair-child"
                    value={effectivePairChildId}
                    onChange={setSelectedPairChildId}
                    options={pairChildOptions}
                    ariaLabel="Chọn hồ sơ trẻ thật"
                  />
                </div>
                <div className="kds-settings__card-action">
                  <Button
                    variant="primary"
                    disabled={!selectedPairChild}
                    onClick={() => setPairDialogOpen(true)}
                  >
                    <Icon name="smartphone" size={15} />
                    Tạo mã ghép nối
                  </Button>
                </div>
              </>
            ) : (
              <>
                <p className="kds-settings__text">
                  Thêm ít nhất một hồ sơ trẻ thật trước khi tạo mã ghép nối thiết bị.
                </p>
                <div className="kds-settings__card-action">
                  <Link to="/children" className="kds-btn kds-btn--primary">
                    Đi tới Hồ sơ trẻ
                  </Link>
                </div>
              </>
            )}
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

        {/* 4. External Platform Connectors Bento Card */}
        <ConnectorsSection
          childrenList={childrenList}
          parentTimezone={parent?.timezone || DEFAULT_TIMEZONE}
          onDataMutated={onDataMutated}
        />

        {/* 5. Danger Zone — Account Deletion Bento Card */}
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
        confirmDisabled={!isConfirmEmailMatched}
        error={accountError}
        onClose={() => {
          setConfirmAccountOpen(false);
          setConfirmEmailInput('');
        }}
        onConfirm={handleDeleteAccount}
      >
        <form className="kds-field" noValidate onSubmit={handleConfirmAccountSubmit}>
          <label className="kds-field__label" htmlFor="kds-confirm-delete-email">
            Nhập chính xác email{' '}
            <strong className="kds-settings__confirm-email kds-mono">{parentEmail}</strong> để xác
            nhận xóa tài khoản:
          </label>
          <input
            ref={confirmEmailInputRef}
            id="kds-confirm-delete-email"
            type="email"
            inputMode="email"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            autoComplete="off"
            enterKeyHint="done"
            className="kds-input kds-mono"
            aria-invalid={emailMismatch ? 'true' : undefined}
            aria-describedby={emailMismatch ? 'kds-confirm-delete-email-error' : undefined}
            value={confirmEmailInput}
            onChange={(e) => setConfirmEmailInput(e.target.value)}
            placeholder={parentEmail}
          />
          {emailMismatch && (
            <span id="kds-confirm-delete-email-error" className="kds-field-error">
              {trimmedConfirmEmail.toLowerCase() === parentEmail.toLowerCase()
                ? 'Email chưa khớp chính xác chữ hoa/chữ thường. Vui lòng nhập đúng như trên.'
                : 'Email chưa khớp chính xác. Kiểm tra chữ hoa/thường và khoảng trắng.'}
            </span>
          )}
        </form>
      </ConfirmDialog>

      <PairDeviceDialog
        open={pairDialogOpen}
        child={selectedPairChild}
        onClose={() => setPairDialogOpen(false)}
        onPaired={onDataMutated}
      />
    </div>
  );
}
