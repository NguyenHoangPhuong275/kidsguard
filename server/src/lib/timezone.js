const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const IANA_TIMEZONE_RE = /^[A-Za-z][A-Za-z0-9_+\-/]*$/;
const DEFAULT_TIMEZONE = 'Asia/Ho_Chi_Minh';
const MAX_FORMATTER_CACHE_SIZE = 64;
const dateFormatterCache = new Map();

function getDateFormatter(timeZone) {
  if (typeof timeZone !== 'string' || !IANA_TIMEZONE_RE.test(timeZone)) return null;
  let formatter = dateFormatterCache.get(timeZone);
  if (formatter) {
    // Refresh recency for true LRU eviction so hot zones (e.g. Asia/Ho_Chi_Minh) are never evicted by probes
    dateFormatterCache.delete(timeZone);
    dateFormatterCache.set(timeZone, formatter);
    return formatter;
  }
  try {
    formatter = new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    });
  } catch {
    return null;
  }
  if (dateFormatterCache.size >= MAX_FORMATTER_CACHE_SIZE) {
    const oldestKey = dateFormatterCache.keys().next().value;
    dateFormatterCache.delete(oldestKey);
  }
  dateFormatterCache.set(timeZone, formatter);
  return formatter;
}

function formatUtcDate(dt) {
  const yy = String(dt.getUTCFullYear()).padStart(4, '0');
  const mm = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(dt.getUTCDate()).padStart(2, '0');
  return `${yy}-${mm}-${dd}`;
}

export function isValidTimeZone(timeZone) {
  return getDateFormatter(timeZone) !== null;
}

export function isValidDateString(dateStr) {
  if (typeof dateStr !== 'string') return false;
  const match = DATE_RE.exec(dateStr);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const dt = new Date(Date.UTC(year, month - 1, day));
  return (
    dt.getUTCFullYear() === year &&
    dt.getUTCMonth() === month - 1 &&
    dt.getUTCDate() === day
  );
}

export function formatDateInTimeZone(dateInput = new Date(), timeZone = DEFAULT_TIMEZONE) {
  const formatter = getDateFormatter(timeZone) || getDateFormatter(DEFAULT_TIMEZONE);
  const date = dateInput instanceof Date ? dateInput : new Date(dateInput);
  const parts = formatter.formatToParts(date);

  let year;
  let month;
  let day;
  for (const p of parts) {
    if (p.type === 'year') year = p.value;
    else if (p.type === 'month') month = p.value;
    else if (p.type === 'day') day = p.value;
  }
  return `${year}-${month}-${day}`;
}

export function shiftDateString(dateStr, deltaDays) {
  if (!isValidDateString(dateStr)) {
    throw new Error(`Invalid date string: ${dateStr}`);
  }
  const [y, m, d] = dateStr.split('-').map(Number);
  return formatUtcDate(new Date(Date.UTC(y, m - 1, d + deltaDays)));
}

// ISO weekday: 1 = Monday ... 7 = Sunday
export function getIsoWeekdayForDateString(dateStr) {
  if (!isValidDateString(dateStr)) {
    throw new Error(`Invalid date string: ${dateStr}`);
  }
  const [y, m, d] = dateStr.split('-').map(Number);
  const day = new Date(Date.UTC(y, m - 1, d)).getUTCDay(); // 0=Sun..6=Sat
  return day === 0 ? 7 : day;
}

export function diffDaysInclusive(fromDateStr, toDateStr) {
  if (!isValidDateString(fromDateStr) || !isValidDateString(toDateStr)) {
    throw new Error('Invalid date range');
  }
  const [fy, fm, fd] = fromDateStr.split('-').map(Number);
  const [ty, tm, td] = toDateStr.split('-').map(Number);
  const fromMs = Date.UTC(fy, fm - 1, fd);
  const toMs = Date.UTC(ty, tm - 1, td);
  return Math.floor((toMs - fromMs) / 86_400_000) + 1;
}

export function buildDateSeries(fromDateStr, toDateStr) {
  const count = diffDaysInclusive(fromDateStr, toDateStr);
  if (count <= 0) return [];
  const [y, m, d] = fromDateStr.split('-').map(Number);
  const dates = new Array(count);
  for (let i = 0; i < count; i += 1) {
    dates[i] = formatUtcDate(new Date(Date.UTC(y, m - 1, d + i)));
  }
  return dates;
}
