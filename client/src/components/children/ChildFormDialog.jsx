import { useEffect, useState } from 'react';
import { api, formatApiError } from '../../api/client.js';
import { Button } from '../ui/Button.jsx';
import { Dialog } from '../ui/Dialog.jsx';
import { TimezoneSelect } from '../ui/TimezoneSelect.jsx';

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

export function ChildFormDialog({ open, editingChild, onClose, onSaved }) {
  const [form, setForm] = useState(() => toInitialForm(editingChild));
  const [formError, setFormError] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (open) {
      setForm(toInitialForm(editingChild));
      setFormError('');
    }
  }, [open, editingChild]);

  async function handleSubmit(e) {
    e.preventDefault();
    const trimmedName = form.display_name.trim();
    if (!trimmedName) {
      setFormError('Tên hiển thị không được để trống.');
      return;
    }

    const trimmedBirthYear = String(form.birth_year ?? '').trim();
    let birthYear = null;
    if (trimmedBirthYear) {
      const maxYear = new Date().getFullYear();
      if (!/^\d{4}$/.test(trimmedBirthYear)) {
        setFormError('Năm sinh phải là số nguyên gồm 4 chữ số.');
        return;
      }
      birthYear = Number.parseInt(trimmedBirthYear, 10);
      if (birthYear < 1990 || birthYear > maxYear) {
        setFormError(`Năm sinh phải từ 1990 đến ${maxYear}.`);
        return;
      }
    }

    setSaving(true);
    setFormError('');
    try {
      const payload = {
        display_name: trimmedName,
        google_email: form.google_email.trim() || null,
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
      await onSaved?.();
      setSaving(false);
      onClose();
    } catch (err) {
      setFormError(formatApiError(err, 'Lưu hồ sơ trẻ thất bại.'));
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
      <form id="kds-child-form" className="kds-form-grid" onSubmit={handleSubmit}>
        {formError && (
          <div className="kds-banner kds-banner--error kds-form-grid__full" role="alert">
            {formError}
          </div>
        )}

        <div className="kds-field kds-form-grid__full">
          <label className="kds-field__label" htmlFor="kds-child-name">
            Tên hiển thị *
          </label>
          <input
            id="kds-child-name"
            className="kds-input"
            required
            maxLength={80}
            value={form.display_name}
            onChange={(e) => setForm({ ...form, display_name: e.target.value })}
            placeholder="Ví dụ: Bảo An"
          />
        </div>

        <div className="kds-field">
          <label className="kds-field__label" htmlFor="kds-child-email">
            Email Google nhận diện
          </label>
          <input
            id="kds-child-email"
            type="email"
            className="kds-input"
            value={form.google_email}
            onChange={(e) => setForm({ ...form, google_email: e.target.value })}
            placeholder="tre@example.com"
          />
          <span className="kds-field__hint">Chỉ dùng để nhận diện, không lưu mật khẩu.</span>
        </div>

        <div className="kds-field">
          <label className="kds-field__label" htmlFor="kds-child-birth">
            Năm sinh
          </label>
          <input
            id="kds-child-birth"
            type="number"
            min={1990}
            max={new Date().getFullYear()}
            className="kds-input kds-mono"
            value={form.birth_year}
            onChange={(e) => setForm({ ...form, birth_year: e.target.value })}
            placeholder="2015"
          />
        </div>

        <div className="kds-field">
          <label className="kds-field__label" htmlFor="kds-child-tz">
            Múi giờ riêng
          </label>
          <TimezoneSelect
            id="kds-child-tz"
            value={form.timezone}
            emptyLabel="Theo múi giờ phụ huynh"
            onChange={(tz) => setForm({ ...form, timezone: tz })}
          />
        </div>

        <div className="kds-field">
          <label className="kds-field__label" htmlFor="kds-child-source">
            Nguồn dữ liệu mặc định
          </label>
          <select
            id="kds-child-source"
            className="kds-select"
            value={form.primary_source}
            onChange={(e) => setForm({ ...form, primary_source: e.target.value })}
          >
            <option value="mock">mock (dữ liệu mẫu)</option>
            <option value="agent">agent (Android agent - Phase 2)</option>
          </select>
          <span className="kds-field__hint">
            Đổi thủ công khi sửa hồ sơ sẽ khóa nguồn để backend không tự ghi đè.
          </span>
        </div>

        <div className="kds-field kds-form-grid__full">
          <label className="kds-field__label" htmlFor="kds-child-status">
            Trạng thái hồ sơ
          </label>
          <select
            id="kds-child-status"
            className="kds-select"
            value={form.status}
            onChange={(e) => setForm({ ...form, status: e.target.value })}
          >
            <option value="active">Đang theo dõi (active)</option>
            <option value="paused">Tạm dừng (paused)</option>
            <option value="archived">Lưu trữ (archived)</option>
          </select>
        </div>
      </form>
    </Dialog>
  );
}
