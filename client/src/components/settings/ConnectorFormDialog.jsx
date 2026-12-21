import { useMemo, useRef, useState } from 'react';
import { api, formatApiError } from '../../api/client.js';
import '../../styles/components/connectors.css';
import {
  CONNECTOR_TYPE_LABELS,
  getConnectorCategory,
} from '../../utils/format.js';
import { Button } from '../ui/Button.jsx';
import { Dialog } from '../ui/Dialog.jsx';
import { SelectMenu } from '../ui/SelectMenu.jsx';
import { Switch } from '../ui/Switch.jsx';

const CONNECTOR_TYPE_OPTIONS = [
  { value: 'telegram', label: CONNECTOR_TYPE_LABELS.telegram, meta: 'Nhận cảnh báo tức thời', icon: 'send' },
  { value: 'discord', label: CONNECTOR_TYPE_LABELS.discord, meta: 'Gửi thẻ cảnh báo vào kênh', icon: 'message-square' },
  { value: 'webhook', label: CONNECTOR_TYPE_LABELS.webhook, meta: 'Slack, n8n, nhà thông minh', icon: 'link' },
  { value: 'nextdns', label: CONNECTOR_TYPE_LABELS.nextdns, meta: 'Đồng bộ tên miền DNS', icon: 'shield-check' },
  { value: 'adguard_home', label: CONNECTOR_TYPE_LABELS.adguard_home, meta: 'Đồng bộ nhật ký DNS nội bộ', icon: 'router' },
];

const CONNECTOR_HINTS = {
  telegram:
    'Tự động gửi thông báo tức thời tới nhóm hoặc cuộc trò chuyện Telegram khi trẻ vi phạm quy tắc.',
  discord:
    'Gửi thẻ cảnh báo kèm mức độ ưu tiên vào kênh Discord gia đình mỗi khi phát sinh cảnh báo mới.',
  webhook:
    'Gửi bản tin sự kiện tới dịch vụ tự động hóa như Slack, n8n hoặc nhà thông minh. Có thể gắn thêm khóa ký xác thực tùy chọn.',
  nextdns:
    'Đọc thống kê tên miền từ hồ sơ NextDNS để ước lượng thời gian truy cập web cho trẻ. Chỉ đồng bộ dữ liệu, chưa tự động chặn tên miền.',
  adguard_home:
    'Đọc nhật ký truy vấn tên miền từ bộ lọc AdGuard Home nội bộ để tổng hợp hoạt động web của trẻ. Chỉ đồng bộ dữ liệu, chưa tự động sửa bộ lọc.',
};

const PROFILE_ID_RE = /^[a-zA-Z0-9_-]{1,64}$/;

function isValidHttpUrl(raw) {
  try {
    const parsed = new URL(raw);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

function isValidDiscordWebhookUrl(raw) {
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
    const isDiscordHost = host === 'discord.com' || host === 'discordapp.com';
    return isDiscordHost && parsed.pathname.startsWith('/api/webhooks/') && parsed.pathname.length > 15;
  } catch {
    return false;
  }
}

function createInitialForm(editingConnector) {
  if (editingConnector) {
    const cfg = editingConnector.config || {};
    return {
      type: editingConnector.type || 'telegram',
      name: editingConnector.name || '',
      child_id: editingConnector.child_id ? String(editingConnector.child_id) : '',
      enabled: editingConnector.enabled !== false,
      chat_id: cfg.chat_id || '',
      url: cfg.url || '',
      profile_id: cfg.profile_id || '',
      base_url: cfg.base_url || '',
      username: cfg.username || '',
      client_filter: cfg.client_filter || '',
      secret: '',
      clearSecret: false,
    };
  }
  return {
    type: 'telegram',
    name: '',
    child_id: '',
    enabled: true,
    chat_id: '',
    url: '',
    profile_id: '',
    base_url: '',
    username: '',
    client_filter: '',
    secret: '',
    clearSecret: false,
  };
}

function validateAndBuildPayload(form, editingConnector) {
  const isEditing = Boolean(editingConnector);
  const hasExistingSecret = Boolean(editingConnector?.has_secret);
  const { type } = form;
  const isDnsSync = getConnectorCategory(type) === 'dns_sync';

  const trimmedName = form.name.trim();
  if (!trimmedName) {
    return { error: 'Tên kết nối không được để trống.', field: 'name' };
  }
  if (trimmedName.length > 100) {
    return { error: 'Tên kết nối tối đa 100 ký tự.', field: 'name' };
  }

  const trimmedChildId = String(form.child_id || '').trim();
  if (isDnsSync && !trimmedChildId) {
    return {
      error: 'Kết nối đồng bộ DNS bắt buộc gắn với một hồ sơ trẻ thật đang hoạt động.',
      field: 'child_id',
    };
  }

  const trimmedSecret = form.secret.trim();
  let config = {};
  let secretValue;

  if (type === 'telegram') {
    const trimmedChatId = form.chat_id.trim();
    if (!trimmedChatId) {
      return { error: 'Mã phòng chat Telegram không được để trống.', field: 'chat_id' };
    }
    if (!trimmedSecret && (!isEditing || !hasExistingSecret)) {
      return { error: 'Vui lòng nhập mã bot Telegram.', field: 'secret' };
    }
    config = { chat_id: trimmedChatId };
    if (trimmedSecret) secretValue = trimmedSecret;
  } else if (type === 'discord') {
    if (!trimmedSecret && (!isEditing || !hasExistingSecret)) {
      return { error: 'Vui lòng nhập đường dẫn nhận tin của Discord.', field: 'secret' };
    }
    if (trimmedSecret && !isValidDiscordWebhookUrl(trimmedSecret)) {
      return {
        error: 'Đường dẫn Discord phải dùng HTTPS thuộc discord.com hoặc discordapp.com.',
        field: 'secret',
      };
    }
    config = {};
    if (trimmedSecret) secretValue = trimmedSecret;
  } else if (type === 'webhook') {
    const trimmedUrl = form.url.trim();
    if (!trimmedUrl || !isValidHttpUrl(trimmedUrl)) {
      return {
        error: 'Địa chỉ nhận thông báo phải là đường dẫn HTTP hoặc HTTPS hợp lệ.',
        field: 'url',
      };
    }
    config = { url: trimmedUrl };
    if (trimmedSecret) {
      secretValue = trimmedSecret;
    } else if (isEditing && form.clearSecret) {
      secretValue = null;
    }
  } else if (type === 'nextdns') {
    const trimmedProfile = form.profile_id.trim();
    if (!trimmedProfile || !PROFILE_ID_RE.test(trimmedProfile)) {
      return {
        error: 'Mã hồ sơ NextDNS chỉ gồm chữ, số, dấu gạch ngang hoặc gạch dưới.',
        field: 'profile_id',
      };
    }
    if (!trimmedSecret && (!isEditing || !hasExistingSecret)) {
      return { error: 'Vui lòng nhập khóa truy cập NextDNS.', field: 'secret' };
    }
    config = { profile_id: trimmedProfile };
    if (trimmedSecret) secretValue = trimmedSecret;
  } else if (type === 'adguard_home') {
    const trimmedBaseUrl = form.base_url.trim();
    if (!trimmedBaseUrl || !isValidHttpUrl(trimmedBaseUrl)) {
      return {
        error: 'Địa chỉ AdGuard Home phải là đường dẫn HTTP hoặc HTTPS hợp lệ.',
        field: 'base_url',
      };
    }
    const trimmedUser = form.username.trim();
    const trimmedFilter = form.client_filter.trim();
    const willHaveSecret = Boolean(trimmedSecret) || (isEditing && hasExistingSecret && !form.clearSecret);
    if (trimmedUser && !willHaveSecret) {
      return {
        error: 'Cần nhập mật khẩu khi đã điền tên đăng nhập AdGuard Home.',
        field: 'secret',
      };
    }
    config = { base_url: trimmedBaseUrl };
    if (trimmedUser) config.username = trimmedUser;
    if (trimmedFilter) config.client_filter = trimmedFilter;
    if (trimmedSecret) {
      secretValue = trimmedSecret;
    } else if (isEditing && form.clearSecret) {
      secretValue = null;
    }
  }

  const payload = {
    name: trimmedName,
    child_id: trimmedChildId || null,
    enabled: Boolean(form.enabled),
    config,
  };
  if (!isEditing) {
    payload.type = type;
  }
  if (secretValue !== undefined) {
    payload.secret = secretValue;
  }

  return { payload };
}

function mapApiField(rawField) {
  if (!rawField) return null;
  const norm = String(rawField).replace(/^\/+/, '').replace(/^body\./, '').replace(/\//g, '.');
  if (norm === 'name' || norm === 'child_id' || norm === 'secret') return norm;
  if (norm === 'config.chat_id' || norm === 'chat_id') return 'chat_id';
  if (norm === 'config.url' || norm === 'url') return 'url';
  if (norm === 'config.profile_id' || norm === 'profile_id') return 'profile_id';
  if (norm === 'config.base_url' || norm === 'base_url') return 'base_url';
  if (norm === 'config.username' || norm === 'username') return 'username';
  if (norm === 'config.client_filter' || norm === 'client_filter') return 'client_filter';
  return null;
}

export function ConnectorFormDialog({
  open,
  editingConnector,
  activeRealChildren = [],
  onClose,
  onSaved,
}) {
  const formKey = open
    ? `open:${editingConnector ? `edit:${editingConnector.id}` : 'new'}`
    : 'closed';
  const [prevKey, setPrevKey] = useState(formKey);
  const [form, setForm] = useState(() => createInitialForm(editingConnector));
  const [formError, setFormError] = useState('');
  const [fieldError, setFieldError] = useState(null);
  const [saving, setSaving] = useState(false);

  const formRef = useRef(null);
  const nameRef = useRef(null);
  const chatIdRef = useRef(null);
  const urlRef = useRef(null);
  const profileIdRef = useRef(null);
  const baseUrlRef = useRef(null);
  const usernameRef = useRef(null);
  const clientFilterRef = useRef(null);
  const secretRef = useRef(null);
  const errorBannerRef = useRef(null);

  if (formKey !== prevKey) {
    setPrevKey(formKey);
    if (open) {
      setForm(createInitialForm(editingConnector));
      setFormError('');
      setFieldError(null);
    }
  }

  const isEditing = Boolean(editingConnector);
  const isDnsSync = getConnectorCategory(form.type) === 'dns_sync';
  const isOptionalSecret =
    form.type === 'webhook' || (form.type === 'adguard_home' && !form.username.trim());

  const childOptions = useMemo(() => {
    const mapped = activeRealChildren.map((c) => ({
      value: String(c.id),
      label: c.display_name,
    }));
    if (isDnsSync) {
      return mapped;
    }
    return [{ value: '', label: 'Tất cả hồ sơ trẻ thật' }, ...mapped];
  }, [activeRealChildren, isDnsSync]);

  function clearFieldError(field) {
    if (formError) setFormError('');
    if (fieldError && (!field || fieldError.field === field)) {
      setFieldError(null);
    }
  }

  function focusInvalidField(field) {
    const refMap = {
      name: nameRef,
      chat_id: chatIdRef,
      url: urlRef,
      profile_id: profileIdRef,
      base_url: baseUrlRef,
      username: usernameRef,
      client_filter: clientFilterRef,
      secret: secretRef,
    };
    let el = null;
    if (field === 'child_id') {
      el = formRef.current?.querySelector('#kds-conn-child') || null;
    } else if (field && refMap[field]) {
      el = refMap[field].current;
    }

    if (el && !el.disabled) {
      el.focus?.();
      el.scrollIntoView?.({ block: 'nearest' });
    } else {
      requestAnimationFrame(() => {
        errorBannerRef.current?.scrollIntoView?.({ block: 'nearest' });
      });
    }
  }

  function handleTypeChange(nextType) {
    const nextIsDns = getConnectorCategory(nextType) === 'dns_sync';
    const firstChildId = activeRealChildren[0] ? String(activeRealChildren[0].id) : '';
    setForm((prev) => ({
      ...prev,
      type: nextType,
      child_id: nextIsDns ? prev.child_id || firstChildId : prev.child_id,
      secret: '',
      clearSecret: false,
    }));
    setFormError('');
    setFieldError(null);
  }

  async function handleSubmit(e) {
    e.preventDefault();
    const built = validateAndBuildPayload(form, editingConnector);
    if (built.error) {
      setFormError(built.error);
      setFieldError(built.field ? { field: built.field, message: built.error } : null);
      focusInvalidField(built.field);
      return;
    }

    setSaving(true);
    setFormError('');
    setFieldError(null);
    try {
      const res = isEditing
        ? await api.updateConnector(editingConnector.id, built.payload)
        : await api.createConnector(built.payload);
      await onSaved?.({
        isEdit: isEditing,
        connector: res?.connector || null,
        name: built.payload.name,
      });
      onClose?.();
    } catch (err) {
      const msg = formatApiError(err, 'Lưu kết nối thất bại.');
      const mapped = mapApiField(err?.details?.[0]?.field);
      setFormError(msg);
      if (mapped) {
        setFieldError({ field: mapped, message: err.details[0].message || msg });
        focusInvalidField(mapped);
      } else {
        setFieldError(null);
        requestAnimationFrame(() => {
          errorBannerRef.current?.scrollIntoView?.({ block: 'nearest' });
        });
      }
    } finally {
      setSaving(false);
    }
  }

  const secretLabelMap = {
    telegram: 'Mã bot Telegram *',
    discord: 'Đường dẫn nhận tin Discord *',
    webhook: 'Khóa ký xác thực (tùy chọn)',
    nextdns: 'Khóa truy cập NextDNS *',
    adguard_home: form.username.trim() ? 'Mật khẩu đăng nhập *' : 'Mật khẩu đăng nhập (tùy chọn)',
  };

  const secretPlaceholderMap = {
    telegram: '123456789:AAH...',
    discord: 'https://discord.com/api/webhooks/...',
    webhook: 'Chuỗi bí mật ký xác thực',
    nextdns: 'Nhập khóa truy cập từ bảng điều khiển NextDNS',
    adguard_home: 'Mật khẩu tài khoản AdGuard Home',
  };

  const showEditSecretHint = Boolean(isEditing && editingConnector?.has_secret);
  const secretDescribedBy = [
    fieldError?.field === 'secret' ? 'kds-conn-secret-error' : '',
    showEditSecretHint ? 'kds-conn-secret-hint' : '',
  ]
    .filter(Boolean)
    .join(' ') || undefined;

  return (
    <Dialog
      open={open}
      busy={saving}
      title={isEditing ? `Sửa kết nối: ${editingConnector.name}` : 'Thêm kết nối nền tảng ngoài'}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose} disabled={saving}>
            Hủy
          </Button>
          <Button variant="primary" type="submit" form="kds-connector-form" disabled={saving}>
            {saving ? 'Đang lưu...' : 'Lưu kết nối'}
          </Button>
        </>
      }
    >
      <form
        ref={formRef}
        id="kds-connector-form"
        className="kds-connector-form"
        onSubmit={handleSubmit}
        noValidate
      >
        {formError && (
          <div ref={errorBannerRef} className="kds-banner kds-banner--error" role="alert">
            {formError}
          </div>
        )}

        <div className="kds-connector-form__grid">
          <div className="kds-field">
            <label className="kds-field__label" htmlFor="kds-conn-type">
              Loại kết nối *
            </label>
            <SelectMenu
              id="kds-conn-type"
              value={form.type}
              options={CONNECTOR_TYPE_OPTIONS}
              disabled={isEditing}
              onChange={handleTypeChange}
              ariaLabel="Loại kết nối"
            />
          </div>

          <div className="kds-field">
            <label className="kds-field__label" htmlFor="kds-conn-name">
              Tên hiển thị kết nối *
            </label>
            <input
              ref={nameRef}
              id="kds-conn-name"
              className="kds-input"
              required
              maxLength={100}
              autoComplete="off"
              enterKeyHint="next"
              aria-invalid={fieldError?.field === 'name' ? 'true' : undefined}
              aria-describedby={fieldError?.field === 'name' ? 'kds-conn-name-error' : undefined}
              value={form.name}
              onChange={(e) => {
                setForm((prev) => ({ ...prev, name: e.target.value }));
                clearFieldError('name');
              }}
              placeholder="Ví dụ: Nhóm Telegram gia đình"
            />
            {fieldError?.field === 'name' && (
              <span id="kds-conn-name-error" className="kds-field-error">
                {fieldError.message}
              </span>
            )}
          </div>

          {isEditing && (
            <p className="kds-field-lock-hint kds-form-grid__full">
              Không đổi loại nền tảng khi chỉnh sửa; tạo kết nối mới nếu muốn dùng dịch vụ khác.
            </p>
          )}

          <div className="kds-connector-form__hint-box kds-form-grid__full">
            {CONNECTOR_HINTS[form.type]}
          </div>

          <div className="kds-field kds-form-grid__full">
            <label className="kds-field__label" htmlFor="kds-conn-child">
              {isDnsSync ? 'Hồ sơ trẻ thật cần đồng bộ *' : 'Giới hạn theo hồ sơ trẻ (tùy chọn)'}
            </label>
            <SelectMenu
              id="kds-conn-child"
              value={form.child_id}
              options={childOptions}
              placeholder={
                isDnsSync ? 'Chưa có hồ sơ trẻ thật đang hoạt động' : 'Tất cả hồ sơ trẻ thật'
              }
              ariaLabel={isDnsSync ? 'Hồ sơ trẻ thật cần đồng bộ' : 'Giới hạn theo hồ sơ trẻ'}
              onChange={(val) => {
                setForm((prev) => ({ ...prev, child_id: val }));
                clearFieldError('child_id');
              }}
            />
            {fieldError?.field === 'child_id' && (
              <span id="kds-conn-child-error" className="kds-field-error">
                {fieldError.message}
              </span>
            )}
            {isDnsSync && activeRealChildren.length === 0 && (
              <span className="kds-field__hint">
                Cần tạo ít nhất một hồ sơ trẻ thật trước khi lưu kết nối đồng bộ DNS.
              </span>
            )}
          </div>

          {form.type === 'telegram' && (
            <div className="kds-field kds-form-grid__full">
              <label className="kds-field__label" htmlFor="kds-conn-chat-id">
                Mã phòng chat Telegram *
              </label>
              <input
                ref={chatIdRef}
                id="kds-conn-chat-id"
                className="kds-input kds-mono"
                required
                maxLength={100}
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                autoComplete="off"
                enterKeyHint="next"
                aria-invalid={fieldError?.field === 'chat_id' ? 'true' : undefined}
                aria-describedby={
                  fieldError?.field === 'chat_id' ? 'kds-conn-chat-id-error' : undefined
                }
                value={form.chat_id}
                onChange={(e) => {
                  setForm((prev) => ({ ...prev, chat_id: e.target.value }));
                  clearFieldError('chat_id');
                }}
                placeholder="-1001234567890"
              />
              {fieldError?.field === 'chat_id' && (
                <span id="kds-conn-chat-id-error" className="kds-field-error">
                  {fieldError.message}
                </span>
              )}
            </div>
          )}

          {form.type === 'webhook' && (
            <div className="kds-field kds-form-grid__full">
              <label className="kds-field__label" htmlFor="kds-conn-url">
                Địa chỉ nhận thông báo *
              </label>
              <input
                ref={urlRef}
                id="kds-conn-url"
                type="url"
                inputMode="url"
                className="kds-input kds-mono"
                required
                maxLength={500}
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                autoComplete="off"
                enterKeyHint="next"
                aria-invalid={fieldError?.field === 'url' ? 'true' : undefined}
                aria-describedby={fieldError?.field === 'url' ? 'kds-conn-url-error' : undefined}
                value={form.url}
                onChange={(e) => {
                  setForm((prev) => ({ ...prev, url: e.target.value }));
                  clearFieldError('url');
                }}
                placeholder="https://hooks.example.com/kidsguard"
              />
              {fieldError?.field === 'url' && (
                <span id="kds-conn-url-error" className="kds-field-error">
                  {fieldError.message}
                </span>
              )}
            </div>
          )}

          {form.type === 'nextdns' && (
            <div className="kds-field kds-form-grid__full">
              <label className="kds-field__label" htmlFor="kds-conn-profile-id">
                Mã hồ sơ NextDNS *
              </label>
              <input
                ref={profileIdRef}
                id="kds-conn-profile-id"
                className="kds-input kds-mono"
                required
                maxLength={64}
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                autoComplete="off"
                enterKeyHint="next"
                aria-invalid={fieldError?.field === 'profile_id' ? 'true' : undefined}
                aria-describedby={
                  fieldError?.field === 'profile_id' ? 'kds-conn-profile-id-error' : undefined
                }
                value={form.profile_id}
                onChange={(e) => {
                  setForm((prev) => ({ ...prev, profile_id: e.target.value }));
                  clearFieldError('profile_id');
                }}
                placeholder="abc123"
              />
              {fieldError?.field === 'profile_id' && (
                <span id="kds-conn-profile-id-error" className="kds-field-error">
                  {fieldError.message}
                </span>
              )}
            </div>
          )}

          {form.type === 'adguard_home' && (
            <>
              <div className="kds-field kds-form-grid__full">
                <label className="kds-field__label" htmlFor="kds-conn-base-url">
                  Địa chỉ AdGuard Home *
                </label>
                <input
                  ref={baseUrlRef}
                  id="kds-conn-base-url"
                  type="url"
                  inputMode="url"
                  className="kds-input kds-mono"
                  required
                  maxLength={500}
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  autoComplete="off"
                  enterKeyHint="next"
                  aria-invalid={fieldError?.field === 'base_url' ? 'true' : undefined}
                  aria-describedby={
                    fieldError?.field === 'base_url' ? 'kds-conn-base-url-error' : undefined
                  }
                  value={form.base_url}
                  onChange={(e) => {
                    setForm((prev) => ({ ...prev, base_url: e.target.value }));
                    clearFieldError('base_url');
                  }}
                  placeholder="http://192.168.1.2:3000"
                />
                {fieldError?.field === 'base_url' && (
                  <span id="kds-conn-base-url-error" className="kds-field-error">
                    {fieldError.message}
                  </span>
                )}
              </div>

              <div className="kds-field">
                <label className="kds-field__label" htmlFor="kds-conn-username">
                  Tên đăng nhập (tùy chọn)
                </label>
                <input
                  ref={usernameRef}
                  id="kds-conn-username"
                  className="kds-input kds-mono"
                  maxLength={120}
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  autoComplete="off"
                  enterKeyHint="next"
                  aria-invalid={fieldError?.field === 'username' ? 'true' : undefined}
                  aria-describedby={
                    fieldError?.field === 'username' ? 'kds-conn-username-error' : undefined
                  }
                  value={form.username}
                  onChange={(e) => {
                    setForm((prev) => ({ ...prev, username: e.target.value }));
                    clearFieldError('username');
                  }}
                  placeholder="admin"
                />
                {fieldError?.field === 'username' && (
                  <span id="kds-conn-username-error" className="kds-field-error">
                    {fieldError.message}
                  </span>
                )}
              </div>

              <div className="kds-field">
                <label className="kds-field__label" htmlFor="kds-conn-client-filter">
                  Lọc theo thiết bị (tùy chọn)
                </label>
                <input
                  ref={clientFilterRef}
                  id="kds-conn-client-filter"
                  className="kds-input kds-mono"
                  maxLength={120}
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  autoComplete="off"
                  enterKeyHint="next"
                  aria-invalid={fieldError?.field === 'client_filter' ? 'true' : undefined}
                  aria-describedby={
                    fieldError?.field === 'client_filter'
                      ? 'kds-conn-client-filter-error'
                      : undefined
                  }
                  value={form.client_filter}
                  onChange={(e) => {
                    setForm((prev) => ({ ...prev, client_filter: e.target.value }));
                    clearFieldError('client_filter');
                  }}
                  placeholder="192.168.1.45 hoặc tên máy trẻ"
                />
                {fieldError?.field === 'client_filter' && (
                  <span id="kds-conn-client-filter-error" className="kds-field-error">
                    {fieldError.message}
                  </span>
                )}
              </div>
            </>
          )}

          <div className="kds-field kds-form-grid__full">
            <label className="kds-field__label" htmlFor="kds-conn-secret">
              {secretLabelMap[form.type]}
            </label>
            <input
              ref={secretRef}
              id="kds-conn-secret"
              type={form.type === 'discord' ? 'url' : 'password'}
              inputMode={form.type === 'discord' ? 'url' : undefined}
              className="kds-input kds-mono"
              maxLength={1000}
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              autoComplete="new-password"
              enterKeyHint="done"
              disabled={form.clearSecret}
              aria-invalid={fieldError?.field === 'secret' ? 'true' : undefined}
              aria-describedby={secretDescribedBy}
              value={form.secret}
              onChange={(e) => {
                setForm((prev) => ({ ...prev, secret: e.target.value, clearSecret: false }));
                clearFieldError('secret');
              }}
              placeholder={
                showEditSecretHint
                  ? 'Để trống nếu giữ nguyên khóa hiện tại'
                  : secretPlaceholderMap[form.type]
              }
            />
            {fieldError?.field === 'secret' && (
              <span id="kds-conn-secret-error" className="kds-field-error">
                {fieldError.message}
              </span>
            )}
            {showEditSecretHint && (
              <span id="kds-conn-secret-hint" className="kds-connector-form__secret-hint">
                Để trống nếu giữ nguyên khóa hiện tại
                {editingConnector.secret_preview ? ` (${editingConnector.secret_preview})` : ''}.
              </span>
            )}
          </div>

          {showEditSecretHint && isOptionalSecret && (
            <div className="kds-field kds-form-grid__full">
              <Switch
                id="kds-conn-clear-secret"
                checked={form.clearSecret}
                label="Xóa khóa đã lưu"
                ariaLabel="Xóa khóa xác thực đã lưu khi cập nhật"
                onChange={(next) => {
                  setForm((prev) => ({
                    ...prev,
                    clearSecret: next,
                    secret: next ? '' : prev.secret,
                  }));
                  clearFieldError('secret');
                }}
              />
            </div>
          )}

          <div className="kds-field kds-form-grid__full">
            <Switch
              id="kds-conn-enabled"
              checked={form.enabled}
              label={form.enabled ? 'Đang bật' : 'Tạm tắt'}
              ariaLabel="Bật kết nối ngay sau khi lưu"
              onChange={(next) => setForm((prev) => ({ ...prev, enabled: next }))}
            />
          </div>
        </div>
      </form>
    </Dialog>
  );
}
