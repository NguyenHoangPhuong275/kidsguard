import { useEffect, useState } from 'react';
import { api, formatApiError } from '../../api/client.js';
import { ISO_WEEKDAYS, RULE_TYPE_LABELS } from '../../utils/format.js';
import { Button } from '../ui/Button.jsx';
import { ChildSelect } from '../ui/ChildSelect.jsx';
import { Dialog } from '../ui/Dialog.jsx';

const PACKAGE_RE = /^[a-zA-Z0-9._-]+$/;

function isAppRuleType(type) {
  return type === 'app_block' || type === 'app_limit';
}

function isScheduleRuleType(type) {
  return type === 'bedtime' || type === 'school_time';
}

function createInitialForm(editingRule, defaultChildId) {
  if (editingRule) {
    return {
      child_id: editingRule.child_id,
      type: editingRule.type,
      target_package: editingRule.target_package || '',
      minutes: editingRule.config?.minutes ? String(editingRule.config.minutes) : '60',
      start: editingRule.config?.start || '21:30',
      end: editingRule.config?.end || '06:30',
      days: Array.isArray(editingRule.config?.days)
        ? editingRule.config.days
        : [1, 2, 3, 4, 5, 6, 7],
      enabled: Boolean(editingRule.enabled),
    };
  }
  return {
    child_id: defaultChildId || '',
    type: 'daily_limit',
    target_package: '',
    minutes: '120',
    start: '21:30',
    end: '06:30',
    days: [1, 2, 3, 4, 5, 6, 7],
    enabled: true,
  };
}

function validateAndBuildRuleInput(form, isEditing) {
  const { type } = form;
  const isAppRule = isAppRuleType(type);
  const isScheduleRule = isScheduleRuleType(type);

  if (!isEditing && !form.child_id) {
    return { error: 'Vui lòng chọn hồ sơ trẻ.' };
  }

  let targetPackage = null;
  if (isAppRule) {
    targetPackage = form.target_package.trim();
    if (!targetPackage || targetPackage.length > 200 || !PACKAGE_RE.test(targetPackage)) {
      return {
        error: 'Tên gói ứng dụng là bắt buộc và chỉ gồm chữ, số, dấu chấm, gạch ngang, gạch dưới.',
      };
    }
  }

  if (type === 'daily_limit' || isScheduleRule) {
    if (!Array.isArray(form.days) || form.days.length === 0) {
      return { error: 'Cần chọn ít nhất 1 ngày trong tuần (T2–CN).' };
    }
  }

  if (type === 'daily_limit' || type === 'app_limit') {
    const mins = Number(form.minutes);
    if (!Number.isInteger(mins) || mins < 1 || mins > 1440) {
      return { error: 'Ngưỡng thời gian phải là số nguyên từ 1 đến 1440 phút.' };
    }
    const config = type === 'daily_limit' ? { minutes: mins, days: form.days } : { minutes: mins };
    return { target_package: targetPackage, config };
  }

  if (isScheduleRule) {
    if (!form.start || !form.end) {
      return { error: 'Cần nhập đầy đủ giờ bắt đầu và giờ kết thúc.' };
    }
    if (form.start === form.end) {
      return { error: 'Giờ bắt đầu và giờ kết thúc không được trùng nhau.' };
    }
    return {
      target_package: null,
      config: { start: form.start, end: form.end, days: form.days },
    };
  }

  return { target_package: targetPackage, config: {} };
}

export function RuleFormDialog({ open, editingRule, defaultChildId, childrenList, onClose, onSaved }) {
  const [form, setForm] = useState(() => createInitialForm(editingRule, defaultChildId));
  const [formError, setFormError] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (open) {
      setForm(createInitialForm(editingRule, defaultChildId));
      setFormError('');
    }
  }, [open, editingRule, defaultChildId]);

  function toggleDay(dayValue) {
    setForm((prev) => {
      const exists = prev.days.includes(dayValue);
      const next = exists
        ? prev.days.filter((d) => d !== dayValue)
        : [...prev.days, dayValue].sort((a, b) => a - b);
      return { ...prev, days: next };
    });
  }

  async function handleSubmit(e) {
    e.preventDefault();
    const built = validateAndBuildRuleInput(form, Boolean(editingRule));
    if (built.error) {
      setFormError(built.error);
      return;
    }

    setSaving(true);
    setFormError('');
    try {
      if (editingRule) {
        await api.updateRule(editingRule.id, {
          config: built.config,
          enabled: form.enabled,
        });
      } else {
        await api.createRule({
          child_id: form.child_id,
          type: form.type,
          target_package: built.target_package,
          config: built.config,
          enabled: form.enabled,
        });
      }
      await onSaved?.();
      setSaving(false);
      onClose();
    } catch (err) {
      setFormError(formatApiError(err, 'Lưu quy tắc thất bại.'));
    } finally {
      setSaving(false);
    }
  }

  const isAppRule = isAppRuleType(form.type);
  const isScheduleRule = isScheduleRuleType(form.type);

  return (
    <Dialog
      open={open}
      busy={saving}
      title={editingRule ? 'Sửa quy tắc cảnh báo' : 'Tạo quy tắc cảnh báo'}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose} disabled={saving}>
            Hủy
          </Button>
          <Button variant="primary" type="submit" form="kds-rule-form" disabled={saving}>
            {saving ? 'Đang lưu...' : 'Lưu quy tắc'}
          </Button>
        </>
      }
    >
      <form id="kds-rule-form" className="kds-form-grid" onSubmit={handleSubmit}>
        {formError && (
          <div className="kds-banner kds-banner--error kds-form-grid__full" role="alert">
            {formError}
          </div>
        )}

        <div className="kds-field">
          <label className="kds-field__label" htmlFor="kds-rule-child">
            Áp dụng cho trẻ *
          </label>
          <ChildSelect
            id="kds-rule-child"
            childrenList={childrenList}
            value={form.child_id}
            emptyLabel="Chọn trẻ..."
            required
            disabled={Boolean(editingRule)}
            onChange={(val) => setForm({ ...form, child_id: val })}
          />
        </div>

        <div className="kds-field">
          <label className="kds-field__label" htmlFor="kds-rule-type">
            Loại quy tắc *
          </label>
          <select
            id="kds-rule-type"
            className="kds-select"
            disabled={Boolean(editingRule)}
            value={form.type}
            onChange={(e) => {
              setForm({ ...form, type: e.target.value });
              setFormError('');
            }}
          >
            {Object.entries(RULE_TYPE_LABELS).map(([val, label]) => (
              <option key={val} value={val}>
                {label}
              </option>
            ))}
          </select>
        </div>

        {isAppRule && (
          <div className="kds-field kds-form-grid__full">
            <label className="kds-field__label" htmlFor="kds-rule-pkg">
              Tên gói ứng dụng (target_package) *
            </label>
            <input
              id="kds-rule-pkg"
              className="kds-input kds-mono"
              required
              maxLength={200}
              pattern={'[a-zA-Z0-9._\\-]+'}
              disabled={Boolean(editingRule)}
              value={form.target_package}
              onChange={(e) => setForm({ ...form, target_package: e.target.value })}
              placeholder="com.google.android.youtube"
            />
            {editingRule ? (
              <span className="kds-field__hint">
                Tên gói cố định sau khi tạo để giữ toàn vẹn lịch sử cảnh báo; xóa và tạo quy tắc mới
                nếu muốn đổi ứng dụng.
              </span>
            ) : (
              form.type === 'app_block' && (
                <span className="kds-field__hint">
                  Tạo cảnh báo ngay khi ứng dụng này có thời gian sử dụng trong ngày (chưa chặn thiết
                  bị).
                </span>
              )
            )}
          </div>
        )}

        {(form.type === 'daily_limit' || form.type === 'app_limit') && (
          <div className="kds-field kds-form-grid__full">
            <label className="kds-field__label" htmlFor="kds-rule-mins">
              Ngưỡng thời gian (phút / ngày) *
            </label>
            <input
              id="kds-rule-mins"
              type="number"
              min={1}
              max={1440}
              required
              className="kds-input kds-mono"
              value={form.minutes}
              onChange={(e) => setForm({ ...form, minutes: e.target.value })}
            />
          </div>
        )}

        {isScheduleRule && (
          <>
            <div className="kds-banner kds-banner--warn kds-form-grid__full">
              Lịch giờ ngủ / giờ học chỉ lưu tham chiếu ở MVP. Cảnh báo theo khung giờ sẽ bổ sung
              khi có dữ liệu theo giờ/phiên sử dụng ở Phase 2+.
            </div>
            <div className="kds-field">
              <label className="kds-field__label" htmlFor="kds-rule-start">
                Giờ bắt đầu (HH:MM) *
              </label>
              <input
                id="kds-rule-start"
                type="time"
                required
                className="kds-input kds-mono"
                value={form.start}
                onChange={(e) => setForm({ ...form, start: e.target.value })}
              />
            </div>
            <div className="kds-field">
              <label className="kds-field__label" htmlFor="kds-rule-end">
                Giờ kết thúc (HH:MM) *
              </label>
              <input
                id="kds-rule-end"
                type="time"
                required
                className="kds-input kds-mono"
                value={form.end}
                onChange={(e) => setForm({ ...form, end: e.target.value })}
              />
            </div>
          </>
        )}

        {(form.type === 'daily_limit' || isScheduleRule) && (
          <fieldset className="kds-fieldset kds-field kds-form-grid__full">
            <legend className="kds-field__label">Ngày áp dụng (ISO: T2–CN) *</legend>
            <div className="kds-rules__days">
              {ISO_WEEKDAYS.map((w) => {
                const active = form.days.includes(w.value);
                return (
                  <button
                    key={w.value}
                    type="button"
                    className={`kds-rules__day-btn ${active ? 'kds-rules__day-btn--active' : ''}`}
                    onClick={() => toggleDay(w.value)}
                    aria-pressed={active}
                    aria-label={w.label}
                  >
                    {w.short}
                  </button>
                );
              })}
            </div>
          </fieldset>
        )}

        <div className="kds-field kds-form-grid__full">
          <label className="kds-rules__checkbox">
            <input
              type="checkbox"
              className="kds-checkbox"
              checked={form.enabled}
              onChange={(e) => setForm({ ...form, enabled: e.target.checked })}
            />
            <span>Bật quy tắc ngay sau khi lưu</span>
          </label>
        </div>
      </form>
    </Dialog>
  );
}
