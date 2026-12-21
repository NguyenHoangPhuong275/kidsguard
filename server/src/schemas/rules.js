import { AppError } from '../lib/errors.js';
import { isValidPackageIdentifier } from '../lib/validation.js';
import { positiveIdSchema } from './common.js';

const HHMM_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;

const RULE_TYPES = ['daily_limit', 'bedtime', 'school_time', 'app_block', 'app_limit'];

export const listRulesQuerySchema = {
  type: 'object',
  additionalProperties: false,
  properties: {
    childId: positiveIdSchema,
  },
};

export const createRuleBodySchema = {
  type: 'object',
  required: ['child_id', 'type', 'config'],
  additionalProperties: false,
  properties: {
    child_id: positiveIdSchema,
    type: { type: 'string', enum: RULE_TYPES },
    target_package: { type: ['string', 'null'], maxLength: 200 },
    config: { type: 'object' },
    enabled: { type: 'boolean', default: true },
  },
};

// target_package is immutable after creation so per-rule dedupe_key never collides across apps
export const updateRuleBodySchema = {
  type: 'object',
  additionalProperties: false,
  minProperties: 1,
  properties: {
    config: { type: 'object' },
    enabled: { type: 'boolean' },
  },
};

function assertExactKeys(obj, allowedKeys, fieldPrefix = 'config') {
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) {
    throw new AppError(400, 'VALIDATION_ERROR', `${fieldPrefix} phải là đối tượng JSON.`);
  }
  const allowed = new Set(allowedKeys);
  for (const key of Object.keys(obj)) {
    if (!allowed.has(key)) {
      throw new AppError(
        400,
        'VALIDATION_ERROR',
        `Trường "${fieldPrefix}.${key}" không được phép cho loại quy tắc này.`,
        [{ field: `${fieldPrefix}.${key}`, message: 'Trường không hợp lệ' }]
      );
    }
  }
}

function validateDays(days) {
  if (!Array.isArray(days) || days.length === 0) {
    throw new AppError(400, 'VALIDATION_ERROR', 'config.days phải là mảng ngày hợp lệ (1..7).', [
      { field: 'config.days', message: 'Cần chọn ít nhất 1 ngày trong tuần (1..7)' },
    ]);
  }
  const unique = [...new Set(days)];
  for (const d of unique) {
    if (!Number.isInteger(d) || d < 1 || d > 7) {
      throw new AppError(400, 'VALIDATION_ERROR', 'config.days chỉ chấp nhận ISO weekday 1..7.', [
        { field: 'config.days', message: 'Giá trị phải nằm trong 1..7' },
      ]);
    }
  }
  return unique.sort((a, b) => a - b);
}

function validateMinutes(minutes) {
  if (!Number.isInteger(minutes) || minutes < 1 || minutes > 1440) {
    throw new AppError(400, 'VALIDATION_ERROR', 'config.minutes phải là số nguyên 1..1440.', [
      { field: 'config.minutes', message: 'Số phút phải từ 1 đến 1440' },
    ]);
  }
  return minutes;
}

function validateTimeHHMM(value, fieldName) {
  if (typeof value !== 'string' || !HHMM_RE.test(value)) {
    throw new AppError(400, 'VALIDATION_ERROR', `${fieldName} phải có định dạng HH:MM.`, [
      { field: fieldName, message: 'Định dạng hợp lệ là HH:MM (00:00–23:59)' },
    ]);
  }
  return value;
}

function normalizeTargetPackage(type, rawPackage) {
  const needsPackage = type === 'app_block' || type === 'app_limit';
  const normalized = typeof rawPackage === 'string' ? rawPackage.trim() || null : rawPackage ?? null;

  if (needsPackage) {
    if (!normalized || !isValidPackageIdentifier(normalized, { maxLength: 200 })) {
      throw new AppError(
        400,
        'VALIDATION_ERROR',
        'target_package là bắt buộc và chỉ gồm chữ, số, dấu chấm, gạch ngang, gạch dưới (có thể kèm tiền tố như web:youtube.com hoặc win:chrome).',
        [{ field: 'target_package', message: 'Tên gói ứng dụng hoặc tên miền không hợp lệ' }]
      );
    }
    return normalized;
  }

  if (normalized !== null) {
    throw new AppError(
      400,
      'VALIDATION_ERROR',
      'Loại quy tắc toàn thiết bị không được có target_package.',
      [{ field: 'target_package', message: 'Phải để trống với loại quy tắc này' }]
    );
  }
  return null;
}

function validateScheduleConfig(config) {
  assertExactKeys(config, ['start', 'end', 'days']);
  const start = validateTimeHHMM(config.start, 'config.start');
  const end = validateTimeHHMM(config.end, 'config.end');
  if (start === end) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Giờ bắt đầu và giờ kết thúc không được trùng nhau.', [
      { field: 'config.end', message: 'Phải khác giờ bắt đầu' },
    ]);
  }
  return { start, end, days: validateDays(config.days) };
}

const CONFIG_VALIDATORS = Object.freeze({
  daily_limit: (config) => {
    assertExactKeys(config, ['minutes', 'days']);
    return { minutes: validateMinutes(config.minutes), days: validateDays(config.days) };
  },
  bedtime: validateScheduleConfig,
  school_time: validateScheduleConfig,
  app_block: (config) => {
    assertExactKeys(config, []);
    return {};
  },
  app_limit: (config) => {
    assertExactKeys(config, ['minutes']);
    return { minutes: validateMinutes(config.minutes) };
  },
});

export function validateAndNormalizeRulePayload({ type, target_package, config }) {
  const configValidator = CONFIG_VALIDATORS[type];
  if (!configValidator) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Loại quy tắc không hợp lệ.');
  }

  return {
    target_package: normalizeTargetPackage(type, target_package),
    config: configValidator(config),
  };
}
