import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  formatDateInTimeZone,
  isValidDateString,
  isValidTimeZone,
} from '../lib/timezone.js';
import { hasNullByte } from '../lib/validation.js';
import {
  DEFAULT_API_URL,
  DEFAULT_TIMEZONE,
  MAX_APP_NAME_LEN,
  MAX_DEVICE_NAME_LEN,
  MAX_FOREGROUND_SECONDS,
  MAX_LAUNCH_COUNT,
  MAX_OS_VERSION_LEN,
  MAX_PACKAGE_NAME_LEN,
  MAX_PAYLOAD_BYTES,
  REPO_ROOT,
  buildUsagePayload,
  checkAgentToken,
  checkServerHealth,
  formatBatteryVi,
  formatMinutesVi,
  loadTokenFile,
  normalizeApiBase,
  normalizePairCode,
  normalizeSnapshots,
  pairWithServer,
  pushUsageBatches,
  readTokenFileOptional,
  resolveCliArgv,
  sanitizeText,
  saveTokenFile,
  sleepAbortable,
} from './lib/bridge-client.js';

export { REPO_ROOT, DEFAULT_API_URL, DEFAULT_TIMEZONE, MAX_PAYLOAD_BYTES };
export const DEFAULT_TOKEN_FILE = path.join(REPO_ROOT, '.local-ios-agent-token.json');
export const AGENT_VERSION = 'ios-bridge/1.0.0';
export const PLATFORM = 'ios';

const IDEVICE_TIMEOUT_MS = 10_000;
const DURATION_COLON_HMS_RE = /^(\d+):(\d{1,2}):(\d{1,2})(?:\.(\d+))?$/;
const DURATION_COLON_MS_RE = /^(\d+):(\d{1,2})(?:\.(\d+))?$/;
const DURATION_UNIT_TOKEN_RE =
  /(\d+(?:[.,]\d+)?)\s*(hours?|hrs?|h|giờ|gio|g|minutes?|mins?|m|phút|phut|p|seconds?|secs?|s|giây|giay)\b/giu;

const MONTH_ABBR_MAP = Object.freeze({
  jan: '01',
  feb: '02',
  mar: '03',
  apr: '04',
  may: '05',
  jun: '06',
  jul: '07',
  aug: '08',
  sep: '09',
  oct: '10',
  nov: '11',
  dec: '12',
});

export const IOS_APP_NAMES = Object.freeze({
  // Video & Streaming
  'com.google.ios.youtube': 'YouTube',
  'com.google.ios.youtubekids': 'YouTube Kids',
  'com.google.ios.youtubemusic': 'YouTube Music',
  'com.zhiliaoapp.musically': 'TikTok',
  'com.ss.iphone.ugc.Ame': 'TikTok',
  'com.netflix.Netflix': 'Netflix',
  'com.spotify.client': 'Spotify',
  'com.zing.mp3': 'Zing MP3',
  'com.apple.TV': 'Apple TV',
  'com.apple.Music': 'Apple Music',
  'com.apple.podcasts': 'Podcasts',
  'tv.twitch': 'Twitch',

  // Browsers
  'com.apple.mobilesafari': 'Safari',
  'com.google.chrome.ios': 'Chrome',
  'org.mozilla.ios.Firefox': 'Firefox',
  'com.microsoft.msedge': 'Microsoft Edge',
  'com.brave.ios.browser': 'Brave',
  'com.coccoc.browser': 'Cốc Cốc',

  // Social & Messaging
  'com.facebook.Facebook': 'Facebook',
  'com.facebook.Messenger': 'Messenger',
  'com.burbn.instagram': 'Instagram',
  'com.burbn.barcelona': 'Threads',
  'com.atebits.Tweetie2': 'X',
  'com.vn.zalo': 'Zalo',
  'vn.com.vng.zalo': 'Zalo',
  'ph.telegra.Telegraph': 'Telegram',
  'net.whatsapp.WhatsApp': 'WhatsApp',
  'com.hammerandchisel.discord': 'Discord',
  'com.toyopagroup.picaboo': 'Snapchat',
  'com.reddit.Reddit': 'Reddit',
  'pinterest': 'Pinterest',
  'com.apple.MobileSMS': 'Messages',
  'com.apple.facetime': 'FaceTime',
  'com.apple.mobilemail': 'Mail',

  // Games
  'com.roblox.robloxmobile': 'Roblox',
  'com.mojang.minecraftpe': 'Minecraft',
  'com.garena.game.kgvn': 'Liên Quân Mobile',
  'com.dts.freefireth': 'Free Fire',
  'com.vng.pubgmobile': 'PUBG Mobile',
  'com.tencent.ig': 'PUBG Mobile',
  'com.miHoYo.GenshinImpact': 'Genshin Impact',
  'com.HoYoverse.hkrpgoversea': 'Honkai: Star Rail',
  'com.supercell.laser': 'Brawl Stars',
  'com.supercell.magic': 'Clash of Clans',
  'com.supercell.scroll': 'Clash Royale',
  'com.kiloo.subwaysurfers': 'Subway Surfers',
  'com.innersloth.amongus': 'Among Us',

  // Education, Creativity & Daily
  'com.duolingo.DuolingoMobile': 'Duolingo',
  'org.khanacademy.Khan-Academy': 'Khan Academy',
  'org.khanacademy.Khan-Academy-Kids': 'Khan Academy Kids',
  'us.zoom.videomeetings': 'Zoom',
  'com.microsoft.skype.teams': 'Microsoft Teams',
  'com.google.meetings': 'Google Meet',
  'com.google.Classroom': 'Google Classroom',
  'com.openai.chat': 'ChatGPT',
  'com.lemon.lvoverseas': 'CapCut',
  'com.canva.CanvaEditor': 'Canva',
  'com.apple.mobilenotes': 'Notes',
  'com.apple.iBooks': 'Apple Books',
  'com.apple.Photos': 'Photos',
  'com.apple.camera': 'Camera',
  'com.shopee.vn': 'Shopee',
  'com.grabtaxi.iphone': 'Grab',
  'com.mservice.com.vn.MoMoTransfer': 'MoMo',
});

const IOS_APP_NAMES_LOWER = new Map(
  Object.entries(IOS_APP_NAMES).map(([bundleId, name]) => [
    bundleId.toLowerCase(),
    { canonicalId: bundleId, name },
  ])
);

const IOS_DISPLAY_NAME_TO_BUNDLE = new Map([
  ['youtube', 'com.google.ios.youtube'],
  ['youtube kids', 'com.google.ios.youtubekids'],
  ['youtube music', 'com.google.ios.youtubemusic'],
  ['tiktok', 'com.zhiliaoapp.musically'],
  ['safari', 'com.apple.mobilesafari'],
  ['chrome', 'com.google.chrome.ios'],
  ['google chrome', 'com.google.chrome.ios'],
  ['firefox', 'org.mozilla.ios.Firefox'],
  ['microsoft edge', 'com.microsoft.msedge'],
  ['edge', 'com.microsoft.msedge'],
  ['roblox', 'com.roblox.robloxmobile'],
  ['minecraft', 'com.mojang.minecraftpe'],
  ['facebook', 'com.facebook.Facebook'],
  ['messenger', 'com.facebook.Messenger'],
  ['instagram', 'com.burbn.instagram'],
  ['threads', 'com.burbn.barcelona'],
  ['x', 'com.atebits.Tweetie2'],
  ['twitter', 'com.atebits.Tweetie2'],
  ['x (twitter)', 'com.atebits.Tweetie2'],
  ['zalo', 'com.vn.zalo'],
  ['telegram', 'ph.telegra.Telegraph'],
  ['whatsapp', 'net.whatsapp.WhatsApp'],
  ['discord', 'com.hammerandchisel.discord'],
  ['snapchat', 'com.toyopagroup.picaboo'],
  ['reddit', 'com.reddit.Reddit'],
  ['netflix', 'com.netflix.Netflix'],
  ['spotify', 'com.spotify.client'],
  ['duolingo', 'com.duolingo.DuolingoMobile'],
  ['khan academy', 'org.khanacademy.Khan-Academy'],
  ['zoom', 'us.zoom.videomeetings'],
  ['microsoft teams', 'com.microsoft.skype.teams'],
  ['google meet', 'com.google.meetings'],
  ['google classroom', 'com.google.Classroom'],
  ['chatgpt', 'com.openai.chat'],
  ['capcut', 'com.lemon.lvoverseas'],
  ['canva', 'com.canva.CanvaEditor'],
  ['liên quân mobile', 'com.garena.game.kgvn'],
  ['free fire', 'com.dts.freefireth'],
  ['pubg mobile', 'com.vng.pubgmobile'],
  ['genshin impact', 'com.miHoYo.GenshinImpact'],
  ['messages', 'com.apple.MobileSMS'],
  ['tin nhắn', 'com.apple.MobileSMS'],
  ['facetime', 'com.apple.facetime'],
  ['notes', 'com.apple.mobilenotes'],
  ['ghi chú', 'com.apple.mobilenotes'],
  ['apple music', 'com.apple.Music'],
  ['apple tv', 'com.apple.TV'],
  ['shopee', 'com.shopee.vn'],
  ['grab', 'com.grabtaxi.iphone'],
  ['momo', 'com.mservice.com.vn.MoMoTransfer'],
]);

const IOS_SYSTEM_BUNDLES = new Set([
  'com.apple.springboard',
  'com.apple.preferences',
  'com.apple.purplebuddy',
  'com.apple.loginui',
  'com.apple.siri',
  'com.apple.spotlight',
  'com.apple.appstore',
  'com.apple.mobilephone',
  'com.apple.in-call-service',
  'com.apple.lockscreen',
  'com.apple.mobilesms.compose',
  'com.apple.mobileslideshow.photopicker',
]);

const IOS_SYSTEM_BUNDLE_PATTERNS = [
  /^com\.apple\.(?:daemons|xpc|webkit|coreservices|security|cloudkit|springboard)\./,
  /\.extension$/,
  /\.widget$/,
];

const GENERIC_TAIL_SEGMENTS = new Set(['ios', 'iphone', 'ipad', 'mobile', 'app', 'client', 'main']);
const GENERIC_PREFIX_TLDS = new Set(['com', 'org', 'net', 'io', 'vn', 'ph', 'us', 'tv']);

function formatFallbackTitle(raw) {
  const spaced = raw
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .replace(/[_.-]+/g, ' ')
    .trim();
  if (!spaced) return '';
  return spaced
    .split(/\s+/)
    .map((w) => (w.length > 0 ? w[0].toUpperCase() + w.slice(1) : ''))
    .join(' ');
}

function slugifyIosName(raw) {
  const folded = sanitizeText(raw, 120)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/gi, 'd')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return folded || 'unknown';
}

export function isIosSystemBundle(bundleId) {
  if (typeof bundleId !== 'string') return true;
  const lower = sanitizeText(bundleId, MAX_PACKAGE_NAME_LEN).toLowerCase();
  if (!lower) return true;
  if (IOS_APP_NAMES_LOWER.has(lower)) return false;
  if (IOS_SYSTEM_BUNDLES.has(lower)) return true;
  return IOS_SYSTEM_BUNDLE_PATTERNS.some((re) => re.test(lower));
}

export function normalizeIosAppEntry(rawBundleId, rawAppName = null) {
  const cleanBundle = sanitizeText(rawBundleId, MAX_PACKAGE_NAME_LEN);
  const cleanName = sanitizeText(rawAppName, MAX_APP_NAME_LEN);

  if (cleanBundle) {
    const byBundle = IOS_APP_NAMES_LOWER.get(cleanBundle.toLowerCase());
    if (byBundle) {
      return { package_name: byBundle.canonicalId, app_name: byBundle.name };
    }
    // Sometimes Shortcuts passes a display name into the bundle column
    const byName = IOS_DISPLAY_NAME_TO_BUNDLE.get(cleanBundle.toLowerCase());
    if (byName && !cleanBundle.includes('.')) {
      const mapped = IOS_APP_NAMES_LOWER.get(byName.toLowerCase());
      return {
        package_name: byName,
        app_name: mapped ? mapped.name : cleanName || cleanBundle,
      };
    }

    const segments = cleanBundle.split('.').filter(Boolean);
    let chosen = segments[segments.length - 1] || cleanBundle;
    if (segments.length >= 2) {
      let idx = segments.length - 1;
      while (
        idx > 0 &&
        GENERIC_TAIL_SEGMENTS.has(segments[idx].toLowerCase()) &&
        !GENERIC_PREFIX_TLDS.has(segments[idx - 1].toLowerCase())
      ) {
        idx -= 1;
      }
      chosen = segments[idx];
    }
    return {
      package_name: cleanBundle,
      app_name: cleanName || sanitizeText(formatFallbackTitle(chosen) || cleanBundle, MAX_APP_NAME_LEN),
    };
  }

  if (cleanName) {
    const knownBundle = IOS_DISPLAY_NAME_TO_BUNDLE.get(cleanName.toLowerCase());
    if (knownBundle) {
      const mapped = IOS_APP_NAMES_LOWER.get(knownBundle.toLowerCase());
      return {
        package_name: knownBundle,
        app_name: mapped ? mapped.name : cleanName,
      };
    }
    return {
      package_name: sanitizeText(`ios.app.${slugifyIosName(cleanName)}`, MAX_PACKAGE_NAME_LEN),
      app_name: cleanName,
    };
  }

  return null;
}

// ============================================================================
// Optional USB Detection via ideviceinfo (libimobiledevice)
// ============================================================================

function runIdeviceInfo(args, { execFileImpl = execFile, timeoutMs = IDEVICE_TIMEOUT_MS } = {}) {
  return new Promise((resolve, reject) => {
    execFileImpl(
      'ideviceinfo',
      [...args],
      {
        encoding: 'utf8',
        timeout: timeoutMs,
        windowsHide: true,
      },
      (err, stdout, stderr) => {
        if (err) {
          err.stderrText = typeof stderr === 'string' ? stderr : String(stderr || '');
          reject(err);
          return;
        }
        resolve(typeof stdout === 'string' ? stdout : String(stdout || ''));
      }
    );
  });
}

function parseKeyValueLines(stdout) {
  const map = new Map();
  if (typeof stdout !== 'string' || !stdout.trim()) return map;
  for (const rawLine of stdout.split(/\r?\n/)) {
    const idx = rawLine.indexOf(':');
    if (idx <= 0) continue;
    const key = rawLine.slice(0, idx).trim();
    const val = sanitizeText(rawLine.slice(idx + 1), 160);
    if (key) map.set(key, val);
  }
  return map;
}

export function formatIosOsVersion(productVersion, productType = '') {
  const ver = sanitizeText(productVersion, MAX_OS_VERSION_LEN);
  if (!ver) return null;
  if (/^(?:ios|ipados)\b/i.test(ver)) return ver;
  const prefix = /^ipad/i.test(sanitizeText(productType, 40)) ? 'iPadOS' : 'iOS';
  return sanitizeText(`${prefix} ${ver}`, MAX_OS_VERSION_LEN);
}

export function parseIdeviceInfo(stdout) {
  const fields = parseKeyValueLines(stdout);
  const deviceName = sanitizeText(fields.get('DeviceName') || '', MAX_DEVICE_NAME_LEN) || null;
  const productType = sanitizeText(fields.get('ProductType') || '', 60) || null;
  const productVersion = sanitizeText(fields.get('ProductVersion') || '', 40) || null;
  const rawTz = sanitizeText(fields.get('TimeZone') || '', 64);

  const fallbackName = productType
    ? sanitizeText(
        /^ipad/i.test(productType) ? `iPad (${productType})` : `iPhone (${productType})`,
        MAX_DEVICE_NAME_LEN
      )
    : null;

  return {
    deviceName: deviceName || fallbackName,
    productType,
    productVersion,
    osVersion: formatIosOsVersion(productVersion, productType || ''),
    timeZone: isValidTimeZone(rawTz) ? rawTz : null,
  };
}

export function parseIdeviceBattery(stdout) {
  const fields = parseKeyValueLines(stdout);
  const rawCap = fields.get('BatteryCurrentCapacity');
  const rawCharging = fields.get('BatteryIsCharging');

  let battery_level = null;
  if (rawCap !== undefined && /^-?\d+$/.test(rawCap)) {
    const n = Number.parseInt(rawCap, 10);
    if (n >= 0) {
      battery_level = Math.max(0, Math.min(100, n));
    }
  }

  let is_charging = null;
  if (typeof rawCharging === 'string') {
    const lower = rawCharging.toLowerCase();
    if (lower === 'true' || lower === '1' || lower === 'yes') {
      is_charging = true;
    } else if (lower === 'false' || lower === '0' || lower === 'no') {
      is_charging = false;
    }
  }

  return { battery_level, is_charging };
}

export async function detectIosUsbDevice({ execFileImpl = execFile } = {}) {
  try {
    const infoOut = await runIdeviceInfo([], { execFileImpl });
    const parsedInfo = parseIdeviceInfo(infoOut);
    let battery = { battery_level: null, is_charging: null };
    try {
      const battOut = await runIdeviceInfo(['-q', 'com.apple.mobile.battery'], { execFileImpl });
      battery = parseIdeviceBattery(battOut);
    } catch {
      battery = { battery_level: null, is_charging: null };
    }
    return {
      available: true,
      reason: null,
      message: null,
      ...parsedInfo,
      battery,
    };
  } catch (err) {
    if (err?.code === 'ENOENT') {
      return {
        available: false,
        reason: 'missing_binary',
        message:
          'Không tìm thấy "ideviceinfo" (libimobiledevice) — bỏ qua đọc USB, tiếp tục bằng tệp nhập hoặc tham số --device-name/--os-version.',
        deviceName: null,
        productType: null,
        productVersion: null,
        osVersion: null,
        timeZone: null,
        battery: { battery_level: null, is_charging: null },
      };
    }
    const detail = sanitizeText(err?.stderrText || err?.message || '', 200);
    return {
      available: false,
      reason: 'no_device',
      message: `Không phát hiện thiết bị iOS qua USB (${detail || 'chưa cắm cáp hoặc chưa nhấn Tin cậy'}) — tiếp tục với dữ liệu nhập/tham số thủ công.`,
      deviceName: null,
      productType: null,
      productVersion: null,
      osVersion: null,
      timeZone: null,
      battery: { battery_level: null, is_charging: null },
    };
  }
}

// ============================================================================
// Flexible Date & Duration Parsing
// ============================================================================

export function parseIosDate(raw, timeZone = DEFAULT_TIMEZONE, fallbackDate = null) {
  if (typeof raw !== 'string') return fallbackDate;
  const token = raw.trim();
  if (!token) return fallbackDate;

  // ISO timestamp with explicit Z or offset
  const isoMatch =
    /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2}))/i.exec(token);
  if (isoMatch) {
    const dt = new Date(isoMatch[1]);
    if (!Number.isNaN(dt.getTime())) {
      return formatDateInTimeZone(dt, timeZone);
    }
  }

  // YYYY-MM-DD or YYYY/MM/DD
  const ymdMatch = /^(\d{4})[-/](\d{2})[-/](\d{2})\b/.exec(token);
  if (ymdMatch) {
    const candidate = `${ymdMatch[1]}-${ymdMatch[2]}-${ymdMatch[3]}`;
    if (isValidDateString(candidate)) return candidate;
  }

  // DD/MM/YYYY or MM/DD/YYYY
  const slashMatch = /^(\d{1,2})\/(\d{1,2})\/(\d{4})\b/.exec(token);
  if (slashMatch) {
    const first = Number.parseInt(slashMatch[1], 10);
    const second = Number.parseInt(slashMatch[2], 10);
    const year = slashMatch[3];
    if (first > 12 && second >= 1 && second <= 12) {
      const candidate = `${year}-${String(second).padStart(2, '0')}-${String(first).padStart(2, '0')}`;
      if (isValidDateString(candidate)) return candidate;
    }
    const candidate = `${year}-${String(first).padStart(2, '0')}-${String(second).padStart(2, '0')}`;
    if (isValidDateString(candidate)) return candidate;
  }

  // Named month e.g. "Dec 20, 2026"
  const namedMonthMatch = /^([A-Za-z]{3})[a-z]*\s+(\d{1,2}),\s*(\d{4})\b/.exec(token);
  if (namedMonthMatch) {
    const mm = MONTH_ABBR_MAP[namedMonthMatch[1].toLowerCase()];
    if (mm) {
      const candidate = `${namedMonthMatch[3]}-${mm}-${namedMonthMatch[2].padStart(2, '0')}`;
      if (isValidDateString(candidate)) return candidate;
    }
  }

  return fallbackDate;
}

export function parseFlexibleDurationSeconds(raw, { unit = 'auto' } = {}) {
  if (typeof raw === 'number') {
    if (!Number.isFinite(raw) || raw < 0) return null;
    const secs = unit === 'minutes' ? Math.round(raw * 60) : Math.round(raw);
    return Math.max(0, Math.min(MAX_FOREGROUND_SECONDS, secs));
  }
  if (typeof raw !== 'string') return null;

  const text = raw.replace(/\0/g, '').trim();
  if (!text) return null;

  if (/^\d+(?:[.,]\d+)?$/.test(text)) {
    const num = Number.parseFloat(text.replace(',', '.'));
    if (!Number.isFinite(num) || num < 0) return null;
    const secs = unit === 'minutes' ? Math.round(num * 60) : Math.round(num);
    return Math.max(0, Math.min(MAX_FOREGROUND_SECONDS, secs));
  }

  const hmsMatch = DURATION_COLON_HMS_RE.exec(text);
  if (hmsMatch) {
    const h = Number.parseInt(hmsMatch[1], 10);
    const m = Number.parseInt(hmsMatch[2], 10);
    const s = Number.parseInt(hmsMatch[3], 10);
    const frac = hmsMatch[4] ? Number(`0.${hmsMatch[4]}`) : 0;
    return Math.max(0, Math.min(MAX_FOREGROUND_SECONDS, Math.round(h * 3600 + m * 60 + s + frac)));
  }

  const msMatch = DURATION_COLON_MS_RE.exec(text);
  if (msMatch) {
    const m = Number.parseInt(msMatch[1], 10);
    const s = Number.parseInt(msMatch[2], 10);
    const frac = msMatch[3] ? Number(`0.${msMatch[3]}`) : 0;
    return Math.max(0, Math.min(MAX_FOREGROUND_SECONDS, Math.round(m * 60 + s + frac)));
  }

  let totalSeconds = 0;
  let matchedAny = false;
  DURATION_UNIT_TOKEN_RE.lastIndex = 0;
  let m = DURATION_UNIT_TOKEN_RE.exec(text);
  while (m !== null) {
    matchedAny = true;
    const val = Number.parseFloat(m[1].replace(',', '.'));
    const u = m[2].toLowerCase();
    if (/^(?:hours?|hrs?|h|giờ|gio|g)$/.test(u)) {
      totalSeconds += val * 3600;
    } else if (/^(?:minutes?|mins?|m|phút|phut|p)$/.test(u)) {
      totalSeconds += val * 60;
    } else {
      totalSeconds += val;
    }
    m = DURATION_UNIT_TOKEN_RE.exec(text);
  }

  if (matchedAny) {
    return Math.max(0, Math.min(MAX_FOREGROUND_SECONDS, Math.round(totalSeconds)));
  }

  return null;
}

function parseFlexibleBoolean(raw) {
  if (typeof raw === 'boolean') return raw;
  if (typeof raw === 'number') return raw === 1 ? true : raw === 0 ? false : null;
  if (typeof raw === 'string') {
    const lower = raw.trim().toLowerCase();
    if (['true', '1', 'yes', 'y', 'charging', 'đang sạc'].includes(lower)) return true;
    if (['false', '0', 'no', 'n', 'discharging', 'không sạc'].includes(lower)) return false;
  }
  return null;
}

function parseFlexibleBatteryLevel(raw) {
  if (raw === undefined || raw === null || raw === '') return null;
  const cleaned = typeof raw === 'string' ? raw.replace(/%/g, '').trim() : raw;
  const num = Number(cleaned);
  if (!Number.isFinite(num) || num < 0) return null;
  if (num > 0 && num < 1) {
    return Math.max(0, Math.min(100, Math.round(num * 100)));
  }
  return Math.max(0, Math.min(100, Math.round(num)));
}

// ============================================================================
// Apple Shortcuts JSON & Screen Time CSV Importers
// ============================================================================

export function parseIosShortcutsJson(
  rawInput,
  { timeZone = DEFAULT_TIMEZONE, now = new Date(), includeSystem = false } = {}
) {
  let parsed;
  if (typeof rawInput === 'string') {
    try {
      parsed = JSON.parse(rawInput);
    } catch {
      throw new Error('Tệp --import không phải JSON hợp lệ.');
    }
  } else {
    parsed = rawInput;
  }

  if (!parsed || typeof parsed !== 'object') {
    throw new Error('Dữ liệu Apple Shortcuts JSON phải là object hoặc mảng.');
  }

  const resolvedTz = isValidTimeZone(timeZone) ? timeZone : DEFAULT_TIMEZONE;
  const nowDate = now instanceof Date ? now : new Date(now);
  const todayStr = formatDateInTimeZone(
    Number.isNaN(nowDate.getTime()) ? new Date() : nowDate,
    resolvedTz
  );

  const isArrayRoot = Array.isArray(parsed);
  const topDate = !isArrayRoot
    ? parseIosDate(parsed.date ?? parsed.reported_at, resolvedTz, todayStr)
    : todayStr;

  let rawEntries;
  if (isArrayRoot) {
    rawEntries = parsed;
  } else if (Array.isArray(parsed.snapshots)) {
    rawEntries = parsed.snapshots;
  } else if (Array.isArray(parsed.apps)) {
    rawEntries = parsed.apps;
  } else if (Array.isArray(parsed.items)) {
    rawEntries = parsed.items;
  } else if (Array.isArray(parsed.entries)) {
    rawEntries = parsed.entries;
  } else {
    throw new Error(
      'JSON Apple Shortcuts phải là mảng hoặc chứa một trong các trường: "snapshots", "apps", "items", "entries".'
    );
  }

  const extracted = [];
  for (const item of rawEntries) {
    if (!item || typeof item !== 'object') continue;
    const dateStr = parseIosDate(item.date ?? item.day ?? item.timestamp, resolvedTz, topDate);
    if (!isValidDateString(dateStr)) continue;

    const normalizedApp = normalizeIosAppEntry(
      item.package_name ?? item.bundle_id ?? item.bundleId ?? item.bundle ?? '',
      item.app_name ?? item.appName ?? item.app ?? item.name ?? ''
    );
    if (!normalizedApp) continue;
    if (!includeSystem && isIosSystemBundle(normalizedApp.package_name)) continue;

    let fgSeconds = null;
    if (item.foreground_seconds !== undefined) {
      fgSeconds = parseFlexibleDurationSeconds(item.foreground_seconds, { unit: 'seconds' });
    } else if (item.duration_seconds !== undefined) {
      fgSeconds = parseFlexibleDurationSeconds(item.duration_seconds, { unit: 'seconds' });
    } else if (item.seconds !== undefined) {
      fgSeconds = parseFlexibleDurationSeconds(item.seconds, { unit: 'seconds' });
    } else if (item.minutes !== undefined) {
      fgSeconds = parseFlexibleDurationSeconds(item.minutes, { unit: 'minutes' });
    } else if (item.duration_minutes !== undefined) {
      fgSeconds = parseFlexibleDurationSeconds(item.duration_minutes, { unit: 'minutes' });
    } else if (item.duration !== undefined) {
      fgSeconds = parseFlexibleDurationSeconds(item.duration, { unit: 'auto' });
    } else if (item.usage !== undefined) {
      fgSeconds = parseFlexibleDurationSeconds(item.usage, { unit: 'auto' });
    }

    if (fgSeconds === null) continue;

    const rawLaunch = item.launch_count ?? item.launches ?? item.opens ?? item.pickups ?? 0;
    const launchNum = Number(rawLaunch);
    const launchCount = Number.isFinite(launchNum)
      ? Math.max(0, Math.min(MAX_LAUNCH_COUNT, Math.round(launchNum)))
      : 0;

    extracted.push({
      date: dateStr,
      package_name: normalizedApp.package_name,
      app_name: normalizedApp.app_name,
      foreground_seconds: fgSeconds,
      launch_count: launchCount,
    });
  }

  const snapshots = normalizeSnapshots(extracted);
  const metadata = {
    deviceName:
      !isArrayRoot && typeof (parsed.device_name ?? parsed.deviceName) === 'string'
        ? sanitizeText(parsed.device_name ?? parsed.deviceName, MAX_DEVICE_NAME_LEN) || null
        : null,
    osVersion:
      !isArrayRoot && typeof (parsed.os_version ?? parsed.osVersion) === 'string'
        ? formatIosOsVersion(parsed.os_version ?? parsed.osVersion)
        : null,
    battery: {
      battery_level: !isArrayRoot
        ? parseFlexibleBatteryLevel(parsed.battery_level ?? parsed.batteryLevel ?? parsed.battery)
        : null,
      is_charging: !isArrayRoot
        ? parseFlexibleBoolean(parsed.is_charging ?? parsed.isCharging ?? parsed.charging)
        : null,
    },
  };

  return { snapshots, metadata };
}

export function parseCsvRows(csvText) {
  if (typeof csvText !== 'string') return [];
  const text = csvText.replace(/^\uFEFF/, '');
  if (!text.trim()) return [];

  // Auto-detect semicolon delimiter if header has ';' and no ','
  const firstLineEnd = text.search(/\r?\n/);
  const headerLine = firstLineEnd >= 0 ? text.slice(0, firstLineEnd) : text;
  const delimiter = headerLine.includes(';') && !headerLine.includes(',') ? ';' : ',';

  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === delimiter) {
      row.push(field);
      field = '';
    } else if (ch === '\r') {
      if (text[i + 1] === '\n') i += 1;
      row.push(field);
      field = '';
      if (row.some((cell) => cell.trim() !== '')) {
        rows.push(row);
      }
      row = [];
    } else if (ch === '\n') {
      row.push(field);
      field = '';
      if (row.some((cell) => cell.trim() !== '')) {
        rows.push(row);
      }
      row = [];
    } else {
      field += ch;
    }
  }

  row.push(field);
  if (row.some((cell) => cell.trim() !== '')) {
    rows.push(row);
  }
  return rows;
}

function normalizeCsvHeader(raw) {
  return sanitizeText(raw, 60)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/gi, 'd')
    .toLowerCase()
    .replace(/[\s-]+/g, '_');
}

export function parseIosScreenTimeCsv(
  csvText,
  { timeZone = DEFAULT_TIMEZONE, now = new Date(), includeSystem = false } = {}
) {
  const rows = parseCsvRows(csvText);
  if (rows.length < 2) {
    throw new Error('Tệp CSV Screen Time trống hoặc thiếu dòng dữ liệu.');
  }

  const headers = rows[0].map(normalizeCsvHeader);
  const findCol = (aliases) => headers.findIndex((h) => aliases.includes(h));

  const dateCol = findCol(['date', 'day', 'ngay', 'timestamp']);
  const bundleCol = findCol(['package_name', 'bundle_id', 'bundle', 'package', 'app_id', 'id']);
  const appCol = findCol(['app_name', 'app', 'application', 'name', 'ung_dung', 'ten_ung_dung']);
  const secondsCol = findCol([
    'foreground_seconds',
    'seconds',
    'duration_seconds',
    'time_seconds',
    'giay',
  ]);
  const minutesCol = findCol(['minutes', 'duration_minutes', 'foreground_minutes', 'phut']);
  const durationCol = findCol(['duration', 'usage', 'screen_time', 'time', 'thoi_luong']);
  const launchCol = findCol([
    'launch_count',
    'launches',
    'opens',
    'pickups',
    'count',
    'so_lan_mo',
  ]);

  if (bundleCol < 0 && appCol < 0) {
    throw new Error(
      'CSV thiếu cột nhận diện ứng dụng (cần cột "package_name", "bundle_id", "app_name" hoặc "app").'
    );
  }
  if (secondsCol < 0 && minutesCol < 0 && durationCol < 0) {
    throw new Error(
      'CSV thiếu cột thời lượng (cần cột "foreground_seconds", "minutes" hoặc "duration").'
    );
  }

  const resolvedTz = isValidTimeZone(timeZone) ? timeZone : DEFAULT_TIMEZONE;
  const nowDate = now instanceof Date ? now : new Date(now);
  const todayStr = formatDateInTimeZone(
    Number.isNaN(nowDate.getTime()) ? new Date() : nowDate,
    resolvedTz
  );

  const extracted = [];
  for (let i = 1; i < rows.length; i += 1) {
    const r = rows[i];
    const dateStr = dateCol >= 0 ? parseIosDate(r[dateCol], resolvedTz, todayStr) : todayStr;
    if (!isValidDateString(dateStr)) continue;

    const normalizedApp = normalizeIosAppEntry(
      bundleCol >= 0 ? r[bundleCol] : '',
      appCol >= 0 ? r[appCol] : ''
    );
    if (!normalizedApp) continue;
    if (!includeSystem && isIosSystemBundle(normalizedApp.package_name)) continue;

    let fgSeconds = null;
    if (secondsCol >= 0 && r[secondsCol] !== undefined && r[secondsCol].trim() !== '') {
      fgSeconds = parseFlexibleDurationSeconds(r[secondsCol], { unit: 'seconds' });
    } else if (minutesCol >= 0 && r[minutesCol] !== undefined && r[minutesCol].trim() !== '') {
      fgSeconds = parseFlexibleDurationSeconds(r[minutesCol], { unit: 'minutes' });
    } else if (durationCol >= 0 && r[durationCol] !== undefined && r[durationCol].trim() !== '') {
      fgSeconds = parseFlexibleDurationSeconds(r[durationCol], { unit: 'auto' });
    }

    if (fgSeconds === null) continue;

    let launchCount = 0;
    if (launchCol >= 0 && r[launchCol] !== undefined && r[launchCol].trim() !== '') {
      const parsedLaunch = Number.parseInt(r[launchCol].trim(), 10);
      if (Number.isFinite(parsedLaunch) && parsedLaunch >= 0) {
        launchCount = Math.min(MAX_LAUNCH_COUNT, parsedLaunch);
      }
    }

    extracted.push({
      date: dateStr,
      package_name: normalizedApp.package_name,
      app_name: normalizedApp.app_name,
      foreground_seconds: fgSeconds,
      launch_count: launchCount,
    });
  }

  return normalizeSnapshots(extracted);
}

// ============================================================================
// Apple Shortcuts Automation Recipe (--print-shortcut)
// ============================================================================

export function buildAppleShortcutRecipe({
  apiUrl = DEFAULT_API_URL,
  tokenFile = DEFAULT_TOKEN_FILE,
  deviceName = 'iPhone của trẻ',
} = {}) {
  const cleanApi = normalizeApiBase(apiUrl);
  const endpoint = `${cleanApi}/api/usage`;
  const templateBody = {
    reported_at: '<Current Date formatted as yyyy-MM-dd\'T\'HH:mm:ss\'Z\' in UTC>',
    battery_level: '<Battery Level (0-100)>',
    is_charging: false,
    os_version: 'iOS <System Version>',
    agent_version: 'ios-shortcut/1.0.0',
    snapshots: [
      {
        date: '<Current Date formatted as yyyy-MM-dd>',
        package_name: 'com.google.ios.youtube',
        app_name: 'YouTube',
        foreground_seconds: 1800,
        launch_count: 4,
      },
      {
        date: '<Current Date formatted as yyyy-MM-dd>',
        package_name: 'com.apple.mobilesafari',
        app_name: 'Safari',
        foreground_seconds: 900,
        launch_count: 3,
      },
    ],
  };

  return [
    '=== Công thức Tự động hóa Apple Shortcuts cho KidsGuard (iOS) ===',
    '',
    'Bước 1 — Lấy mã token thiết bị (chỉ làm 1 lần):',
    '  1. Mở KidsGuard -> Cài đặt -> Ghép nối thiết bị -> tạo mã 8 ký tự (XXXX-XXXX).',
    `  2. Chạy: npm run ios:sync -- --pair-code XXXX-XXXX --device-name "${deviceName}"`,
    `  3. Mở tệp ${tokenFile} và sao chép giá trị "agentToken" (không chia sẻ công khai).`,
    '',
    'Bước 2 — Tạo Phím tắt (Apple Shortcuts) trên iPhone/iPad:',
    '  1. Mở ứng dụng Shortcuts (Phím tắt) -> nhấn "+" để tạo phím tắt mới "KidsGuard Sync".',
    '  2. Thêm hành động "Get Battery Level" (Lấy mức pin).',
    '  3. Thêm hành động "Get Device Details" -> chọn "System Version" (Phiên bản hệ thống).',
    '  4. Thêm hành động "Format Date" với Current Date:',
    '     - ISO UTC: định dạng tùy chỉnh yyyy-MM-dd\'T\'HH:mm:ss\'Z\'',
    '     - Ngày hiện tại: định dạng tùy chỉnh yyyy-MM-dd',
    '  5. Thêm hành động "Get Contents of URL" (Lấy nội dung của URL) với cấu hình:',
    `     - Endpoint: POST ${endpoint}`,
    `     - URL: ${endpoint}`,
    '     - Method: POST',
    '     - Headers:',
    '         Authorization: Bearer <AGENT_TOKEN>',
    '         Content-Type: application/json',
    '         Accept: application/json',
    '     - Request Body: File / JSON theo mẫu sau:',
    '',
    JSON.stringify(templateBody, null, 2),
    '',
    'Bước 3 — Lên lịch tự động đồng bộ hằng ngày (không cần máy tính):',
    '  1. Mở tab Automation (Tự động hóa) -> "+" -> Create Personal Automation.',
    '  2. Chọn "Time of Day" (Thời gian trong ngày), ví dụ 21:00 hằng ngày.',
    '  3. Chọn "Run Immediately" (Chạy ngay lập tức) và tắt "Notify When Run".',
    '  4. Chọn phím tắt "KidsGuard Sync" vừa tạo ở Bước 2 -> Xong.',
  ].join('\n');
}

// ============================================================================
// CLI Argument Parser & Help
// ============================================================================

export function parseCliArgs(argv = []) {
  const args = {
    pairCode: null,
    deviceName: null,
    osVersion: null,
    apiUrl: DEFAULT_API_URL,
    tokenFile: DEFAULT_TOKEN_FILE,
    importJson: null,
    importCsv: null,
    timeZone: null,
    printShortcut: false,
    dryRun: false,
    diagnose: false,
    includeSystem: false,
    help: false,
  };

  function readValue(flagName, inlineValue, indexRef) {
    if (inlineValue !== undefined) {
      if (!inlineValue || hasNullByte(inlineValue)) {
        throw new Error(`Thiếu hoặc sai giá trị cho cờ ${flagName}.`);
      }
      return inlineValue;
    }
    const next = argv[indexRef.i + 1];
    if (next === undefined || next.startsWith('--') || hasNullByte(next)) {
      throw new Error(`Thiếu giá trị cho cờ ${flagName}.`);
    }
    indexRef.i += 1;
    return next;
  }

  const indexRef = { i: 0 };
  for (; indexRef.i < argv.length; indexRef.i += 1) {
    const raw = argv[indexRef.i];
    if (typeof raw !== 'string' || !raw) continue;

    if (raw === '-h' || raw === '--help') {
      args.help = true;
      continue;
    }
    if (raw === '--print-shortcut') {
      args.printShortcut = true;
      continue;
    }
    if (raw === '--dry-run') {
      args.dryRun = true;
      continue;
    }
    if (raw === '--diagnose') {
      args.diagnose = true;
      continue;
    }
    if (raw === '--include-system') {
      args.includeSystem = true;
      continue;
    }

    if (!raw.startsWith('--')) {
      throw new Error(`Tham số không hợp lệ: "${raw}". Dùng --help để xem hướng dẫn.`);
    }

    const eqIdx = raw.indexOf('=');
    const flag = eqIdx >= 0 ? raw.slice(0, eqIdx) : raw;
    const inlineValue = eqIdx >= 0 ? raw.slice(eqIdx + 1) : undefined;

    if (flag === '--pair-code') {
      args.pairCode = normalizePairCode(readValue('--pair-code', inlineValue, indexRef));
    } else if (flag === '--api') {
      args.apiUrl = normalizeApiBase(readValue('--api', inlineValue, indexRef));
    } else if (flag === '--device-name') {
      const val = sanitizeText(readValue('--device-name', inlineValue, indexRef), MAX_DEVICE_NAME_LEN);
      if (!val) throw new Error('--device-name không được để trống.');
      args.deviceName = val;
    } else if (flag === '--os-version') {
      const val = formatIosOsVersion(readValue('--os-version', inlineValue, indexRef));
      if (!val) throw new Error('--os-version không được để trống.');
      args.osVersion = val;
    } else if (flag === '--token-file') {
      const val = readValue('--token-file', inlineValue, indexRef).trim();
      if (!val) throw new Error('--token-file không được để trống.');
      args.tokenFile = path.resolve(val);
    } else if (flag === '--import') {
      const val = readValue('--import', inlineValue, indexRef).trim();
      if (!val) throw new Error('--import không được để trống.');
      args.importJson = path.resolve(val);
    } else if (flag === '--import-csv') {
      const val = readValue('--import-csv', inlineValue, indexRef).trim();
      if (!val) throw new Error('--import-csv không được để trống.');
      args.importCsv = path.resolve(val);
    } else if (flag === '--timezone') {
      const val = readValue('--timezone', inlineValue, indexRef).trim();
      if (!isValidTimeZone(val)) {
        throw new Error(`--timezone không phải múi giờ IANA hợp lệ: "${val}".`);
      }
      args.timeZone = val;
    } else if (
      flag === '--print-shortcut' ||
      flag === '--dry-run' ||
      flag === '--diagnose' ||
      flag === '--include-system' ||
      flag === '--help'
    ) {
      throw new Error(`Cờ ${flag} không nhận giá trị.`);
    } else {
      throw new Error(`Cờ không được hỗ trợ: "${flag}". Dùng --help để xem hướng dẫn.`);
    }
  }

  return args;
}

export function getHelpText() {
  return [
    'KidsGuard iOS Bridge — Ghép nối iPhone/iPad & đồng bộ dữ liệu Screen Time / Apple Shortcuts',
    '',
    'Cách dùng:',
    '  npm run ios:sync -- [tùy chọn]',
    '  node src/scripts/ios-bridge.js [tùy chọn]',
    '',
    'Tùy chọn:',
    '  --pair-code <XXXX-XXXX>  Ghép nối iPhone/iPad mới với mã từ trang Cài đặt',
    '  --device-name <tên>      Tên thiết bị iOS (tự đọc qua ideviceinfo nếu có USB)',
    '  --os-version <phiên bản> Phiên bản iOS/iPadOS (ví dụ: "iOS 18.2")',
    `  --api <url>              Địa chỉ máy chủ KidsGuard (mặc định: ${DEFAULT_API_URL})`,
    `  --token-file <path>      Tệp lưu token thiết bị (mặc định: ${DEFAULT_TOKEN_FILE})`,
    '  --import <file.json>     Nhập dữ liệu sử dụng từ tệp JSON của Apple Shortcuts',
    '  --import-csv <file.csv>  Nhập dữ liệu Screen Time từ tệp CSV',
    '  --print-shortcut         In công thức Apple Shortcuts để tự động đồng bộ hằng ngày',
    '  --dry-run                Chỉ đọc và in dữ liệu chuẩn hóa, không gọi API hay ghi token',
    '  --diagnose               Kiểm tra ideviceinfo (USB), máy chủ API và token',
    '  --include-system         Bao gồm cả tiến trình hệ thống iOS',
    '  --timezone <iana>        Múi giờ IANA dùng khi chuẩn hóa ngày (mặc định: Asia/Ho_Chi_Minh)',
    '  --help, -h               Hiển thị hướng dẫn này',
    '',
    'Ví dụ:',
    '  npm run ios:sync -- --print-shortcut --api https://kidsguard.example.com',
    '  npm run ios:sync -- --pair-code ABCD-EFGH --device-name "iPhone của Minh"',
    '  npm run ios:sync -- --import ./shortcut-export.json --dry-run',
    '  npm run ios:sync -- --import-csv ./screentime.csv',
  ].join('\n');
}

// ============================================================================
// Diagnostics & Sync Orchestration
// ============================================================================

export async function runDiagnose(
  args,
  {
    hasExplicitApi = false,
    execFileImpl = execFile,
    fetchImpl = fetch,
    log = console.log,
  } = {}
) {
  const usb = await detectIosUsbDevice({ execFileImpl });
  const tokenInfo = readTokenFileOptional(args.tokenFile);
  const effectiveApiUrl = hasExplicitApi
    ? args.apiUrl
    : tokenInfo.data?.apiUrl || args.apiUrl;

  log('=== KidsGuard iOS Bridge — Chẩn đoán hệ thống ===');
  if (usb.available) {
    log(
      `USB (ideviceinfo): Đã kết nối "${usb.deviceName}" (${usb.osVersion || 'iOS'}) | Pin: ${formatBatteryVi(usb.battery)}`
    );
  } else {
    log(`USB (ideviceinfo): ${usb.message}`);
  }

  const health = await checkServerHealth({ apiBase: effectiveApiUrl, fetchImpl });
  log(
    `Máy chủ API (${effectiveApiUrl}/api/health): ${health.ok ? `OK (${health.latencyMs}ms, db=${health.db || 'ok'})` : `Lỗi — ${health.error}`}`
  );

  const tokenReport = {
    file: args.tokenFile,
    exists: tokenInfo.exists,
    valid: null,
    error: tokenInfo.error,
  };

  if (tokenInfo.exists && tokenInfo.data) {
    const tokenCheck = await checkAgentToken({
      apiBase: effectiveApiUrl,
      agentToken: tokenInfo.data.agentToken,
      fetchImpl,
    });
    tokenReport.valid = tokenCheck.valid;
    tokenReport.status = tokenCheck.status;
    tokenReport.code = tokenCheck.code;
    tokenReport.message = tokenCheck.message;
    log(`Token thiết bị (${args.tokenFile}): ${tokenCheck.message}`);
  } else if (tokenInfo.error) {
    log(`Token thiết bị (${args.tokenFile}): Lỗi — ${tokenInfo.error}`);
  } else {
    log(`Token thiết bị (${args.tokenFile}): Chưa ghép nối (chạy --pair-code XXXX-XXXX hoặc xem --print-shortcut).`);
  }

  return { usb, health, token: tokenReport };
}

export async function collectIosData(
  args,
  {
    execFileImpl = execFile,
    fsImpl = fs,
    now = new Date(),
    log = console.log,
  } = {}
) {
  const usb = await detectIosUsbDevice({ execFileImpl });
  if (!usb.available && usb.message) {
    log(`[USB iOS] ${usb.message}`);
  }

  const timeZone = args.timeZone || usb.timeZone || DEFAULT_TIMEZONE;
  const allSnapshots = [];
  let importMeta = {
    deviceName: null,
    osVersion: null,
    battery: { battery_level: null, is_charging: null },
  };

  if (args.importJson) {
    if (!fsImpl.existsSync(args.importJson)) {
      throw new Error(`Không tìm thấy tệp JSON để nhập: "${args.importJson}".`);
    }
    const rawJson = fsImpl.readFileSync(args.importJson, 'utf8');
    const parsed = parseIosShortcutsJson(rawJson, {
      timeZone,
      now,
      includeSystem: args.includeSystem,
    });
    allSnapshots.push(...parsed.snapshots);
    importMeta = parsed.metadata;
  }

  if (args.importCsv) {
    if (!fsImpl.existsSync(args.importCsv)) {
      throw new Error(`Không tìm thấy tệp CSV để nhập: "${args.importCsv}".`);
    }
    const rawCsv = fsImpl.readFileSync(args.importCsv, 'utf8');
    const csvSnaps = parseIosScreenTimeCsv(rawCsv, {
      timeZone,
      now,
      includeSystem: args.includeSystem,
    });
    allSnapshots.push(...csvSnaps);
  }

  const snapshots = normalizeSnapshots(allSnapshots);
  const battery = {
    battery_level:
      usb.battery.battery_level !== null
        ? usb.battery.battery_level
        : importMeta.battery.battery_level,
    is_charging:
      usb.battery.is_charging !== null
        ? usb.battery.is_charging
        : importMeta.battery.is_charging,
  };

  const metadata = {
    deviceName: args.deviceName || usb.deviceName || importMeta.deviceName || 'iPhone / iPad',
    osVersion: args.osVersion || usb.osVersion || importMeta.osVersion || null,
    productType: usb.productType || null,
  };

  return {
    usb,
    timeZone,
    metadata,
    battery,
    snapshots,
  };
}

export async function runSyncOnce(
  args,
  {
    hasExplicitApi = false,
    execFileImpl = execFile,
    fetchImpl = fetch,
    fsImpl = fs,
    now = new Date(),
    log = console.log,
    sleepImpl = sleepAbortable,
    maxPayloadBytes = MAX_PAYLOAD_BYTES,
  } = {}
) {
  const collected = await collectIosData(args, { execFileImpl, fsImpl, now, log });
  const { metadata, battery, snapshots } = collected;
  const distinctDays = new Set(snapshots.map((s) => s.date)).size;

  if (args.dryRun) {
    const previewPayload = buildUsagePayload({
      snapshots,
      battery,
      osVersion: metadata.osVersion,
      agentVersion: AGENT_VERSION,
      now,
      capToBatchLimit: false,
    });
    log(`[Dry-Run] Thiết bị (ios): ${metadata.deviceName}`);
    log(
      `[Dry-Run] Hệ điều hành: ${metadata.osVersion || 'Không rõ'} | Múi giờ: ${collected.timeZone} | Pin: ${formatBatteryVi(battery)}`
    );
    log(
      `[Dry-Run] Đã chuẩn hóa ${snapshots.length} bản ghi ứng dụng trong ${distinctDays} ngày (không gửi lên máy chủ).`
    );
    for (const s of previewPayload.snapshots.slice(0, 10)) {
      log(
        `  - ${s.date} | ${s.app_name} (${s.package_name}): ${formatMinutesVi(s.foreground_seconds)}, ${s.launch_count} lần mở`
      );
    }
    if (previewPayload.snapshots.length > 10) {
      log(`  ... và ${previewPayload.snapshots.length - 10} bản ghi khác.`);
    }
    return { dryRun: true, collected, payload: previewPayload };
  }

  let tokenState;
  if (args.pairCode) {
    const pairRes = await pairWithServer({
      apiBase: args.apiUrl,
      pairCode: args.pairCode,
      deviceName: metadata.deviceName,
      platform: PLATFORM,
      osVersion: metadata.osVersion,
      agentVersion: AGENT_VERSION,
      fetchImpl,
    });
    tokenState = {
      apiUrl: args.apiUrl,
      deviceId: String(pairRes.device.id),
      childId: String(pairRes.device.child_id),
      deviceName: pairRes.device.name || metadata.deviceName,
      platform: PLATFORM,
      agentToken: pairRes.agent_token,
    };
    saveTokenFile(args.tokenFile, tokenState);
    log(
      `Đã ghép nối thành công "${tokenState.deviceName}" (iOS, Thiết bị #${tokenState.deviceId}, Hồ sơ trẻ #${tokenState.childId}). Đã lưu token tại ${args.tokenFile}.`
    );
  } else {
    tokenState = loadTokenFile(args.tokenFile);
  }

  const effectiveApiUrl = hasExplicitApi ? args.apiUrl : tokenState.apiUrl || args.apiUrl;

  const result = await pushUsageBatches({
    apiBase: effectiveApiUrl,
    agentToken: tokenState.agentToken,
    snapshots,
    battery,
    osVersion: metadata.osVersion,
    agentVersion: AGENT_VERSION,
    now,
    maxPayloadBytes,
    fetchImpl,
    sleepImpl,
  });

  if (!result.device_id) result.device_id = tokenState.deviceId;
  if (!result.child_id) result.child_id = tokenState.childId;

  const displayName = tokenState.deviceName || metadata.deviceName;
  log(
    `Đồng bộ hoàn tất — Thiết bị (iOS): ${displayName} (${metadata.osVersion || 'iOS'}) | Pin: ${formatBatteryVi(battery)}`
  );
  log(
    `Dữ liệu gửi: ${distinctDays} ngày, ${result.snapshots_sent} bản ghi (${result.batches_sent} gói) | accepted=${result.accepted}, ignored_stale=${result.ignored_stale}, alerts_created=${result.alerts_created}`
  );
  if (result.source_switched) {
    log('Đã tự động chuyển nguồn dữ liệu chính của trẻ sang "Thiết bị trẻ".');
  }
  if (snapshots.length === 0) {
    log(
      'Mẹo: Chạy "npm run ios:sync -- --print-shortcut" để nhận công thức Apple Shortcuts tự động gửi dữ liệu mỗi ngày, hoặc truyền --import <file.json> / --import-csv <file.csv>.'
    );
  }

  return { dryRun: false, collected, result };
}

const CLI_BOOLEAN_FLAGS = ['print-shortcut', 'dry-run', 'diagnose', 'include-system', 'help'];
const CLI_VALUE_FLAGS = [
  'pair-code',
  'device-name',
  'os-version',
  'api',
  'token-file',
  'import',
  'import-csv',
  'timezone',
];

async function runCli(rawArgv) {
  const argv = resolveCliArgv(rawArgv, {
    booleanFlags: CLI_BOOLEAN_FLAGS,
    valueFlags: CLI_VALUE_FLAGS,
  });
  let args;
  try {
    args = parseCliArgs(argv);
  } catch (err) {
    console.error(`Lỗi tham số: ${err.message}`);
    console.error('Chạy với --help để xem hướng dẫn sử dụng.');
    process.exitCode = 1;
    return;
  }

  if (args.help) {
    console.log(getHelpText());
    return;
  }

  const hasExplicitApi = argv.some((token) => token === '--api' || token.startsWith('--api='));

  if (args.printShortcut) {
    console.log(
      buildAppleShortcutRecipe({
        apiUrl: args.apiUrl,
        tokenFile: args.tokenFile,
        deviceName: args.deviceName || 'iPhone của trẻ',
      })
    );
    return;
  }

  if (args.diagnose) {
    try {
      await runDiagnose(args, { hasExplicitApi });
    } catch (err) {
      console.error(`Lỗi chẩn đoán: ${err.message}`);
      process.exitCode = 1;
    }
    return;
  }

  try {
    await runSyncOnce(args, { hasExplicitApi });
  } catch (err) {
    console.error(`Lỗi: ${err.message}`);
    process.exitCode = 1;
  }
}

const isCliEntry =
  process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isCliEntry) {
  await runCli(process.argv.slice(2));
}
