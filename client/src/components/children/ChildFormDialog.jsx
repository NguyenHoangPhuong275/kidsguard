import { useRef, useState } from 'react';
import { api, formatApiError } from '../../api/client.js';
import { CHILD_STATUS_LABELS } from '../../utils/format.js';
import { Button } from '../ui/Button.jsx';
import { Dialog } from '../ui/Dialog.jsx';
import { SelectMenu } from '../ui/SelectMenu.jsx';
import { TimezoneSelect } from '../ui/TimezoneSelect.jsx';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const SOURCE_OPTIONS = [
  {
    value: 'mock',
    label: 'Dữ liệu mẫu',
    meta: 'Hoạt động mô phỏng để trải nghiệm',
  },
  {
    value: 'agent',
    label: 'Thiết bị trẻ',
    meta: 'Đồng bộ từ điện thoại, máy tính hoặc trình duyệt của trẻ',
  },
];

const STATUS_OPTIONS = [
  { value: 'active', label: CHILD_STATUS_LABELS.active },
  { value: 'paused', label: CHILD_STATUS_LABELS.paused },
  { value: 'archived', label: CHILD_STATUS_LABELS.archived },
];

const EMPTY_FORM = {
  display_name: '',
  google_email: '',
  birth_year: '',
  timezone: '',
  primary_source: 'mock',
  status: 'active',
};

function toInitialForm(editingChild) {
  if (!editingChild) return EMPTY_FORM;
  return {
    display_name: editingChild.display_name || '',
    google_email: editingChild.google_email || '',
    birth_year: editingChild.birth_year ? String(editingChild.birth_year) : '',
    timezone: editingChild.timezone || '',
    primary_source: editingChild.primary_source || 'mock',
    status: editingChild.status || 'active',
  };
}

function validateChildForm(form) {
  const trimmedName = form.display_name.trim();
  if (!trimmedName) {
    return { error: 'Tên hiển thị không được để trống.', field: 'display_name' };
  }

  const trimmedEmail = form.google_email.trim();
  if (trimmedEmail && !EMAIL_RE.test(trimmedEmail)) {
    return { error: 'Email Google nhận diện không đúng định dạng.', field: 'google_email' };
  }

  const trimmedBirthYear = String(form.birth_year ?? '').trim();
  let birthYear = null;
  if (trimmedBirthYear) {
    const maxYear = new Date().getFullYear();
    if (!/^\d{4}$/.test(trimmedBirthYear)) {
      return { error: 'Năm sinh phải là số nguyên gồm 4 chữ số.', field: 'birth_year' };
    }
    birthYear = Number.parseInt(trimmedBirthYear, 10);
    if (birthYear < 1990 || birthYear > maxYear) {
      return { error: `Năm sinh phải từ 1990 đến ${maxYear}.`, field: 'birth_year' };
    }
  }

  return { trimmedName, trimmedEmail, birthYear };
}

export function ChildFormDialog({ open, editingChild, onClose, onSaved }) {
  const formKey = open ? `open:${editingChild?.id ?? 'new'}` : 'closed';
  const [prevKey, setPrevKey] = useState(formKey);
  const [form, setForm] = useState(() => toInitialForm(editingChild));
  const [formError, setFormError] = useState('');
  const [fieldError, setFieldError] = useState(null);
  const [saving, setSaving] = useState(false);

  const nameRef = useRef(null);
  const emailRef = useRef(null);
  const birthRef = useRef(null);
  const errorBannerRef = useRef(null);

  if (formKey !== prevKey) {
    setPrevKey(formKey);
    if (open) {
      setForm(toInitialForm(editingChild));
      setFormError('');
      setFieldError(null);
    }
  }

  function clearFieldError(field) {
    if (formError) setFormError('');
    if (fieldError && (!field || fieldError.field === field)) {
      setFieldError(null);
    }
  }

  function focusInvalidField(field) {
    const refMap = {
      display_name: nameRef,
      google_email: emailRef,
      birth_year: birthRef,
    };
    const el = field ? refMap[field]?.current : null;
    if (el) {
      el.focus?.();
      el.scrollIntoView?.({ block: 'nearest' });
    } else {
      errorBannerRef.current?.scrollIntoView?.({ block: 'nearest' });
    }
  }

  async function handleSubmit(e) {
    e.preventDefault();
    const validated = validateChildForm(form);
    if (validated.error) {
      setFormError(validated.error);
      setFieldError(
        validated.field ? { field: validated.field, message: validated.error } : null
      );
      focusInvalidField(validated.field);
      return;
    }

    const { trimmedName, trimmedEmail, birthYear } = validated;

    setSaving(true);
    setFormError('');
    setFieldError(null);
    try {
      const payload = {
        display_name: trimmedName,
        google_email: trimmedEmail || null,
        birth_year: birthYear,
        timezone: form.timezone || null,
        status: form.status,
      };
      // Only send primary_source when explicitly non-default on create or modified on edit
      if (editingChild && form.primary_source !== editingChild.primary_source) {
        payload.primary_source = form.primary_source;
      } else if (!editingChild && form.primary_source !== 'mock') {
        payload.primary_source = form.primary_source;
      }

      if (editingChild) {
        await api.updateChild(editingChild.id, payload);
      } else {
        await api.createChild(payload);
      }
      await onSaved?.({ isEdit: Boolean(editingChild), name: trimmedName });
      onClose();
    } catch (err) {
      const msg = formatApiError(err, 'Lưu hồ sơ trẻ thất bại.');
      const apiField = err?.details?.[0]?.field || null;
      setFormError(msg);
      if (apiField && ['display_name', 'google_email', 'birth_year'].includes(apiField)) {
        setFieldError({ field: apiField, message: err.details[0].message || msg });
        focusInvalidField(apiField);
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

  return (
    <Dialog
      open={open}
      busy={saving}
      title={editingChild ? `Sửa hồ sơ: ${editingChild.display_name}` : 'Thêm hồ sơ trẻ'}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose} disabled={saving}>
            Hủy
          </Button>
          <Button variant="primary" type="submit" form="kds-child-form" disabled={saving}>
            {saving ? 'Đang lưu...' : 'Lưu hồ sơ'}
          </Button>
        </>
      }
    >
      <form id="kds-child-form" className="kds-form-grid" onSubmit={handleSubmit} noValidate>
        {formError && (
          <div
            ref={errorBannerRef}
            className="kds-banner kds-banner--error kds-form-grid__full"
            role="alert"
          >
            {formError}
          </div>
        )}

        <div className="kds-field kds-form-grid__full">
          <label className="kds-field__label" htmlFor="kds-child-name">
            Tên hiển thị *
          </label>
          <input
            ref={nameRef}
            id="kds-child-name"
            className="kds-input"
            required
            maxLength={80}
            autoComplete="off"
            autoCapitalize="words"
            enterKeyHint="next"
            aria-invalid={fieldError?.field === 'display_name' ? 'true' : undefined}
            aria-describedby={
              fieldError?.field === 'display_name' ? 'kds-child-name-error' : undefined
            }
            value={form.display_name}
            onChange={(e) => {
              setForm((prev) => ({ ...prev, display_name: e.target.value }));
              clearFieldError('display_name');
            }}
            placeholder="Ví dụ: Bảo An"
          />
          {fieldError?.field === 'display_name' && (
            <span id="kds-child-name-error" className="kds-field-error">
              {fieldError.message}
            </span>
          )}
        </div>

        <div className="kds-field">
          <label className="kds-field__label" htmlFor="kds-child-email">
            Email Google nhận diện
          </label>
          <input
            ref={emailRef}
            id="kds-child-email"
            type="email"
            inputMode="email"
            autoComplete="off"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            enterKeyHint="next"
            className="kds-input kds-mono"
            aria-invalid={fieldError?.field === 'google_email' ? 'true' : undefined}
            aria-describedby={
              fieldError?.field === 'google_email'
                ? 'kds-child-email-error kds-child-email-hint'
                : 'kds-child-email-hint'
            }
            value={form.google_email}
            onChange={(e) => {
              setForm((prev) => ({ ...prev, google_email: e.target.value }));
              clearFieldError('google_email');
            }}
            placeholder="tre@example.com"
          />
          {fieldError?.field === 'google_email' && (
            <span id="kds-child-email-error" className="kds-field-error">
              {fieldError.message}
            </span>
          )}
          <span id="kds-child-email-hint" className="kds-field__hint">
            Không lưu mật khẩu.
          </span>
        </div>

        <div className="kds-field">
          <label className="kds-field__label" htmlFor="kds-child-birth">
            Năm sinh
          </label>
          <input
            ref={birthRef}
            id="kds-child-birth"
            type="number"
            inputMode="numeric"
            step={1}
            min={1990}
            max={new Date().getFullYear()}
            autoComplete="off"
            enterKeyHint="done"
            className="kds-input kds-num"
            aria-invalid={fieldError?.field === 'birth_year' ? 'true' : undefined}
            aria-describedby={
              fieldError?.field === 'birth_year' ? 'kds-child-birth-error' : undefined
            }
            value={form.birth_year}
            onChange={(e) => {
              setForm((prev) => ({ ...prev, birth_year: e.target.value }));
              clearFieldError('birth_year');
            }}
            placeholder="2015"
          />
          {fieldError?.field === 'birth_year' && (
            <span id="kds-child-birth-error" className="kds-field-error">
              {fieldError.message}
            </span>
          )}
        </div>

        <div className="kds-field">
          <label className="kds-field__label" htmlFor="kds-child-tz">
            Múi giờ riêng
          </label>
          <TimezoneSelect
            id="kds-child-tz"
            value={form.timezone}
            emptyLabel="Theo múi giờ phụ huynh"
            onChange={(tz) => setForm((prev) => ({ ...prev, timezone: tz }))}
          />
        </div>

        <div className="kds-field">
          <label className="kds-field__label" htmlFor="kds-child-source">
            Nguồn dữ liệu mặc định
          </label>
          <SelectMenu
            id="kds-child-source"
            value={form.primary_source}
            options={SOURCE_OPTIONS}
            onChange={(val) => setForm((prev) => ({ ...prev, primary_source: val }))}
          />
          <span className="kds-field__hint">Đổi khi sửa sẽ khóa nguồn tự động.</span>
        </div>

        <div className="kds-field kds-form-grid__full">
          <label className="kds-field__label" htmlFor="kds-child-status">
            Trạng thái hồ sơ
          </label>
          <SelectMenu
            id="kds-child-status"
            value={form.status}
            options={STATUS_OPTIONS}
            onChange={(val) => setForm((prev) => ({ ...prev, status: val }))}
          />
        </div>
      </form>
    </Dialog>
  );
}
