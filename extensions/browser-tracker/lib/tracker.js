export const EXTENSION_VERSION = '1.0.0';
export const AGENT_VERSION = `web-ext/${EXTENSION_VERSION}`;
export const DEFAULT_API_BASE = 'http://127.0.0.1:3000';
export const DEFAULT_TIMEZONE = 'Asia/Ho_Chi_Minh';
export const DEFAULT_IDLE_THRESHOLD_SECONDS = 60;
export const SYNC_INTERVAL_MINUTES = 5;
export const FLUSH_INTERVAL_MINUTES = 1;
export const MAX_SNAPSHOTS_PER_BATCH = 500;
export const MAX_PAYLOAD_BYTES = 48 * 1024;
export const MAX_HISTORY_DAYS = 14;
export const MAX_FOREGROUND_SECONDS = 86_400;
export const MAX_LAUNCH_COUNT = 100_000;
export const MAX_PACKAGE_NAME_LEN = 200;
export const MAX_APP_NAME_LEN = 200;
export const MAX_DEVICE_NAME_LEN = 100;
export const MAX_OS_VERSION_LEN = 60;
export const MAX_AGENT_VERSION_LEN = 40;
export const DEFAULT_HTTP_TIMEOUT_MS = 15_000;

export const PAIRING_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const PAIRING_CODE_CLEAN_RE = /^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{8}$/;
const ISO_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const IPV4_RE = /^(?:\d{1,3}\.){3}\d{1,3}$/;
const CONTROL_CHAR_RE = /[\u0000-\u001F\u007F]/;

const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);

const MULTI_PART_PUBLIC_SUFFIXES = new Set([
  'com.vn',
  'net.vn',
  'org.vn',
  'edu.vn',
  'gov.vn',
  'info.vn',
  'biz.vn',
  'name.vn',
  'pro.vn',
  'co.uk',
  'org.uk',
  'ac.uk',
  'gov.uk',
  'com.au',
  'net.au',
  'org.au',
  'edu.au',
  'co.jp',
  'ne.jp',
  'or.jp',
  'co.kr',
  'or.kr',
  'com.sg',
  'edu.sg',
  'com.cn',
  'com.hk',
  'com.tw',
  'com.br',
  'co.in',
  'co.id',
  'co.th',
  'com.my',
  'com.ph',
  'co.nz',
]);

// Subdomain-distinct web apps that should remain separated from their apex domain
export const PRESERVED_SUBDOMAIN_APPS = Object.freeze({
  'docs.google.com': 'Google Docs',
  'sheets.google.com': 'Google Sheets',
  'slides.google.com': 'Google Slides',
  'drive.google.com': 'Google Drive',
  'mail.google.com': 'Gmail',
  'meet.google.com': 'Google Meet',
  'classroom.google.com': 'Google Classroom',
  'translate.google.com': 'Google Dịch',
  'gemini.google.com': 'Gemini',
  'music.youtube.com': 'YouTube Music',
  'kids.youtube.com': 'YouTube Kids',
  'studio.youtube.com': 'YouTube Studio',
  'teams.microsoft.com': 'Microsoft Teams',
  'copilot.microsoft.com': 'Microsoft Copilot',
  'scratch.mit.edu': 'Scratch',
});

// Registrable domain -> friendly parent-facing web app name
export const CURATED_WEB_APPS = Object.freeze({
  'youtube.com': 'YouTube',
  'youtu.be': 'YouTube',
  'tiktok.com': 'TikTok',
  'facebook.com': 'Facebook',
  'fb.com': 'Facebook',
  'messenger.com': 'Messenger',
  'instagram.com': 'Instagram',
  'threads.net': 'Threads',
  'roblox.com': 'Roblox',
  'poki.com': 'Poki Games',
  'crazygames.com': 'CrazyGames',
  'friv.com': 'Friv',
  'minecraft.net': 'Minecraft',
  'steampowered.com': 'Steam',
  'netflix.com': 'Netflix',
  'spotify.com': 'Spotify',
  'zingmp3.vn': 'Zing MP3',
  'fptplay.vn': 'FPT Play',
  'vieon.vn': 'VieON',
  'disneyplus.com': 'Disney+',
  'bilibili.com': 'Bilibili',
  'wikipedia.org': 'Wikipedia',
  'duolingo.com': 'Duolingo',
  'khanacademy.org': 'Khan Academy',
  'quizlet.com': 'Quizlet',
  'vio.edu.vn': 'VioEdu',
  'olm.vn': 'OLM',
  'hocmai.vn': 'HOCMAI',
  'vietjack.com': 'VietJack',
  'loigiaihay.com': 'Lời Giải Hay',
  'azota.vn': 'Azota',
  'hoc24.vn': 'Hoc24',
  'code.org': 'Code.org',
  'chatgpt.com': 'ChatGPT',
  'openai.com': 'OpenAI',
  'claude.ai': 'Claude',
  'canva.com': 'Canva',
  'github.com': 'GitHub',
  'stackoverflow.com': 'Stack Overflow',
  'reddit.com': 'Reddit',
  'twitch.tv': 'Twitch',
  'discord.com': 'Discord',
  'zalo.me': 'Zalo Web',
  'x.com': 'X (Twitter)',
  'twitter.com': 'X (Twitter)',
  'pinterest.com': 'Pinterest',
  'telegram.org': 'Telegram Web',
  'whatsapp.com': 'WhatsApp Web',
  'zoom.us': 'Zoom',
  'google.com': 'Google',
  'google.com.vn': 'Google',
  'coccoc.com': 'Cốc Cốc',
  'bing.com': 'Bing',
  'shopee.vn': 'Shopee',
  'lazada.vn': 'Lazada',
  'tiki.vn': 'Tiki',
  'vnexpress.net': 'VnExpress',
  'tuoitre.vn': 'Tuổi Trẻ',
  'thanhnien.vn': 'Thanh Niên',
  'dantri.com.vn': 'Dân Trí',
  'vietnamnet.vn': 'VietNamNet',
  '24h.com.vn': '24h',
  'kenh14.vn': 'Kenh14',
  'tinhte.vn': 'Tinhte',
  'notion.so': 'Notion',
  'figma.com': 'Figma',
});

const MAX_FORMATTER_CACHE = 32;
const dateFormatterCache = new Map();
const utf8Encoder = new TextEncoder();

export function utf8ByteLength(text) {
  return utf8Encoder.encode(String(text)).length;
}

export function hasNullByte(value) {
  return typeof value === 'string' && value.includes('\0');
}

function truncateText(value, maxLen) {
  if (typeof value !== 'string') return '';
  return value.length <= maxLen ? value : value.slice(0, maxLen);
}

function getDateFormatter(timeZone) {
  const tz = typeof timeZone === 'string' && timeZone.trim() ? timeZone.trim() : resolveLocalTimeZone();
  let formatter = dateFormatterCache.get(tz);
  if (formatter) {
    dateFormatterCache.delete(tz);
    dateFormatterCache.set(tz, formatter);
    return formatter;
  }
  try {
    formatter = new Intl.DateTimeFormat('en-CA', {
      timeZone: tz,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    });
  } catch {
    return getDateFormatter(DEFAULT_TIMEZONE);
  }
  if (dateFormatterCache.size >= MAX_FORMATTER_CACHE) {
    const oldest = dateFormatterCache.keys().next().value;
    dateFormatterCache.delete(oldest);
  }
  dateFormatterCache.set(tz, formatter);
  return formatter;
}

export function resolveLocalTimeZone() {
  try {
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (typeof tz === 'string' && tz.length > 0) return tz;
  } catch {
    // Fallback below
  }
  return DEFAULT_TIMEZONE;
}

export function isValidDateString(dateStr) {
  if (typeof dateStr !== 'string') return false;
  const match = ISO_DATE_RE.exec(dateStr);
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

export function formatDateInTimeZone(dateInput = Date.now(), timeZone = resolveLocalTimeZone()) {
  const formatter = getDateFormatter(timeZone);
  const dt = dateInput instanceof Date ? dateInput : new Date(dateInput);
  const parts = formatter.formatToParts(dt);
  let year = '';
  let month = '';
  let day = '';
  for (const part of parts) {
    if (part.type === 'year') year = part.value;
    else if (part.type === 'month') month = part.value;
    else if (part.type === 'day') day = part.value;
  }
  return `${year}-${month}-${day}`;
}

export function shiftDateString(dateStr, deltaDays) {
  if (!isValidDateString(dateStr)) {
    throw new Error(`Ngày không hợp lệ: ${dateStr}`);
  }
  const [y, m, d] = dateStr.split('-').map(Number);
  const shifted = new Date(Date.UTC(y, m - 1, d + deltaDays));
  const yy = String(shifted.getUTCFullYear()).padStart(4, '0');
  const mm = String(shifted.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(shifted.getUTCDate()).padStart(2, '0');
  return `${yy}-${mm}-${dd}`;
}

export function normalizeApiBase(input) {
  if (typeof input !== 'string' || hasNullByte(input) || CONTROL_CHAR_RE.test(input)) {
    throw new Error('Địa chỉ máy chủ KidsGuard không hợp lệ.');
  }
  const trimmed = input.trim();
  if (!trimmed) {
    throw new Error('Vui lòng nhập địa chỉ máy chủ KidsGuard.');
  }

  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error('Địa chỉ máy chủ phải bắt đầu bằng https:// hoặc http://127.0.0.1.');
  }

  if (parsed.username || parsed.password) {
    throw new Error('Địa chỉ máy chủ không được chứa thông tin đăng nhập.');
  }
  if (parsed.search || parsed.hash) {
    throw new Error('Địa chỉ máy chủ không được chứa tham số truy vấn hoặc dấu #.');
  }

  const host = parsed.hostname.toLowerCase();
  if (!host) {
    throw new Error('Địa chỉ máy chủ thiếu tên miền hợp lệ.');
  }

  if (parsed.protocol === 'https:') {
    // Allowed for any valid hostname
  } else if (parsed.protocol === 'http:') {
    if (!LOOPBACK_HOSTS.has(host)) {
      throw new Error(
        'Kết nối http:// chỉ hỗ trợ máy chủ cục bộ (localhost hoặc 127.0.0.1). Vui lòng dùng https:// cho máy chủ từ xa.'
      );
    }
  } else {
    throw new Error('Địa chỉ máy chủ chỉ chấp nhận giao thức https:// hoặc http:// (cục bộ).');
  }

  const cleanPath = parsed.pathname.replace(/\/+$/, '');
  return `${parsed.origin}${cleanPath}`;
}

export function normalizePairingCode(rawInput) {
  if (typeof rawInput !== 'string') return '';
  return rawInput.trim().toUpperCase().replace(/[\s-]+/g, '');
}

export function formatPairingCode(rawInput) {
  const clean = normalizePairingCode(rawInput).slice(0, 8);
  if (clean.length <= 4) return clean;
  return `${clean.slice(0, 4)}-${clean.slice(4)}`;
}

export function isValidPairingCode(rawInput) {
  if (typeof rawInput !== 'string' || hasNullByte(rawInput)) return false;
  return PAIRING_CODE_CLEAN_RE.test(normalizePairingCode(rawInput));
}

function normalizeOriginKey(rawOrigin) {
  if (typeof rawOrigin !== 'string' || !rawOrigin.trim() || hasNullByte(rawOrigin)) return null;
  try {
    const parsed = new URL(rawOrigin.trim());
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    return {
      origin: parsed.origin.toLowerCase(),
      protocol: parsed.protocol,
      hostname: parsed.hostname.toLowerCase(),
      port: parsed.port || (parsed.protocol === 'https:' ? '443' : '80'),
    };
  } catch {
    return null;
  }
}

function matchesIgnoredOrigin(parsedUrl, ignoredList) {
  if (ignoredList.length === 0) return false;
  const targetOrigin = parsedUrl.origin.toLowerCase();
  const targetHost = parsedUrl.hostname.toLowerCase();
  const targetPort = parsedUrl.port || (parsedUrl.protocol === 'https:' ? '443' : '80');
  const targetIsLoopback = LOOPBACK_HOSTS.has(targetHost);

  for (const entry of ignoredList) {
    if (targetOrigin === entry.origin) return true;
    // Treat localhost / 127.0.0.1 / [::1] on identical protocol+port as the same KidsGuard server
    if (
      targetIsLoopback &&
      LOOPBACK_HOSTS.has(entry.hostname) &&
      parsedUrl.protocol === entry.protocol &&
      targetPort === entry.port
    ) {
      return true;
    }
  }
  return false;
}

export function extractRegistrableDomain(rawHostname) {
  if (typeof rawHostname !== 'string') return '';
  const hostname = rawHostname.trim().toLowerCase().replace(/\.+$/, '');
  if (!hostname) return '';

  // Keep IP literals and single-label hosts intact
  if (IPV4_RE.test(hostname) || hostname.includes(':') || !hostname.includes('.')) {
    return hostname;
  }

  const labels = hostname.split('.').filter(Boolean);
  if (labels.length <= 2) {
    return labels.join('.');
  }

  const lastTwo = `${labels[labels.length - 2]}.${labels[labels.length - 1]}`;
  if (MULTI_PART_PUBLIC_SUFFIXES.has(lastTwo)) {
    return labels.slice(-3).join('.');
  }

  return lastTwo;
}

export function normalizeTrackedUrl(rawUrl, options = {}) {
  if (typeof rawUrl !== 'string' || hasNullByte(rawUrl)) return null;
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;

  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }

  // Strictly track http(s) web pages only; ignore chrome://, edge://, brave://, about:, chrome-extension://, file://, etc.
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return null;
  }

  const hostname = parsed.hostname.toLowerCase().replace(/\.+$/, '');
  if (!hostname || hasNullByte(hostname)) {
    return null;
  }

  const ignoredInputs = [];
  if (options?.ignoreOrigin) ignoredInputs.push(options.ignoreOrigin);
  if (Array.isArray(options?.ignoreOrigins)) {
    ignoredInputs.push(...options.ignoreOrigins);
  }
  const ignoredList = ignoredInputs.map(normalizeOriginKey).filter(Boolean);
  if (matchesIgnoredOrigin(parsed, ignoredList)) {
    return null;
  }

  // Check preserved subdomain apps first (e.g. docs.google.com -> Google Docs)
  const bareHost = hostname.startsWith('www.') ? hostname.slice(4) : hostname;
  if (Object.prototype.hasOwnProperty.call(PRESERVED_SUBDOMAIN_APPS, bareHost)) {
    return {
      packageName: truncateText(`web:${bareHost}`, MAX_PACKAGE_NAME_LEN),
      appName: truncateText(PRESERVED_SUBDOMAIN_APPS[bareHost], MAX_APP_NAME_LEN),
    };
  }

  const domain = extractRegistrableDomain(hostname);
  if (!domain) return null;

  const curated = Object.prototype.hasOwnProperty.call(CURATED_WEB_APPS, domain)
    ? CURATED_WEB_APPS[domain]
    : null;

  return {
    packageName: truncateText(`web:${domain}`, MAX_PACKAGE_NAME_LEN),
    appName: truncateText(curated || domain, MAX_APP_NAME_LEN),
  };
}

export function createEmptyTrackerState() {
  return {
    daily: {},
    lastDomainKey: null,
  };
}

function ensureTrackerState(state) {
  if (!state || typeof state !== 'object') {
    return createEmptyTrackerState();
  }
  if (!state.daily || typeof state.daily !== 'object' || Array.isArray(state.daily)) {
    state.daily = {};
  }
  if (typeof state.lastDomainKey !== 'string') {
    state.lastDomainKey = null;
  }
  return state;
}

export function pauseTracking(state) {
  const target = ensureTrackerState(state);
  target.lastDomainKey = null;
  return target;
}

export function pruneTrackerHistory(
  state,
  { referenceDate, timeZone = resolveLocalTimeZone(), now = Date.now(), maxDays = MAX_HISTORY_DAYS } = {}
) {
  const target = ensureTrackerState(state);
  const keepDays = Number.isInteger(maxDays) && maxDays >= 1 ? maxDays : MAX_HISTORY_DAYS;
  const today = isValidDateString(referenceDate)
    ? referenceDate
    : formatDateInTimeZone(now, timeZone);
  const minDate = shiftDateString(today, -(keepDays - 1));

  for (const dateKey of Object.keys(target.daily)) {
    if (!isValidDateString(dateKey) || dateKey < minDate) {
      delete target.daily[dateKey];
    }
  }
  return target;
}

// Finds exact millisecond of the next local midnight strictly after cursorMs (DST-safe)
function findNextLocalMidnightMs(cursorMs, cursorDate, endMs, timeZone) {
  // No IANA timezone day exceeds 25 hours (even fall-back DST)
  let lo = cursorMs;
  let hi = Math.min(endMs, cursorMs + 26 * 60 * 60 * 1000);
  if (formatDateInTimeZone(hi, timeZone) === cursorDate) {
    hi = endMs;
  }
  while (hi - lo > 1) {
    const mid = lo + Math.floor((hi - lo) / 2);
    if (formatDateInTimeZone(mid, timeZone) === cursorDate) {
      lo = mid;
    } else {
      hi = mid;
    }
  }
  return hi;
}

function splitSegmentAcrossMidnights(startMs, endMs, timeZone) {
  const chunks = [];
  let cursor = startMs;
  // End instant is exclusive; endMs - 1 belongs to the final covered date
  const finalDate = formatDateInTimeZone(endMs - 1, timeZone);

  while (cursor < endMs) {
    const cursorDate = formatDateInTimeZone(cursor, timeZone);
    if (cursorDate === finalDate) {
      chunks.push({ date: cursorDate, durationMs: endMs - cursor });
      break;
    }
    const boundaryMs = findNextLocalMidnightMs(cursor, cursorDate, endMs, timeZone);
    const chunkEnd = Math.min(boundaryMs, endMs);
    if (chunkEnd > cursor) {
      chunks.push({ date: cursorDate, durationMs: chunkEnd - cursor });
    }
    if (chunkEnd <= cursor) break; // safety guard against impossible clock anomaly
    cursor = chunkEnd;
  }

  return chunks;
}

export function recordElapsedSegment(
  state,
  {
    url,
    startMs,
    endMs,
    timeZone = resolveLocalTimeZone(),
    ignoreOrigin = null,
    ignoreOrigins = null,
    maxHistoryDays = MAX_HISTORY_DAYS,
  } = {}
) {
  const target = ensureTrackerState(state);

  const startNum = Number(startMs);
  const endNum = Number(endMs);
  if (!Number.isFinite(startNum) || !Number.isFinite(endNum) || endNum <= startNum) {
    return target;
  }

  const normalized = normalizeTrackedUrl(url, { ignoreOrigin, ignoreOrigins });
  if (!normalized) {
    target.lastDomainKey = null;
    pruneTrackerHistory(target, { now: endNum, timeZone, maxDays: maxHistoryDays });
    return target;
  }

  const chunks = splitSegmentAcrossMidnights(startNum, endNum, timeZone);

  for (const chunk of chunks) {
    if (chunk.durationMs <= 0) continue;
    let dayMap = target.daily[chunk.date];
    if (!dayMap || typeof dayMap !== 'object') {
      dayMap = {};
      target.daily[chunk.date] = dayMap;
    }

    let entry = dayMap[normalized.packageName];
    if (!entry) {
      entry = {
        package_name: normalized.packageName,
        app_name: normalized.appName,
        foreground_seconds: 0,
        foreground_ms: 0,
        launch_count: 0,
      };
      dayMap[normalized.packageName] = entry;
    }

    const baseMs = Number.isFinite(entry.foreground_ms)
      ? entry.foreground_ms
      : Math.max(0, Number(entry.foreground_seconds) || 0) * 1000;
    const nextMs = Math.min(MAX_FOREGROUND_SECONDS * 1000, baseMs + chunk.durationMs);

    entry.app_name = normalized.appName;
    entry.foreground_ms = nextMs;
    entry.foreground_seconds = Math.min(MAX_FOREGROUND_SECONDS, Math.floor(nextMs / 1000));

    const domainKey = `${chunk.date}|${normalized.packageName}`;
    if (target.lastDomainKey !== domainKey) {
      entry.launch_count = Math.min(MAX_LAUNCH_COUNT, (Number(entry.launch_count) || 0) + 1);
      target.lastDomainKey = domainKey;
    }
  }

  pruneTrackerHistory(target, {
    referenceDate: formatDateInTimeZone(endNum, timeZone),
    maxDays: maxHistoryDays,
  });

  return target;
}

export function buildUsagePayloads(
  state,
  {
    now = new Date(),
    agentVersion = AGENT_VERSION,
    osVersion = null,
    batteryLevel = null,
    isCharging = null,
    maxBatchSize = MAX_SNAPSHOTS_PER_BATCH,
    maxBatchBytes = MAX_PAYLOAD_BYTES,
  } = {}
) {
  const target = ensureTrackerState(state);
  const reportedAtDate = now instanceof Date ? now : new Date(now);
  const reportedAtIso = Number.isFinite(reportedAtDate.getTime())
    ? reportedAtDate.toISOString()
    : new Date().toISOString();

  const batchCap =
    Number.isInteger(maxBatchSize) && maxBatchSize >= 1
      ? Math.min(MAX_SNAPSHOTS_PER_BATCH, maxBatchSize)
      : MAX_SNAPSHOTS_PER_BATCH;

  const byteCap =
    Number.isInteger(maxBatchBytes) && maxBatchBytes >= 1024
      ? Math.min(MAX_PAYLOAD_BYTES, maxBatchBytes)
      : MAX_PAYLOAD_BYTES;

  const cleanAgentVersion =
    typeof agentVersion === 'string' && !hasNullByte(agentVersion) && agentVersion.trim()
      ? truncateText(agentVersion.trim(), MAX_AGENT_VERSION_LEN)
      : AGENT_VERSION;

  const cleanOsVersion =
    typeof osVersion === 'string' && !hasNullByte(osVersion) && osVersion.trim()
      ? truncateText(osVersion.trim(), MAX_OS_VERSION_LEN)
      : null;

  const cleanBattery =
    typeof batteryLevel === 'number' && Number.isFinite(batteryLevel)
      ? Math.max(0, Math.min(100, Math.round(batteryLevel)))
      : null;

  const cleanCharging = typeof isCharging === 'boolean' ? isCharging : null;

  const snapshots = [];

  for (const [dateKey, dayMap] of Object.entries(target.daily)) {
    if (!isValidDateString(dateKey) || !dayMap || typeof dayMap !== 'object') continue;
    for (const rawEntry of Object.values(dayMap)) {
      if (!rawEntry || typeof rawEntry !== 'object') continue;
      const pkg =
        typeof rawEntry.package_name === 'string' && !hasNullByte(rawEntry.package_name)
          ? truncateText(rawEntry.package_name.trim(), MAX_PACKAGE_NAME_LEN)
          : '';
      const appName =
        typeof rawEntry.app_name === 'string' && !hasNullByte(rawEntry.app_name)
          ? truncateText(rawEntry.app_name.trim(), MAX_APP_NAME_LEN)
          : pkg;
      const rawSeconds = Number.isFinite(rawEntry.foreground_seconds)
        ? Math.floor(rawEntry.foreground_seconds)
        : Number.isFinite(rawEntry.foreground_ms)
          ? Math.floor(rawEntry.foreground_ms / 1000)
          : 0;
      const fgSeconds = Math.max(0, Math.min(MAX_FOREGROUND_SECONDS, rawSeconds));
      if (!pkg || !appName || fgSeconds <= 0) continue;

      const launches = Number.isFinite(rawEntry.launch_count)
        ? Math.max(0, Math.min(MAX_LAUNCH_COUNT, Math.floor(rawEntry.launch_count)))
        : 0;

      snapshots.push({
        date: dateKey,
        package_name: pkg,
        app_name: appName,
        foreground_seconds: fgSeconds,
        launch_count: launches,
      });
    }
  }

  // Deterministic (date ASC, package_name ASC) order prevents PG upsert deadlocks
  snapshots.sort((a, b) => {
    if (a.date !== b.date) return a.date < b.date ? -1 : 1;
    return a.package_name < b.package_name ? -1 : a.package_name > b.package_name ? 1 : 0;
  });

  const makePayload = (slice) => ({
    reported_at: reportedAtIso,
    battery_level: cleanBattery,
    is_charging: cleanCharging,
    os_version: cleanOsVersion,
    agent_version: cleanAgentVersion,
    snapshots: slice,
  });

  if (snapshots.length === 0) {
    return [makePayload([])];
  }

  // Byte-aware chunking keeps every POST /api/usage body safely <= 48 KiB AND <= 500 items
  const envelopeBytes = utf8ByteLength(JSON.stringify(makePayload([])));
  const payloads = [];
  let currentSlice = [];
  let currentBytes = envelopeBytes;

  for (const snap of snapshots) {
    const snapBytes = utf8ByteLength(JSON.stringify(snap));
    const sepBytes = currentSlice.length > 0 ? 1 : 0;
    if (
      currentSlice.length > 0 &&
      (currentSlice.length >= batchCap || currentBytes + sepBytes + snapBytes > byteCap)
    ) {
      payloads.push(makePayload(currentSlice));
      currentSlice = [];
      currentBytes = envelopeBytes;
    }
    const nextSep = currentSlice.length > 0 ? 1 : 0;
    currentSlice.push(snap);
    currentBytes += nextSep + snapBytes;
  }

  if (currentSlice.length > 0) {
    payloads.push(makePayload(currentSlice));
  }
  return payloads;
}

export function getTodaySummary(
  state,
  { now = Date.now(), timeZone = resolveLocalTimeZone(), limit = 6 } = {}
) {
  const target = ensureTrackerState(state);
  const today = formatDateInTimeZone(now, timeZone);
  const dayMap = target.daily[today] || {};

  const items = [];
  let totalSeconds = 0;

  for (const entry of Object.values(dayMap)) {
    if (!entry || typeof entry !== 'object') continue;
    const secs = Math.max(0, Math.min(MAX_FOREGROUND_SECONDS, Math.floor(entry.foreground_seconds || 0)));
    if (secs <= 0) continue;
    totalSeconds += secs;
    const pkg = String(entry.package_name || '');
    const domain = pkg.startsWith('web:') ? pkg.slice(4) : pkg;
    items.push({
      packageName: pkg,
      appName: String(entry.app_name || domain),
      domain,
      foregroundSeconds: secs,
      launchCount: Math.max(0, Math.floor(entry.launch_count || 0)),
    });
  }

  items.sort((a, b) => {
    if (b.foregroundSeconds !== a.foregroundSeconds) {
      return b.foregroundSeconds - a.foregroundSeconds;
    }
    return a.packageName < b.packageName ? -1 : 1;
  });

  const topItems = items.slice(0, Math.max(1, limit)).map((item) => ({
    ...item,
    sharePercent: totalSeconds > 0 ? Math.round((item.foregroundSeconds / totalSeconds) * 100) : 0,
  }));

  return {
    date: today,
    totalSeconds,
    siteCount: items.length,
    sites: topItems,
  };
}

export function formatDurationVi(rawSeconds) {
  const secs = Math.max(0, Math.floor(Number(rawSeconds) || 0));
  if (secs === 0) return '0 giây';
  if (secs < 60) return `${secs} giây`;
  const totalMinutes = Math.floor(secs / 60);
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  if (hours === 0) return `${minutes} phút`;
  if (minutes === 0) return `${hours} giờ`;
  return `${hours} giờ ${minutes} phút`;
}

export function detectBrowserInfo(userAgent = '', userAgentData = null, isBrave = false) {
  const ua = typeof userAgent === 'string' ? userAgent : '';
  const brands = Array.isArray(userAgentData?.brands) ? userAgentData.brands : [];
  const brandMatch = (needle) =>
    brands.find((b) => typeof b?.brand === 'string' && b.brand.toLowerCase().includes(needle));

  let browserName = 'Trình duyệt Web';
  let browserVersion = '';

  const cocCocMatch = /coc_coc_browser\/(\d+)/i.exec(ua);
  const edgeMatch = /Edg(?:A|iOS)?\/(\d+)/i.exec(ua);
  const operaMatch = /OPR\/(\d+)/i.exec(ua);
  const vivaldiMatch = /Vivaldi\/(\d+)/i.exec(ua);
  const chromeMatch = /Chrom(?:e|ium)\/(\d+)/i.exec(ua);
  const braveBrand = brandMatch('brave');
  const edgeBrand = brandMatch('microsoft edge');

  if (cocCocMatch) {
    browserName = 'Cốc Cốc';
    browserVersion = cocCocMatch[1];
  } else if (edgeMatch || edgeBrand) {
    browserName = 'Microsoft Edge';
    browserVersion = edgeMatch?.[1] || String(edgeBrand?.version || '');
  } else if (isBrave || braveBrand) {
    browserName = 'Brave';
    browserVersion = chromeMatch?.[1] || String(braveBrand?.version || '');
  } else if (operaMatch) {
    browserName = 'Opera';
    browserVersion = operaMatch[1];
  } else if (vivaldiMatch) {
    browserName = 'Vivaldi';
    browserVersion = vivaldiMatch[1];
  } else if (chromeMatch) {
    browserName = 'Google Chrome';
    browserVersion = chromeMatch[1];
  }

  const uaPlatform = typeof userAgentData?.platform === 'string' ? userAgentData.platform : '';
  let osName = 'Máy tính';
  if (/windows/i.test(uaPlatform) || /Windows NT/i.test(ua)) {
    osName = 'Windows';
  } else if (/mac/i.test(uaPlatform) || /Mac OS X/i.test(ua)) {
    osName = 'macOS';
  } else if (/chrome\s*os/i.test(uaPlatform) || /CrOS/i.test(ua)) {
    osName = 'ChromeOS';
  } else if (/linux/i.test(uaPlatform) || /Linux/i.test(ua)) {
    osName = 'Linux';
  }

  const browserLabel = browserVersion ? `${browserName} ${browserVersion}` : browserName;
  const osVersion = truncateText(`${osName} · ${browserLabel}`, MAX_OS_VERSION_LEN);
  const defaultDeviceName = truncateText(`${browserName} trên ${osName}`, MAX_DEVICE_NAME_LEN);

  return {
    browserName,
    browserVersion,
    osName,
    osVersion,
    defaultDeviceName,
  };
}

function createApiError(
  message,
  { statusCode = 0, apiCode = null, revoked = false, paused = false } = {}
) {
  const err = new Error(message);
  err.statusCode = statusCode;
  err.apiCode = apiCode;
  err.revoked = revoked;
  err.paused = paused;
  return err;
}

async function fetchJsonWithTimeout(url, init, fetchImpl, timeoutMs) {
  if (typeof fetchImpl !== 'function') {
    throw createApiError('Trình duyệt không hỗ trợ kết nối mạng.');
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetchImpl(url, {
      ...init,
      signal: controller.signal,
    });
    let data = null;
    try {
      data = await response.json();
    } catch {
      data = null;
    }
    return { response, data };
  } catch (err) {
    if (err?.name === 'AbortError') {
      throw createApiError('Hết thời gian chờ phản hồi từ máy chủ KidsGuard.');
    }
    throw createApiError('Không thể kết nối tới máy chủ KidsGuard. Vui lòng kiểm tra lại địa chỉ và mạng.');
  } finally {
    clearTimeout(timer);
  }
}

function mapPairErrorMessage(status, apiCode, serverMessage) {
  if (typeof serverMessage === 'string' && serverMessage.trim()) {
    return serverMessage.trim();
  }
  if (apiCode === 'PAIRING_CODE_EXPIRED') {
    return 'Mã ghép nối đã hết hạn. Vui lòng tạo mã mới trên KidsGuard.';
  }
  if (apiCode === 'PAIRING_CODE_USED') {
    return 'Mã ghép nối này đã được sử dụng. Vui lòng tạo mã mới.';
  }
  if (apiCode === 'INVALID_PAIRING_CODE') {
    return 'Mã ghép nối không đúng. Vui lòng kiểm tra lại 8 ký tự.';
  }
  if (status === 429) {
    return 'Bạn đã thử quá nhiều lần. Vui lòng đợi một phút rồi thử lại.';
  }
  return `Ghép nối thất bại (mã lỗi ${status}).`;
}

export async function pairBrowserDevice({
  apiBase,
  pairCode,
  deviceName,
  osVersion = null,
  agentVersion = AGENT_VERSION,
  fetchImpl = globalThis.fetch,
  timeoutMs = DEFAULT_HTTP_TIMEOUT_MS,
} = {}) {
  const normalizedBase = normalizeApiBase(apiBase);

  if (!isValidPairingCode(pairCode)) {
    throw createApiError('Mã ghép nối phải gồm đúng 8 ký tự hợp lệ (dạng XXXX-XXXX).', {
      statusCode: 400,
      apiCode: 'INVALID_PAIRING_CODE',
    });
  }
  const formattedCode = formatPairingCode(pairCode);

  if (typeof deviceName !== 'string' || hasNullByte(deviceName) || !deviceName.trim()) {
    throw createApiError('Vui lòng nhập tên thiết bị hoặc trình duyệt.', {
      statusCode: 400,
      apiCode: 'VALIDATION_ERROR',
    });
  }
  const cleanDeviceName = truncateText(deviceName.trim(), MAX_DEVICE_NAME_LEN);
  const cleanOsVersion =
    typeof osVersion === 'string' && !hasNullByte(osVersion) && osVersion.trim()
      ? truncateText(osVersion.trim(), MAX_OS_VERSION_LEN)
      : null;
  const cleanAgentVersion =
    typeof agentVersion === 'string' && !hasNullByte(agentVersion) && agentVersion.trim()
      ? truncateText(agentVersion.trim(), MAX_AGENT_VERSION_LEN)
      : AGENT_VERSION;

  const { response, data } = await fetchJsonWithTimeout(
    `${normalizedBase}/api/devices/pair`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({
        code: formattedCode,
        device_name: cleanDeviceName,
        platform: 'web',
        os_version: cleanOsVersion,
        agent_version: cleanAgentVersion,
      }),
    },
    fetchImpl,
    timeoutMs
  );

  if (!response.ok) {
    const apiCode = data?.error?.code || null;
    const msg = mapPairErrorMessage(response.status, apiCode, data?.error?.message);
    throw createApiError(msg, { statusCode: response.status, apiCode });
  }

  if (!data || typeof data.agent_token !== 'string' || !data.agent_token || !data.device?.id) {
    throw createApiError('Phản hồi từ máy chủ KidsGuard không đầy đủ.');
  }

  return {
    apiBase: normalizedBase,
    device: data.device,
    agentToken: data.agent_token,
  };
}

export async function syncUsageWithServer({
  apiBase,
  agentToken,
  state,
  now = new Date(),
  osVersion = null,
  agentVersion = AGENT_VERSION,
  fetchImpl = globalThis.fetch,
  timeoutMs = DEFAULT_HTTP_TIMEOUT_MS,
} = {}) {
  const normalizedBase = normalizeApiBase(apiBase);
  if (typeof agentToken !== 'string' || !agentToken.trim() || hasNullByte(agentToken)) {
    throw createApiError('Thiết bị chưa được ghép nối hoặc thiếu khóa xác thực.', {
      statusCode: 401,
      apiCode: 'INVALID_AGENT_TOKEN',
      revoked: true,
    });
  }

  const payloads = buildUsagePayloads(state, {
    now,
    osVersion,
    agentVersion,
  });

  let totalAccepted = 0;
  let totalIgnoredStale = 0;
  let totalAlertsCreated = 0;
  let totalSnapshotsSent = 0;
  let sourceSwitched = false;

  for (const payload of payloads) {
    const { response, data } = await fetchJsonWithTimeout(
      `${normalizedBase}/api/usage`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          Authorization: `Bearer ${agentToken}`,
        },
        body: JSON.stringify(payload),
      },
      fetchImpl,
      timeoutMs
    );

    if (!response.ok) {
      const apiCode = data?.error?.code || null;
      if (response.status === 401 || apiCode === 'INVALID_AGENT_TOKEN') {
        throw createApiError(
          'Thiết bị đã bị thu hồi từ KidsGuard. Vui lòng tạo mã mới và ghép nối lại.',
          { statusCode: 401, apiCode: 'INVALID_AGENT_TOKEN', revoked: true }
        );
      }
      if (response.status === 403 && apiCode === 'CHILD_PAUSED') {
        const pausedMsg =
          typeof data?.error?.message === 'string' && data.error.message.trim()
            ? data.error.message.trim()
            : 'Hồ sơ trẻ đang tạm dừng theo dõi trên KidsGuard. Tiện ích vẫn giữ kết nối và sẽ tự đồng bộ khi bật lại.';
        throw createApiError(pausedMsg, {
          statusCode: 403,
          apiCode: 'CHILD_PAUSED',
          revoked: false,
          paused: true,
        });
      }
      if (response.status === 429) {
        throw createApiError('Đồng bộ tạm thời bị giới hạn tần suất. Sẽ tự thử lại sau.', {
          statusCode: 429,
          apiCode,
        });
      }
      const serverMsg =
        typeof data?.error?.message === 'string' && data.error.message.trim()
          ? data.error.message.trim()
          : `Đồng bộ thất bại (mã lỗi ${response.status}).`;
      throw createApiError(serverMsg, { statusCode: response.status, apiCode });
    }

    totalSnapshotsSent += payload.snapshots.length;
    totalAccepted += Number(data?.accepted) || 0;
    totalIgnoredStale += Number(data?.ignored_stale) || 0;
    totalAlertsCreated += Number(data?.alerts_created) || 0;
    if (data?.source_switched) sourceSwitched = true;
  }

  return {
    batches: payloads.length,
    snapshotsSent: totalSnapshotsSent,
    accepted: totalAccepted,
    ignoredStale: totalIgnoredStale,
    alertsCreated: totalAlertsCreated,
    sourceSwitched,
    reportedAt: payloads[0].reported_at,
  };
}
