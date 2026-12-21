import { useRef, useState } from 'react';
import { api, formatApiError } from '../../api/client.js';
import { ISO_WEEKDAYS, RULE_TYPE_LABELS } from '../../utils/format.js';
import { Button } from '../ui/Button.jsx';
import { ChildSelect } from '../ui/ChildSelect.jsx';
import { Dialog } from '../ui/Dialog.jsx';
import { SelectMenu } from '../ui/SelectMenu.jsx';

const PACKAGE_RE = /^[a-zA-Z0-9._-]+(?::[a-zA-Z0-9._-]+)?$/;

const RULE_TYPE_OPTIONS = Object.entries(RULE_TYPE_LABELS).map(([value, label]) => ({
  value,
  label,
}));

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
    return { error: 'Vui lòng chọn hồ sơ trẻ.', field: 'child_id' };
  }

  let targetPackage = null;
  if (isAppRule) {
    targetPackage = form.target_package.trim();
    if (!targetPackage || targetPackage.length > 200 || !PACKAGE_RE.test(targetPackage)) {
      return {
        error:
          'Mã ứng dụng không được để trống và chỉ gồm chữ, số, dấu chấm, dấu hai chấm, gạch ngang, gạch dưới.',
        field: 'target_package',
      };
    }
  }

  if (type === 'daily_limit' || type === 'app_limit') {
    const mins = Number(form.minutes);
    if (!Number.isInteger(mins) || mins < 1 || mins > 1440) {
      return {
        error: 'Ngưỡng thời gian phải là số nguyên từ 1 đến 1440 phút.',
        field: 'minutes',
      };
    }
    if (type === 'daily_limit') {
      if (!Array.isArray(form.days) || form.days.length === 0) {
        return { error: 'Cần chọn ít nhất 1 ngày trong tuần (T2–CN).', field: 'days' };
      }
      return { target_package: targetPackage, config: { minutes: mins, days: form.days } };
    }
    return { target_package: targetPackage, config: { minutes: mins } };
  }

  if (isScheduleRule) {
    if (!form.start) {
      return { error: 'Cần nhập đầy đủ giờ bắt đầu và giờ kết thúc.', field: 'start' };
    }
    if (!form.end) {
      return { error: 'Cần nhập đầy đủ giờ bắt đầu và giờ kết thúc.', field: 'end' };
    }
    if (form.start === form.end) {
      return { error: 'Giờ bắt đầu và giờ kết thúc không được trùng nhau.', field: 'end' };
    }
    if (!Array.isArray(form.days) || form.days.length === 0) {
      return { error: 'Cần chọn ít nhất 1 ngày trong tuần (T2–CN).', field: 'days' };
    }
    return {
      target_package: null,
      config: { start: form.start, end: form.end, days: form.days },
    };
  }

  return { target_package: targetPackage, config: {} };
}

function mapApiFieldToRuleField(rawField) {
  if (!rawField) return null;
  if (rawField === 'child_id' || rawField === 'target_package') return rawField;
  if (rawField === 'minutes' || rawField === 'config.minutes' || rawField === 'config.limit_minutes') {
    return 'minutes';
  }
  if (rawField === 'start' || rawField === 'config.start' || rawField === 'config.start_time') {
    return 'start';
  }
  if (rawField === 'end' || rawField === 'config.end' || rawField === 'config.end_time') {
    return 'end';
  }
  if (rawField === 'days' || rawField === 'config.days' || rawField === 'config.days_of_week') {
    return 'days';
  }
  return null;
}

export function RuleFormDialog({ open, editingRule, defaultChildId, childrenList, onClose, onSaved }) {
  const formKey = open
    ? `open:${editingRule ? `edit:${editingRule.id}` : `new:${defaultChildId || ''}`}`
    : 'closed';
  const [prevKey, setPrevKey] = useState(formKey);
  const [form, setForm] = useState(() => createInitialForm(editingRule, defaultChildId));
  const [formError, setFormError] = useState('');
  const [fieldError, setFieldError] = useState(null);
  const [saving, setSaving] = useState(false);

  const formRef = useRef(null);
  const pkgRef = useRef(null);
  const minsRef = useRef(null);
  const startRef = useRef(null);
  const endRef = useRef(null);
  const firstDayRef = useRef(null);
  const errorBannerRef = useRef(null);

  if (formKey !== prevKey) {
    setPrevKey(formKey);
    if (open) {
      setForm(createInitialForm(editingRule, defaultChildId));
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
    let el = null;
    if (field === 'child_id') {
      el = formRef.current?.querySelector('#kds-rule-child') || null;
    } else if (field === 'target_package') {
      el = pkgRef.current;
    } else if (field === 'minutes') {
      el = minsRef.current;
    } else if (field === 'start') {
      el = startRef.current;
    } else if (field === 'end') {
      el = endRef.current;
    } else if (field === 'days') {
      el = firstDayRef.current;
    }

    if (el) {
      el.focus?.();
      el.scrollIntoView?.({ block: 'nearest' });
    } else {
      errorBannerRef.current?.scrollIntoView?.({ block: 'nearest' });
    }
  }

  function toggleDay(dayValue) {
    setForm((prev) => {
      const exists = prev.days.includes(dayValue);
      const next = exists
        ? prev.days.filter((d) => d !== dayValue)
        : [...prev.days, dayValue].sort((a, b) => a - b);
      return { ...prev, days: next };
    });
    clearFieldError('days');
  }

  async function handleSubmit(e) {
    e.preventDefault();
    const built = validateAndBuildRuleInput(form, Boolean(editingRule));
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
      await onSaved?.({ isEdit: Boolean(editingRule), type: form.type });
      onClose();
    } catch (err) {
      const msg = formatApiError(err, 'Lưu quy tắc thất bại.');
      const mappedField = mapApiFieldToRuleField(err?.details?.[0]?.field);
      setFormError(msg);
      if (mappedField) {
        setFieldError({ field: mappedField, message: err.details[0].message || msg });
        focusInvalidField(mappedField);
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

  const isAppRule = isAppRuleType(form.type);
  const isScheduleRule = isScheduleRuleType(form.type);
  const isEditing = Boolean(editingRule);
  const pkgDescribedBy = [
    fieldError?.field === 'target_package' ? 'kds-rule-pkg-error' : '',
    'kds-rule-pkg-hint',
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <Dialog
      open={open}
      busy={saving}
      title={isEditing ? 'Sửa quy tắc cảnh báo' : 'Tạo quy tắc cảnh báo'}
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
      <form
        ref={formRef}
        id="kds-rule-form"
        className="kds-form-grid"
        onSubmit={handleSubmit}
        noValidate
      >
        {formError && (
          <div
            ref={errorBannerRef}
            className="kds-banner kds-banner--error kds-form-grid__full"
            role="alert"
          >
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
            disabled={isEditing}
            onChange={(val) => {
              setForm((prev) => ({ ...prev, child_id: val }));
              clearFieldError('child_id');
            }}
          />
          {fieldError?.field === 'child_id' && (
            <span id="kds-rule-child-error" className="kds-field-error">
              {fieldError.message}
            </span>
          )}
        </div>

        <div className="kds-field">
          <label className="kds-field__label" htmlFor="kds-rule-type">
            Loại quy tắc *
          </label>
          <SelectMenu
            id="kds-rule-type"
            value={form.type}
            options={RULE_TYPE_OPTIONS}
            disabled={isEditing}
            onChange={(val) => {
              setForm((prev) => ({ ...prev, type: val }));
              setFormError('');
              setFieldError(null);
            }}
          />
        </div>

        {isEditing && (
          <p className="kds-field-lock-hint kds-form-grid__full">
            Không đổi khi chỉnh sửa; tạo quy tắc mới nếu cần áp dụng cho trẻ hoặc loại khác.
          </p>
        )}

        {isAppRule && (
          <div className="kds-field kds-form-grid__full">
            <label className="kds-field__label" htmlFor="kds-rule-pkg">
              Mã gói ứng dụng Android *
            </label>
            <input
              ref={pkgRef}
              id="kds-rule-pkg"
              className="kds-input kds-mono"
              required
              maxLength={200}
              pattern={'[a-zA-Z0-9._\\-]+(:[a-zA-Z0-9._\\-]+)?'}
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              autoComplete="off"
              inputMode="url"
              enterKeyHint="done"
              disabled={isEditing}
              aria-invalid={fieldError?.field === 'target_package' ? 'true' : undefined}
              aria-describedby={pkgDescribedBy}
              value={form.target_package}
              onChange={(e) => {
                setForm((prev) => ({ ...prev, target_package: e.target.value }));
                clearFieldError('target_package');
              }}
              placeholder="com.google.android.youtube hoặc web:youtube.com"
            />
            {fieldError?.field === 'target_package' && (
              <span id="kds-rule-pkg-error" className="kds-field-error">
                {fieldError.message}
              </span>
            )}
            {isEditing ? (
              <span id="kds-rule-pkg-hint" className="kds-field__hint">
                Cố định sau khi tạo; xóa và tạo mới nếu muốn đổi ứng dụng.
              </span>
            ) : form.type === 'app_block' ? (
              <span id="kds-rule-pkg-hint" className="kds-field__hint">
                Gửi cảnh báo ngay khi trẻ mở ứng dụng hoặc trang web này (ví dụ: web:tiktok.com,
                win:chrome).
              </span>
            ) : (
              <span id="kds-rule-pkg-hint" className="kds-field__hint">
                Hỗ trợ mã gói Android, web:tenmien.com, win:tenapp hoặc mac:bundle.id.
              </span>
            )}
          </div>
        )}

        {(form.type === 'daily_limit' || form.type === 'app_limit') && (
          <div className="kds-field kds-form-grid__full">
            <label className="kds-field__label" htmlFor="kds-rule-mins">
              Ngưỡng thời gian (phút / ngày) *
            </label>
            <input
              ref={minsRef}
              id="kds-rule-mins"
              type="number"
              inputMode="numeric"
              step={1}
              min={1}
              max={1440}
              autoComplete="off"
              enterKeyHint="done"
              required
              className="kds-input kds-num"
              aria-invalid={fieldError?.field === 'minutes' ? 'true' : undefined}
              aria-describedby={
                fieldError?.field === 'minutes' ? 'kds-rule-mins-error' : undefined
              }
              value={form.minutes}
              onChange={(e) => {
                setForm((prev) => ({ ...prev, minutes: e.target.value }));
                clearFieldError('minutes');
              }}
            />
            {fieldError?.field === 'minutes' && (
              <span id="kds-rule-mins-error" className="kds-field-error">
                {fieldError.message}
              </span>
            )}
          </div>
        )}

        {isScheduleRule && (
          <>
            <div className="kds-banner kds-banner--warn kds-form-grid__full">
              Lịch giờ ngủ/học chỉ lưu làm mốc tham chiếu (chưa tự động gửi cảnh báo).
            </div>
            <div className="kds-field">
              <label className="kds-field__label" htmlFor="kds-rule-start">
                Giờ bắt đầu *
              </label>
              <input
                ref={startRef}
                id="kds-rule-start"
                type="time"
                required
                className="kds-input kds-num"
                aria-invalid={fieldError?.field === 'start' ? 'true' : undefined}
                aria-describedby={
                  fieldError?.field === 'start' ? 'kds-rule-start-error' : undefined
                }
                value={form.start}
                onChange={(e) => {
                  setForm((prev) => ({ ...prev, start: e.target.value }));
                  clearFieldError('start');
                }}
              />
              {fieldError?.field === 'start' && (
                <span id="kds-rule-start-error" className="kds-field-error">
                  {fieldError.message}
                </span>
              )}
            </div>
            <div className="kds-field">
              <label className="kds-field__label" htmlFor="kds-rule-end">
                Giờ kết thúc *
              </label>
              <input
                ref={endRef}
                id="kds-rule-end"
                type="time"
                required
                className="kds-input kds-num"
                aria-invalid={fieldError?.field === 'end' ? 'true' : undefined}
                aria-describedby={fieldError?.field === 'end' ? 'kds-rule-end-error' : undefined}
                value={form.end}
                onChange={(e) => {
                  setForm((prev) => ({ ...prev, end: e.target.value }));
                  clearFieldError('end');
                }}
              />
              {fieldError?.field === 'end' && (
                <span id="kds-rule-end-error" className="kds-field-error">
                  {fieldError.message}
                </span>
              )}
            </div>
          </>
        )}

        {(form.type === 'daily_limit' || isScheduleRule) && (
          <fieldset
            className="kds-fieldset kds-field kds-form-grid__full"
            aria-invalid={fieldError?.field === 'days' ? 'true' : undefined}
            aria-describedby={fieldError?.field === 'days' ? 'kds-rule-days-error' : undefined}
          >
            <legend className="kds-field__label">Ngày áp dụng (T2–CN) *</legend>
            <div className="kds-rules__days">
              {ISO_WEEKDAYS.map((w, idx) => {
                const active = form.days.includes(w.value);
                return (
                  <button
                    key={w.value}
                    ref={idx === 0 ? firstDayRef : undefined}
                    type="button"
                    className={`kds-rules__day-btn kds-num ${active ? 'kds-rules__day-btn--active' : ''}`}
                    onClick={() => toggleDay(w.value)}
                    aria-pressed={active}
                    aria-label={w.label}
                  >
                    {w.short}
                  </button>
                );
              })}
            </div>
            {fieldError?.field === 'days' && (
              <span id="kds-rule-days-error" className="kds-field-error">
                {fieldError.message}
              </span>
            )}
          </fieldset>
        )}

        <div className="kds-field kds-form-grid__full">
          <label className="kds-rules__checkbox">
            <input
              type="checkbox"
              className="kds-checkbox"
              checked={form.enabled}
              onChange={(e) => setForm((prev) => ({ ...prev, enabled: e.target.checked }))}
            />
            <span>Bật quy tắc ngay sau khi lưu</span>
          </label>
        </div>
      </form>
    </Dialog>
  );
}
