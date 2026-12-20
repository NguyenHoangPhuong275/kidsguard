export const DEFAULT_TIMEZONE = 'Asia/Ho_Chi_Minh';
export const WARN_RATIO_THRESHOLD = 0.85;

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const DATE_TIME_FORMATTERS = new Map();

function getDateTimeFormatter(timeZone) {
  let formatter = DATE_TIME_FORMATTERS.get(timeZone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat('vi-VN', {
      timeZone,
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
    DATE_TIME_FORMATTERS.set(timeZone, formatter);
  }
  return formatter;
}

export function formatDuration(seconds) {
  const safe = Math.max(0, Math.round(Number(seconds) || 0));
  const totalMinutes = Math.floor(safe / 60);
  if (totalMinutes < 1) {
    return safe > 0 ? '< 1 phút' : '0 phút';
  }
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  if (hours === 0) return `${minutes} phút`;
  if (minutes === 0) return `${hours} giờ`;
  return `${hours}g ${minutes}p`;
}

export function formatShortDate(dateStr) {
  if (!dateStr || typeof dateStr !== 'string') return '';
  const parts = dateStr.split('-');
  if (parts.length !== 3) return dateStr;
  return `${parts[2]}/${parts[1]}`;
}

export function formatDateTime(isoStr, timeZone = DEFAULT_TIMEZONE) {
  if (!isoStr) return '—';
  try {
    return getDateTimeFormatter(timeZone).format(new Date(isoStr));
  } catch {
    return String(isoStr);
  }
}

export function parseDateUtcMs(dateStr) {
  if (typeof dateStr !== 'string') return null;
  const match = DATE_RE.exec(dateStr);
  if (!match) return null;
  const y = Number(match[1]);
  const m = Number(match[2]);
  const d = Number(match[3]);
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) {
    return null;
  }
  return dt.getTime();
}

// ISO weekday: 1 = Monday ... 7 = Sunday
export function getIsoWeekday(dateStr) {
  const ms = parseDateUtcMs(dateStr);
  if (ms === null) return 1;
  const day = new Date(ms).getUTCDay();
  return day === 0 ? 7 : day;
}

export function isActivateKey(event) {
  return event.key === 'Enter' || event.key === ' ';
}

export const ISO_WEEKDAYS = [
  { value: 1, short: 'T2', label: 'Thứ 2' },
  { value: 2, short: 'T3', label: 'Thứ 3' },
  { value: 3, short: 'T4', label: 'Thứ 4' },
  { value: 4, short: 'T5', label: 'Thứ 5' },
  { value: 5, short: 'T6', label: 'Thứ 6' },
  { value: 6, short: 'T7', label: 'Thứ 7' },
  { value: 7, short: 'CN', label: 'Chủ nhật' },
];

const WEEKDAY_SHORT_BY_VALUE = new Map(ISO_WEEKDAYS.map((w) => [w.value, w.short]));

export function hasDemoLabel(text) {
  return /\bdemo\b/i.test(String(text || ''));
}

export function isLimitApplicable(dateStr, limitSeconds, dailyLimitDays) {
  return (
    limitSeconds > 0 &&
    (!Array.isArray(dailyLimitDays) || dailyLimitDays.includes(getIsoWeekday(dateStr)))
  );
}

export function roundedTopRectPath(x, y, width, height, radius) {
  const r = Math.max(0, Math.min(radius, width / 2, height));
  return [
    `M ${x} ${y + height}`,
    `L ${x} ${y + r}`,
    `Q ${x} ${y} ${x + r} ${y}`,
    `L ${x + width - r} ${y}`,
    `Q ${x + width} ${y} ${x + width} ${y + r}`,
    `L ${x + width} ${y + height}`,
    'Z',
  ].join(' ');
}

const DATA_SOURCE_LABELS = {
  mock: 'Dữ liệu mẫu',
  agent: 'Thiết bị trẻ',
};

export function formatDataSource(source) {
  if (!source) return '';
  return DATA_SOURCE_LABELS[source] || String(source);
}

const DEVICE_PLATFORM_LABELS = {
  android: 'Android',
  ios: 'iOS',
  mock: 'Dữ liệu mẫu',
};

export function formatDevicePlatform(platform) {
  if (!platform) return '';
  const key = String(platform).toLowerCase();
  return DEVICE_PLATFORM_LABELS[key] || String(platform);
}

export const CHILD_STATUS_LABELS = {
  active: 'Đang theo dõi',
  paused: 'Tạm dừng',
  archived: 'Đã lưu trữ',
};

export function formatChildStatus(status) {
  if (!status) return '';
  return CHILD_STATUS_LABELS[status] || String(status);
}

export const RULE_TYPE_LABELS = {
  daily_limit: 'Giới hạn ngày',
  app_limit: 'Giới hạn ứng dụng',
  app_block: 'App cần cảnh báo',
  bedtime: 'Giờ ngủ',
  school_time: 'Giờ học',
};

export const RULE_TYPE_TONES = {
  daily_limit: 'warn',
  app_limit: 'warn',
  app_block: 'danger',
  bedtime: 'neutral',
  school_time: 'neutral',
};

export const ALERT_TYPE_LABELS = {
  daily_limit_exceeded: 'Vượt giới hạn ngày',
  app_limit_exceeded: 'Vượt giới hạn ứng dụng',
  blocked_app_used: 'App cần cảnh báo',
  device_offline: 'Thiết bị mất đồng bộ',
};

const COMMON_TIMEZONES = [
  'Asia/Ho_Chi_Minh',
  'Asia/Bangkok',
  'Asia/Singapore',
  'Asia/Tokyo',
  'Australia/Sydney',
  'Europe/London',
  'America/Los_Angeles',
  'America/New_York',
  'UTC',
];

export function getTimezoneOptions(currentTz) {
  if (currentTz && !COMMON_TIMEZONES.includes(currentTz)) {
    return [currentTz, ...COMMON_TIMEZONES];
  }
  return COMMON_TIMEZONES;
}

export function describeRuleSummary(rule) {
  if (!rule) return '';
  if (rule.type === 'daily_limit') {
    const daysText = formatRuleDaysText(rule.config?.days);
    return daysText
      ? `${rule.config?.minutes ?? 0} phút/ngày (${daysText})`
      : `${rule.config?.minutes ?? 0} phút/ngày`;
  }
  if (rule.type === 'app_limit') {
    return `${rule.target_package} · tối đa ${rule.config?.minutes ?? 0} phút/ngày`;
  }
  if (rule.type === 'app_block') {
    return `${rule.target_package} · cảnh báo khi mở`;
  }
  if (rule.type === 'bedtime' || rule.type === 'school_time') {
    const daysText = formatRuleDaysText(rule.config?.days);
    return `${rule.config?.start ?? ''} – ${rule.config?.end ?? ''}${daysText ? ` (${daysText})` : ''} · tham chiếu`;
  }
  return '';
}

export function formatCompactDuration(seconds) {
  const safe = Math.max(0, Math.round(Number(seconds) || 0));
  if (safe === 0) return '—';
  if (safe < 60) return '<1p';
  const totalMinutes = Math.floor(safe / 60);
  const h = Math.floor(totalMinutes / 60);
  const m = totalMinutes % 60;
  if (h > 0 && m > 0) return `${h}g${String(m).padStart(2, '0')}`;
  if (h > 0) return `${h}g`;
  return `${m}p`;
}

function formatRuleDaysText(days) {
  if (!Array.isArray(days) || days.length === 0) return '';
  const unique = [...new Set(days)].sort((a, b) => a - b);
  if (unique.length === 7 && unique[0] === 1 && unique[6] === 7) return 'Mỗi ngày';
  if (unique.length === 5 && unique.every((d, i) => d === i + 1)) return 'T2–T6';
  if (unique.length === 2 && unique[0] === 6 && unique[1] === 7) return 'T7–CN';
  return unique.map((d) => WEEKDAY_SHORT_BY_VALUE.get(d) ?? d).join(', ');
}

export function formatRuleParts(rule) {
  if (!rule) return { target: '', isMonoTarget: false, condition: '' };
  if (rule.type === 'daily_limit') {
    const minutes = rule.config?.minutes ?? 0;
    const daysText = formatRuleDaysText(rule.config?.days);
    return {
      target: 'Toàn bộ thiết bị',
      isMonoTarget: false,
      condition: daysText ? `${minutes} phút/ngày · ${daysText}` : `${minutes} phút/ngày`,
    };
  }
  if (rule.type === 'app_limit') {
    const minutes = rule.config?.minutes ?? 0;
    return {
      target: rule.target_package || '',
      isMonoTarget: true,
      condition: `Tối đa ${minutes} phút/ngày`,
    };
  }
  if (rule.type === 'app_block') {
    return {
      target: rule.target_package || '',
      isMonoTarget: true,
      condition: 'Cảnh báo khi mở',
    };
  }
  if (rule.type === 'bedtime' || rule.type === 'school_time') {
    const start = rule.config?.start ?? '';
    const end = rule.config?.end ?? '';
    const daysText = formatRuleDaysText(rule.config?.days);
    return {
      target: `${start} – ${end}`,
      isMonoTarget: true,
      condition: daysText ? `${daysText} · Tham chiếu` : 'Tham chiếu',
    };
  }
  return { target: '', isMonoTarget: false, condition: '' };
}

export function computeQuotaMetrics(usedSeconds, limitMinutes) {
  const safeUsed = Math.max(0, Number(usedSeconds) || 0);
  const numericLimit = Number(limitMinutes);
  const hasLimit = Number.isFinite(numericLimit) && numericLimit > 0;
  const limitSeconds = hasLimit ? numericLimit * 60 : 0;
  const ratio = hasLimit ? safeUsed / limitSeconds : 0;
  const percent = hasLimit ? Math.round(ratio * 100) : 0;
  const isOver = hasLimit && safeUsed > limitSeconds;
  const isWarn = hasLimit && !isOver && ratio >= WARN_RATIO_THRESHOLD;
  const excessSeconds = isOver ? safeUsed - limitSeconds : 0;
  const remainingSeconds = hasLimit && !isOver ? limitSeconds - safeUsed : 0;
  const tone = !hasLimit ? 'neutral' : isOver ? 'danger' : isWarn ? 'warn' : 'ok';

  return {
    hasLimit,
    limitSeconds,
    ratio,
    percent,
    isOver,
    isWarn,
    excessSeconds,
    remainingSeconds,
    tone,
  };
}

export function getAlertSeverityTone(severity) {
  if (severity === 'critical') return 'danger';
  if (severity === 'warning') return 'warn';
  return 'accent';
}

export function partitionChildrenByDemo(children = []) {
  const realChildren = [];
  const demoChildren = [];
  for (const child of children || []) {
    if (!child) continue;
    if (child.is_demo) demoChildren.push(child);
    else realChildren.push(child);
  }
  return { realChildren, demoChildren };
}

export function getAppLimitStatus(app, { watchedLabel = 'Cần cảnh báo' } = {}) {
  if (!app) {
    return { limitSeconds: 0, isOverLimit: false, badge: null };
  }
  const limitMinutes = Number(app.limit_minutes) || 0;
  const limitSeconds = limitMinutes > 0 ? limitMinutes * 60 : 0;
  const usedSeconds = Math.max(0, Number(app.foreground_seconds) || 0);
  const isOverLimit = limitSeconds > 0 && usedSeconds > limitSeconds;

  let badge = null;
  if (app.is_watched) {
    badge = { label: watchedLabel, tone: 'danger' };
  } else if (isOverLimit) {
    badge = { label: `Vượt ${app.limit_minutes}p`, tone: 'danger' };
  } else if (limitMinutes > 0) {
    badge = { label: `Hạn ${app.limit_minutes}p`, tone: 'neutral' };
  }

  return { limitSeconds, isOverLimit, badge };
}
