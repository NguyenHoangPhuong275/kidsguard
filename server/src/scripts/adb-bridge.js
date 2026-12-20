import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  formatDateInTimeZone,
  isValidDateString,
  isValidTimeZone,
  shiftDateString,
} from '../lib/timezone.js';
import { hasNullByte, isValidHttpUrl } from '../lib/validation.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = path.resolve(__dirname, '../../..');
export const DEFAULT_API_URL = 'http://127.0.0.1:3000';
export const DEFAULT_TOKEN_FILE = path.join(REPO_ROOT, '.local-agent-token.json');
export const DEFAULT_TIMEZONE = 'Asia/Ho_Chi_Minh';
export const DEFAULT_DAYS = 7;
export const MIN_DAYS = 1;
export const MAX_DAYS = 14;
export const MIN_WATCH_SECONDS = 30;
export const AGENT_VERSION = 'adb-bridge/1.0.0';

const MAX_FOREGROUND_SECONDS = 86_400;
const MAX_LAUNCH_COUNT = 100_000;
const MAX_SNAPSHOTS_PER_BATCH = 500;
const MAX_PACKAGE_NAME_LEN = 200;
const MAX_APP_NAME_LEN = 200;
const MAX_OS_VERSION_LEN = 60;
const MAX_AGENT_VERSION_LEN = 40;
const MAX_DEVICE_NAME_LEN = 80;
const ADB_MAX_BUFFER_BYTES = 32 * 1024 * 1024;
const ADB_TIMEOUT_MS = 30_000;
const HTTP_TIMEOUT_MS = 15_000;

const INTEGER_RE = /^\d+$/;
const PAIR_CODE_CLEAN_RE = /^[A-Z0-9]{8}$/;
const DURATION_COLON_HMS_RE = /^(?:(\d+)d\s+)?(\d+):(\d{1,2}):(\d{1,2})(?:\.(\d+))?$/i;
const DURATION_COLON_MS_RE = /^(\d+):(\d{1,2})(?:\.(\d+))?$/;
const DURATION_UNITS_FULL_RE = /^\+?(?:\s*\d+(?:\.\d+)?\s*(?:ms|d|h|m|s))+$/i;
const DURATION_UNIT_TOKEN_RE = /(\d+(?:\.\d+)?)\s*(ms|d|h|m|s)/gi;

export const CURATED_APP_NAMES = Object.freeze({
  // Video & Streaming
  'com.google.android.youtube': 'YouTube',
  'com.google.android.apps.youtube.kids': 'YouTube Kids',
  'com.google.android.apps.youtube.music': 'YouTube Music',
  'com.zhiliaoapp.musically': 'TikTok',
  'com.ss.android.ugc.trill': 'TikTok',
  'com.zhiliaoapp.musically.go': 'TikTok Lite',
  'com.ss.android.ugc.aweme': 'Douyin',
  'com.netflix.mediaclient': 'Netflix',
  'com.spotify.music': 'Spotify',
  'com.zing.mp3': 'Zing MP3',
  'com.fplay.activity': 'FPT Play',
  'com.vieon.android': 'VieON',
  'tv.twitch.android.app': 'Twitch',
  'com.disney.disneyplus': 'Disney+',
  'com.bilibili.app.in': 'Bilibili',

  // Social & Messaging
  'com.zing.zalo': 'Zalo',
  'com.facebook.katana': 'Facebook',
  'com.facebook.lite': 'Facebook Lite',
  'com.facebook.orca': 'Messenger',
  'com.facebook.mlite': 'Messenger Lite',
  'com.instagram.android': 'Instagram',
  'com.instagram.barcelona': 'Threads',
  'org.telegram.messenger': 'Telegram',
  'org.telegram.messenger.web': 'Telegram',
  'com.whatsapp': 'WhatsApp',
  'com.discord': 'Discord',
  'com.snapchat.android': 'Snapchat',
  'com.twitter.android': 'X (Twitter)',
  'com.reddit.frontpage': 'Reddit',
  'com.pinterest': 'Pinterest',
  'com.viber.voip': 'Viber',

  // Games
  'com.roblox.client': 'Roblox',
  'com.mojang.minecraftpe': 'Minecraft',
  'com.garena.game.kgvn': 'Liên Quân Mobile',
  'com.ngame.allstar.eu': 'Arena of Valor',
  'com.dts.freefireth': 'Free Fire',
  'com.dts.freefiremax': 'Free Fire MAX',
  'com.vng.pubgmobile': 'PUBG Mobile',
  'com.tencent.ig': 'PUBG Mobile',
  'com.miHoYo.GenshinImpact': 'Genshin Impact',
  'com.HoYoverse.hkrpgoversea': 'Honkai: Star Rail',
  'com.riotgames.league.wildriftvn': 'Tốc Chiến',
  'com.riotgames.league.wildrift': 'Wild Rift',
  'com.supercell.brawlstars': 'Brawl Stars',
  'com.supercell.clashofclans': 'Clash of Clans',
  'com.supercell.clashroyale': 'Clash Royale',
  'com.kiloo.subwaysurf': 'Subway Surfers',
  'com.innersloth.spacemafia': 'Among Us',
  'com.playmini.miniworld': 'Mini World',
  'com.haegin.playtogether': 'Play Together',
  'com.vng.playtogether': 'Play Together',
  'com.ea.gp.fifamobile': 'FC Mobile',
  'com.mobile.legends': 'Mobile Legends',
  'com.vng.mlbbvn': 'Mobile Legends',

  // Education & Productivity
  'com.duolingo': 'Duolingo',
  'org.khanacademy.android': 'Khan Academy',
  'org.khanacademy.android.kids': 'Khan Academy Kids',
  'com.google.android.apps.classroom': 'Google Classroom',
  'us.zoom.videomeetings': 'Zoom',
  'com.microsoft.teams': 'Microsoft Teams',
  'com.google.android.apps.meetings': 'Google Meet',
  'com.quizlet.quizletandroid': 'Quizlet',
  'com.vioedu.student': 'VioEdu',
  'com.monkey.stories': 'Monkey Stories',
  'com.earlystart.android.monkeyjunior': 'Monkey Junior',
  'com.elsa.android': 'ELSA Speak',
  'com.openai.chatgpt': 'ChatGPT',
  'com.google.android.apps.bard': 'Gemini',
  'com.canva.editor': 'Canva',
  'com.google.android.apps.translate': 'Google Dịch',
  'com.google.android.apps.docs': 'Google Drive',
  'com.google.android.apps.docs.editors.docs': 'Google Tài liệu',
  'com.google.android.apps.docs.editors.slides': 'Google Trang trình bày',
  'com.google.android.apps.docs.editors.sheets': 'Google Trang tính',

  // Browsers, Editing & Daily Apps
  'com.android.chrome': 'Chrome',
  'com.sec.android.app.sbrowser': 'Samsung Internet',
  'org.mozilla.firefox': 'Firefox',
  'com.microsoft.emmx': 'Microsoft Edge',
  'com.coccoc.trinhduyet': 'Cốc Cốc',
  'com.opera.browser': 'Opera',
  'com.brave.browser': 'Brave',
  'com.lemon.lvoverseas': 'CapCut',
  'com.google.android.gm': 'Gmail',
  'com.google.android.apps.maps': 'Google Maps',
  'com.google.android.apps.photos': 'Google Photos',
  'com.shopee.vn': 'Shopee',
  'com.lazada.android': 'Lazada',
  'vn.tiki.app.tikiandroid': 'Tiki',
  'com.grabtaxi.passenger': 'Grab',
  'com.mservice.momotransfer': 'MoMo',
});

const CURATED_APP_NAMES_LOWER = new Map(
  Object.entries(CURATED_APP_NAMES).map(([pkg, name]) => [pkg.toLowerCase(), name])
);

const SYSTEM_PACKAGES = new Set([
  'android',
  'com.android.systemui',
  'com.android.settings',
  'com.android.vending',
  'com.android.permissioncontroller',
  'com.google.android.permissioncontroller',
  'com.android.packageinstaller',
  'com.google.android.packageinstaller',
  'com.android.shell',
  'com.android.keychain',
  'com.android.bluetooth',
  'com.android.nfc',
  'com.android.phone',
  'com.android.server.telecom',
  'com.android.incallui',
  'com.android.providers.downloads',
  'com.android.providers.media',
  'com.android.providers.media.module',
  'com.android.externalstorage',
  'com.android.documentsui',
  'com.google.android.documentsui',
  'com.android.captiveportallogin',
  'com.android.wallpaper',
  'com.android.wallpapercropper',
  'com.android.launcher',
  'com.android.launcher2',
  'com.android.launcher3',
  'com.android.webview',
  'com.google.android.gms',
  'com.google.android.gsf',
  'com.google.android.ext.services',
  'com.google.android.ext.shared',
  'com.google.android.webview',
  'com.google.android.configupdater',
  'com.google.android.setupwizard',
  'com.google.android.apps.nexuslauncher',
  'com.google.android.inputmethod.latin',
  'com.android.inputmethod.latin',
  'com.samsung.android.honeyboard',
  'com.sec.android.inputmethod',
  'com.touchtype.swiftkey',
  'com.vng.inputmethod.labankey',
  'com.sec.android.app.launcher',
  'com.samsung.android.incallui',
  'com.samsung.android.lool',
  'com.samsung.android.app.aodservice',
  'com.samsung.android.bixby.agent',
  'com.miui.home',
  'com.miui.securitycenter',
  'com.miui.systemadsolution',
  'com.xiaomi.xmsf',
  'com.coloros.safecenter',
  'com.oppo.launcher',
  'com.oplus.launcher',
  'com.huawei.android.launcher',
  'com.bbk.launcher2',
  'com.transsion.xoslauncher',
  'com.microsoft.launcher',
  'com.teslacoilsw.launcher',
]);

const SYSTEM_PACKAGE_PATTERNS = [
  /^com\.android\.providers\./,
  /^com\.android\.internal\./,
  /^com\.(?:android|google\.android|sec\.android|samsung\.android|miui)\..*\.providers?(?:\.|$)/,
  /^com\.(?:android|google\.android)\.overlay\./,
  /(?:^|\.)launcher\d*(?:\.|$)/,
  /(?:^|\.)(?:inputmethod|keyboard|ime)(?:\.|$)/,
  /\.systemui$/,
  /\.permissioncontroller$/,
  /\.packageinstaller$/,
  /\.setupwizard$/,
  /\.overlay(?:\.|$)/,
];

const GENERIC_TAIL_SEGMENTS = new Set([
  'android',
  'app',
  'client',
  'activity',
  'main',
  'ui',
  'mobile',
  'release',
  'free',
]);

const GENERIC_PREFIX_TLDS = new Set(['com', 'org', 'net', 'io', 'vn', 'edu', 'gov', 'app', 'tv', 'us', 'ch']);

const MANUFACTURER_BRAND_CASING = Object.freeze({
  samsung: 'Samsung',
  google: 'Google',
  xiaomi: 'Xiaomi',
  redmi: 'Redmi',
  poco: 'POCO',
  oppo: 'OPPO',
  oneplus: 'OnePlus',
  realme: 'realme',
  vivo: 'vivo',
  huawei: 'Huawei',
  honor: 'HONOR',
  sony: 'Sony',
  asus: 'ASUS',
  nokia: 'Nokia',
  motorola: 'Motorola',
  lenovo: 'Lenovo',
  lg: 'LG',
  htc: 'HTC',
  tecno: 'TECNO',
  infinix: 'Infinix',
  vsmart: 'Vsmart',
});

function sanitizeText(raw, maxLen) {
  if (typeof raw !== 'string') return '';
  const cleaned = raw.replace(/\0/g, '').trim();
  if (!cleaned) return '';
  return typeof maxLen === 'number' ? cleaned.slice(0, maxLen) : cleaned;
}

export function isSystemPackage(packageName) {
  if (typeof packageName !== 'string') return true;
  const lower = packageName.trim().toLowerCase();
  if (!lower) return true;
  if (CURATED_APP_NAMES_LOWER.has(lower)) return false;
  if (SYSTEM_PACKAGES.has(lower)) return true;
  return SYSTEM_PACKAGE_PATTERNS.some((re) => re.test(lower));
}

export function parseAdbDevices(stdout) {
  if (typeof stdout !== 'string' || !stdout.trim()) return [];
  const lines = stdout.split(/\r?\n/);
  const headerIdx = lines.findIndex((line) => /^List of devices attached\s*$/i.test(line.trim()));
  const targetLines = headerIdx >= 0 ? lines.slice(headerIdx + 1) : lines;

  const devices = [];
  for (const rawLine of targetLines) {
    const line = rawLine.trim();
    if (!line || line.startsWith('* ') || /^adb server\b/i.test(line)) continue;

    const firstSplit = /^(\S+)\s+(.+)$/.exec(line);
    if (!firstSplit) continue;

    const serial = firstSplit[1];
    const remainder = firstSplit[2].trim();
    let state;
    let rest;

    if (/^no permissions\b/i.test(remainder)) {
      state = 'no permissions';
      rest = remainder.slice('no permissions'.length).trim();
    } else {
      const stateSplit = /^(\S+)(?:\s+(.*))?$/.exec(remainder);
      if (!stateSplit) continue;
      state = stateSplit[1];
      rest = (stateSplit[2] || '').trim();
    }

    const modelMatch = /(?:^|\s)model:(\S+)/.exec(rest);
    devices.push({
      serial,
      state,
      model: modelMatch ? modelMatch[1] : null,
    });
  }
  return devices;
}

export function selectAdbDevice(devices, requestedSerial = null) {
  const list = Array.isArray(devices) ? devices : [];

  if (requestedSerial) {
    const found = list.find((d) => d.serial === requestedSerial);
    if (!found) {
      const available =
        list.length > 0
          ? ` Thiết bị hiện có: ${list.map((d) => `${d.serial} (${d.state})`).join(', ')}.`
          : ' Hiện không có thiết bị nào được kết nối.';
      throw new Error(`Không tìm thấy thiết bị ADB có serial "${requestedSerial}".${available}`);
    }
    if (found.state === 'unauthorized') {
      throw new Error(
        `Thiết bị "${found.serial}" chưa được cấp quyền gỡ lỗi USB (unauthorized). Hãy mở khóa điện thoại và chọn "Cho phép gỡ lỗi USB" rồi thử lại.`
      );
    }
    if (found.state !== 'device') {
      throw new Error(
        `Thiết bị "${found.serial}" chưa sẵn sàng (trạng thái: ${found.state}). Hãy kiểm tra cáp USB hoặc chạy "adb kill-server; adb start-server".`
      );
    }
    return found;
  }

  if (list.length === 0) {
    throw new Error(
      'Không tìm thấy thiết bị Android nào qua ADB. Hãy bật "Gỡ lỗi USB" (USB Debugging) trong Tùy chọn nhà phát triển, cắm cáp USB và kiểm tra bằng lệnh "adb devices".'
    );
  }

  const online = list.filter((d) => d.state === 'device');
  if (online.length === 1) {
    return online[0];
  }

  if (online.length > 1) {
    const summary = online
      .map((d) => (d.model ? `${d.serial} (${d.model.replace(/_/g, ' ')})` : d.serial))
      .join(', ');
    throw new Error(
      `Phát hiện ${online.length} thiết bị Android đang kết nối (${summary}). Hãy chỉ định thiết bị cần đồng bộ bằng cờ --serial <id>.`
    );
  }

  const unauthorized = list.filter((d) => d.state === 'unauthorized');
  if (unauthorized.length > 0) {
    const ids = unauthorized.map((d) => d.serial).join(', ');
    throw new Error(
      `Thiết bị Android (${ids}) chưa được cấp quyền gỡ lỗi USB (unauthorized). Hãy mở khóa điện thoại, nhấn "Cho phép gỡ lỗi USB" rồi chạy lại.`
    );
  }

  const statesSummary = list.map((d) => `${d.serial} (${d.state})`).join(', ');
  throw new Error(
    `Không có thiết bị Android nào ở trạng thái sẵn sàng (device). Trạng thái hiện tại: ${statesSummary}. Hãy cắm lại cáp USB hoặc chạy "adb kill-server; adb start-server".`
  );
}

export function parseDumpsysBattery(stdout) {
  if (typeof stdout !== 'string' || !stdout.trim()) {
    return { battery_level: null, is_charging: null };
  }

  let level = null;
  let scale = null;
  let poweredSeen = false;
  let anyPowered = false;
  let batteryStatus = null;

  for (const rawLine of stdout.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;

    const levelMatch = /^level\s*:\s*(-?\d+)\s*$/i.exec(line);
    if (levelMatch) {
      level = Number.parseInt(levelMatch[1], 10);
      continue;
    }

    const scaleMatch = /^scale\s*:\s*(-?\d+)\s*$/i.exec(line);
    if (scaleMatch) {
      scale = Number.parseInt(scaleMatch[1], 10);
      continue;
    }

    const poweredMatch = /^(?:AC|USB|Wireless|Dock)\s+powered\s*:\s*(true|false)\s*$/i.exec(line);
    if (poweredMatch) {
      poweredSeen = true;
      if (poweredMatch[1].toLowerCase() === 'true') {
        anyPowered = true;
      }
      continue;
    }

    const statusMatch = /^status\s*:\s*(\d+)\s*$/i.exec(line);
    if (statusMatch) {
      batteryStatus = Number.parseInt(statusMatch[1], 10);
    }
  }

  let battery_level = null;
  if (level !== null && Number.isFinite(level) && level >= 0) {
    const effectiveScale = scale !== null && Number.isFinite(scale) && scale > 0 ? scale : 100;
    battery_level = Math.max(0, Math.min(100, Math.round((level / effectiveScale) * 100)));
  }

  let is_charging = null;
  if (poweredSeen) {
    is_charging = anyPowered;
  } else if (batteryStatus === 2) {
    is_charging = true;
  } else if (batteryStatus === 3 || batteryStatus === 4) {
    is_charging = false;
  }

  return { battery_level, is_charging };
}

export function parseDurationToSeconds(raw) {
  if (typeof raw === 'number') {
    if (!Number.isFinite(raw) || raw <= 0) return 0;
    return Math.round(raw / 1000);
  }
  if (typeof raw !== 'string') return 0;

  let text = raw.trim();
  if (
    (text.startsWith('"') && text.endsWith('"')) ||
    (text.startsWith("'") && text.endsWith("'"))
  ) {
    text = text.slice(1, -1).trim();
  }
  if (!text) return 0;

  if (INTEGER_RE.test(text)) {
    const ms = Number(text);
    return Number.isFinite(ms) && ms > 0 ? Math.round(ms / 1000) : 0;
  }

  const hmsMatch = DURATION_COLON_HMS_RE.exec(text);
  if (hmsMatch) {
    const days = hmsMatch[1] ? Number.parseInt(hmsMatch[1], 10) : 0;
    const hours = Number.parseInt(hmsMatch[2], 10);
    const minutes = Number.parseInt(hmsMatch[3], 10);
    const seconds = Number.parseInt(hmsMatch[4], 10);
    const frac = hmsMatch[5] ? Number(`0.${hmsMatch[5]}`) : 0;
    return Math.round(days * 86_400 + hours * 3600 + minutes * 60 + seconds + frac);
  }

  const msMatch = DURATION_COLON_MS_RE.exec(text);
  if (msMatch) {
    const minutes = Number.parseInt(msMatch[1], 10);
    const seconds = Number.parseInt(msMatch[2], 10);
    const frac = msMatch[3] ? Number(`0.${msMatch[3]}`) : 0;
    return Math.round(minutes * 60 + seconds + frac);
  }

  if (DURATION_UNITS_FULL_RE.test(text)) {
    let totalMs = 0;
    DURATION_UNIT_TOKEN_RE.lastIndex = 0;
    let match = DURATION_UNIT_TOKEN_RE.exec(text);
    while (match !== null) {
      const value = Number.parseFloat(match[1]);
      const unit = match[2].toLowerCase();
      if (unit === 'd') totalMs += value * 86_400_000;
      else if (unit === 'h') totalMs += value * 3_600_000;
      else if (unit === 'm') totalMs += value * 60_000;
      else if (unit === 's') totalMs += value * 1_000;
      else if (unit === 'ms') totalMs += value;
      match = DURATION_UNIT_TOKEN_RE.exec(text);
    }
    return totalMs > 0 ? Math.round(totalMs / 1000) : 0;
  }

  return 0;
}

function formatFallbackSegment(segment) {
  const spaced = segment
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .replace(/[_-]+/g, ' ')
    .trim();
  if (!spaced) return '';
  return spaced
    .split(/\s+/)
    .map((word) => (word.length > 0 ? word[0].toUpperCase() + word.slice(1) : ''))
    .join(' ');
}

export function resolveFriendlyAppName(packageName, customMap = {}) {
  const trimmed = sanitizeText(packageName, MAX_PACKAGE_NAME_LEN);
  if (!trimmed) return 'Unknown App';

  if (customMap && typeof customMap === 'object') {
    const direct = customMap[trimmed];
    if (typeof direct === 'string' && sanitizeText(direct, MAX_APP_NAME_LEN)) {
      return sanitizeText(direct, MAX_APP_NAME_LEN);
    }
    const lowerTarget = trimmed.toLowerCase();
    for (const [k, v] of Object.entries(customMap)) {
      if (k.toLowerCase() === lowerTarget && typeof v === 'string') {
        const cleanVal = sanitizeText(v, MAX_APP_NAME_LEN);
        if (cleanVal) return cleanVal;
      }
    }
  }

  const curated = CURATED_APP_NAMES_LOWER.get(trimmed.toLowerCase());
  if (curated) return curated;

  const segments = trimmed.split('.').filter(Boolean);
  let chosen = segments[segments.length - 1] || trimmed;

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

  if (GENERIC_PREFIX_TLDS.has(chosen.toLowerCase()) && segments.length > 1) {
    chosen = segments[segments.length - 1];
  }

  const formatted = formatFallbackSegment(chosen);
  return sanitizeText(formatted || trimmed, MAX_APP_NAME_LEN);
}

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

function parseDateToken(rawToken, timeZone) {
  if (!rawToken) return null;
  const token = rawToken.trim();
  if (!token) return null;

  // Epoch milliseconds (12-13 digits)
  if (/^\d{12,13}$/.test(token)) {
    const ms = Number(token);
    if (Number.isFinite(ms)) {
      return formatDateInTimeZone(new Date(ms), timeZone);
    }
  }

  // ISO timestamp with explicit Z or timezone offset -> convert into target timeZone
  const isoTzMatch =
    /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2}))/i.exec(token);
  if (isoTzMatch) {
    const dt = new Date(isoTzMatch[1]);
    if (!Number.isNaN(dt.getTime())) {
      return formatDateInTimeZone(dt, timeZone);
    }
  }

  // Local YYYY-MM-DD or YYYY/MM/DD
  const ymdMatch = /^(\d{4})[-/](\d{2})[-/](\d{2})\b/.exec(token);
  if (ymdMatch) {
    const candidate = `${ymdMatch[1]}-${ymdMatch[2]}-${ymdMatch[3]}`;
    return isValidDateString(candidate) ? candidate : null;
  }

  // Slash date MM/DD/YYYY (US Android locale) or unambiguous DD/MM/YYYY (e.g. vi-VN 20/12/2026)
  const slashMatch = /^(\d{1,2})\/(\d{1,2})\/(\d{4})\b/.exec(token);
  if (slashMatch) {
    const first = Number.parseInt(slashMatch[1], 10);
    const second = Number.parseInt(slashMatch[2], 10);
    const year = slashMatch[3];
    if (first > 12 && second >= 1 && second <= 12) {
      const candidate = `${year}-${String(second).padStart(2, '0')}-${String(first).padStart(2, '0')}`;
      return isValidDateString(candidate) ? candidate : null;
    }
    const candidate = `${year}-${String(first).padStart(2, '0')}-${String(second).padStart(2, '0')}`;
    return isValidDateString(candidate) ? candidate : null;
  }

  // Named month format e.g. "Dec 20, 2026"
  const namedMonthMatch = /^([A-Za-z]{3})[a-z]*\s+(\d{1,2}),\s*(\d{4})\b/.exec(token);
  if (namedMonthMatch) {
    const mm = MONTH_ABBR_MAP[namedMonthMatch[1].toLowerCase()];
    if (mm) {
      const dd = namedMonthMatch[2].padStart(2, '0');
      const candidate = `${namedMonthMatch[3]}-${mm}-${dd}`;
      return isValidDateString(candidate) ? candidate : null;
    }
  }

  return null;
}

function extractBucketDateFromLine(line, timeZone) {
  const timeRangeMatch = /\btimeRange\s*=\s*(?:"([^"]+)"|'([^']+)'|([^\s]+))/i.exec(line);
  if (timeRangeMatch) {
    const rawRange = (timeRangeMatch[1] || timeRangeMatch[2] || timeRangeMatch[3] || '').trim();
    const startPart = rawRange.split(/\s+[-–]\s+/)[0]?.trim() || rawRange;
    const parsed = parseDateToken(startPart, timeZone);
    if (parsed) return parsed;
  }

  const beginTimeMatch = /\bbeginTime\s*=\s*(?:"([^"]+)"|'([^']+)'|([^\s]+))/i.exec(line);
  if (beginTimeMatch) {
    const rawBegin = (beginTimeMatch[1] || beginTimeMatch[2] || beginTimeMatch[3] || '').trim();
    const parsed = parseDateToken(rawBegin, timeZone);
    if (parsed) return parsed;
  }

  return null;
}

function extractQuotedOrTokenField(line, fieldNames) {
  for (const name of fieldNames) {
    const re = new RegExp(`(?:^|\\s)${name}=(?:"([^"]*)"|'([^']*)'|([^\\s]+))`);
    const match = re.exec(line);
    if (match) {
      const value = match[1] ?? match[2] ?? match[3] ?? '';
      if (value !== '') return value;
    }
  }
  return null;
}

function compareSnapshots(a, b) {
  if (a.date !== b.date) return a.date < b.date ? -1 : 1;
  if (a.foreground_seconds !== b.foreground_seconds) {
    return b.foreground_seconds - a.foreground_seconds;
  }
  return a.package_name < b.package_name ? -1 : a.package_name > b.package_name ? 1 : 0;
}

export function parseDumpsysUsageStats(
  stdout,
  {
    timeZone = DEFAULT_TIMEZONE,
    days = DEFAULT_DAYS,
    now = new Date(),
    includeSystem = false,
    appNamesMap = {},
  } = {}
) {
  if (typeof stdout !== 'string' || !stdout.trim()) return [];

  const resolvedTz = isValidTimeZone(timeZone) ? timeZone : DEFAULT_TIMEZONE;
  const clampedDays =
    Number.isInteger(days) && days >= MIN_DAYS && days <= MAX_DAYS ? days : DEFAULT_DAYS;
  const nowDate = now instanceof Date ? now : new Date(now);
  const effectiveNow = Number.isNaN(nowDate.getTime()) ? new Date() : nowDate;
  const todayStr = formatDateInTimeZone(effectiveNow, resolvedTz);
  const minDateStr = shiftDateString(todayStr, -(clampedDays - 1));

  let inDailySection = false;
  let subSection = 'none'; // 'none' | 'packages' | 'other'
  let currentDate = null;

  const deduped = new Map();

  for (const rawLine of stdout.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;

    // Detect daily section headers
    if (
      /^In-memory\s+daily\s+stats\b/i.test(line) ||
      /^Daily\s+stats\b/i.test(line) ||
      /^daily\s*:?\s*$/i.test(line) ||
      /\b(?:type|interval)\s*=\s*"?DAILY"?\b/i.test(line)
    ) {
      inDailySection = true;
      subSection = 'none';
      currentDate = extractBucketDateFromLine(line, resolvedTz);
      continue;
    }

    // Detect non-daily interval or unrelated top-level sections
    if (
      /^(?:In-memory\s+)?(?:weekly|monthly|yearly|best)(?:\s+stats\b|\s*:?\s*$)/i.test(line) ||
      /\b(?:type|interval)\s*=\s*"?(?:WEEKLY|MONTHLY|YEARLY|BEST)"?\b/i.test(line) ||
      /^user\s*=\s*\d+\b/i.test(line) ||
      /^(?:Database\s+stats|Last\s+\d+\s+hour\s+events|App\s+Standby|Usage\s+Source|Pending\s+events|Chooser\s+counts|App\s+Idle|Broadcast|Service\s+stats|In-memory\s+events)\b/i.test(
        line
      )
    ) {
      inDailySection = false;
      subSection = 'none';
      currentDate = null;
      continue;
    }

    if (!inDailySection) continue;

    // New daily interval timestamp line
    if (/\b(?:timeRange|beginTime)\s*=/i.test(line)) {
      currentDate = extractBucketDateFromLine(line, resolvedTz);
      subSection = 'none';
      continue;
    }

    // Subsection markers inside an interval
    if (/^packages\s*:?\s*$/i.test(line)) {
      subSection = 'packages';
      continue;
    }
    if (
      /^(?:configurations|event-log|events|choosers|chooser-counts|shortcuts|interactive|non-interactive|keyguard-shown|keyguard-hidden)\b/i.test(
        line
      )
    ) {
      subSection = 'other';
      continue;
    }

    if (!currentDate || subSection === 'other') continue;
    if (!/(?:^|\s)package=/.test(line)) continue;

    const rawDuration = extractQuotedOrTokenField(line, [
      'totalTimeUsed',
      'totalTimeInForeground',
      'totalTime',
    ]);
    if (rawDuration === null) continue;

    const rawPackage = extractQuotedOrTokenField(line, ['package']);
    const packageName = sanitizeText(rawPackage, MAX_PACKAGE_NAME_LEN);
    if (!packageName) continue;
    if (!includeSystem && isSystemPackage(packageName)) continue;

    const foregroundSeconds = Math.min(
      MAX_FOREGROUND_SECONDS,
      parseDurationToSeconds(rawDuration)
    );
    if (foregroundSeconds <= 0) continue;

    if (currentDate < minDateStr || currentDate > todayStr) continue;

    const rawLaunch = extractQuotedOrTokenField(line, ['appLaunchCount', 'launchCount', 'count']);
    const parsedLaunch = rawLaunch !== null && INTEGER_RE.test(rawLaunch) ? Number(rawLaunch) : 0;
    const launchCount = Math.max(
      0,
      Math.min(MAX_LAUNCH_COUNT, Number.isFinite(parsedLaunch) ? parsedLaunch : 0)
    );

    const key = `${currentDate}\u0001${packageName}`;
    const existing = deduped.get(key);
    if (existing) {
      existing.foreground_seconds = Math.max(existing.foreground_seconds, foregroundSeconds);
      existing.launch_count = Math.max(existing.launch_count, launchCount);
    } else {
      deduped.set(key, {
        date: currentDate,
        package_name: packageName,
        app_name: resolveFriendlyAppName(packageName, appNamesMap),
        foreground_seconds: foregroundSeconds,
        launch_count: launchCount,
      });
    }
  }

  return Array.from(deduped.values()).sort(compareSnapshots);
}

export function buildUsagePayload({
  snapshots = [],
  battery = null,
  osVersion = null,
  agentVersion = AGENT_VERSION,
  now = new Date(),
} = {}) {
  const nowDate = now instanceof Date ? now : new Date(now);
  if (Number.isNaN(nowDate.getTime())) {
    throw new Error('Giá trị thời gian now không hợp lệ.');
  }

  const batteryLevel =
    battery && typeof battery.battery_level === 'number' && Number.isFinite(battery.battery_level)
      ? Math.max(0, Math.min(100, Math.round(battery.battery_level)))
      : null;

  const isCharging =
    battery && typeof battery.is_charging === 'boolean' ? battery.is_charging : null;

  const cleanOsVersion = sanitizeText(osVersion, MAX_OS_VERSION_LEN) || null;
  const cleanAgentVersion = sanitizeText(agentVersion, MAX_AGENT_VERSION_LEN) || AGENT_VERSION;

  const deduped = new Map();
  if (Array.isArray(snapshots)) {
    for (const item of snapshots) {
      if (!item || typeof item !== 'object') continue;
      if (!isValidDateString(item.date)) continue;
      const pkg = sanitizeText(item.package_name, MAX_PACKAGE_NAME_LEN);
      if (!pkg) continue;
      const fgRaw = Number(item.foreground_seconds);
      if (!Number.isFinite(fgRaw) || fgRaw < 0) continue;
      const fg = Math.max(0, Math.min(MAX_FOREGROUND_SECONDS, Math.round(fgRaw)));
      const lcRaw = Number(item.launch_count ?? 0);
      const lc = Number.isFinite(lcRaw)
        ? Math.max(0, Math.min(MAX_LAUNCH_COUNT, Math.round(lcRaw)))
        : 0;
      const appName = sanitizeText(item.app_name, MAX_APP_NAME_LEN) || resolveFriendlyAppName(pkg);

      const key = `${item.date}\u0001${pkg}`;
      const existing = deduped.get(key);
      if (existing) {
        existing.foreground_seconds = Math.max(existing.foreground_seconds, fg);
        existing.launch_count = Math.max(existing.launch_count, lc);
      } else {
        deduped.set(key, {
          date: item.date,
          package_name: pkg,
          app_name: appName,
          foreground_seconds: fg,
          launch_count: lc,
        });
      }
    }
  }

  let normalizedSnapshots = Array.from(deduped.values());
  if (normalizedSnapshots.length > MAX_SNAPSHOTS_PER_BATCH) {
    normalizedSnapshots.sort((a, b) => {
      if (a.date !== b.date) return a.date > b.date ? -1 : 1;
      if (a.foreground_seconds !== b.foreground_seconds) {
        return b.foreground_seconds - a.foreground_seconds;
      }
      return a.package_name < b.package_name ? -1 : a.package_name > b.package_name ? 1 : 0;
    });
    normalizedSnapshots = normalizedSnapshots.slice(0, MAX_SNAPSHOTS_PER_BATCH);
  }
  normalizedSnapshots.sort(compareSnapshots);

  return {
    reported_at: nowDate.toISOString(),
    battery_level: batteryLevel,
    is_charging: isCharging,
    os_version: cleanOsVersion,
    agent_version: cleanAgentVersion,
    snapshots: normalizedSnapshots,
  };
}

export function parseCliArgs(argv = []) {
  const args = {
    pairCode: null,
    apiUrl: DEFAULT_API_URL,
    serial: null,
    tokenFile: DEFAULT_TOKEN_FILE,
    days: DEFAULT_DAYS,
    watchSeconds: null,
    dryRun: false,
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
    if (raw === '--dry-run') {
      args.dryRun = true;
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
      const val = readValue('--pair-code', inlineValue, indexRef).trim().toUpperCase();
      const cleaned = val.replace(/[-\s]/g, '');
      if (!PAIR_CODE_CLEAN_RE.test(cleaned)) {
        throw new Error('--pair-code phải gồm 8 ký tự chữ và số (ví dụ: ABCD-EFGH).');
      }
      args.pairCode = `${cleaned.slice(0, 4)}-${cleaned.slice(4)}`;
    } else if (flag === '--api') {
      const val = readValue('--api', inlineValue, indexRef).trim();
      if (!isValidHttpUrl(val)) {
        throw new Error('--api phải là URL http:// hoặc https:// hợp lệ.');
      }
      args.apiUrl = val.replace(/\/+$/, '');
    } else if (flag === '--serial') {
      const val = readValue('--serial', inlineValue, indexRef).trim();
      if (!val || /\s/.test(val)) {
        throw new Error('--serial không hợp lệ.');
      }
      args.serial = val;
    } else if (flag === '--token-file') {
      const val = readValue('--token-file', inlineValue, indexRef).trim();
      if (!val) {
        throw new Error('--token-file không được để trống.');
      }
      args.tokenFile = path.resolve(val);
    } else if (flag === '--days') {
      const val = readValue('--days', inlineValue, indexRef).trim();
      if (!INTEGER_RE.test(val)) {
        throw new Error(`--days phải là số nguyên từ ${MIN_DAYS} đến ${MAX_DAYS}.`);
      }
      const n = Number.parseInt(val, 10);
      if (n < MIN_DAYS || n > MAX_DAYS) {
        throw new Error(`--days phải nằm trong khoảng ${MIN_DAYS}..${MAX_DAYS}.`);
      }
      args.days = n;
    } else if (flag === '--watch') {
      const val = readValue('--watch', inlineValue, indexRef).trim();
      if (!INTEGER_RE.test(val)) {
        throw new Error(`--watch phải là số nguyên giây >= ${MIN_WATCH_SECONDS}.`);
      }
      const n = Number.parseInt(val, 10);
      if (n < MIN_WATCH_SECONDS) {
        throw new Error(`--watch phải lớn hơn hoặc bằng ${MIN_WATCH_SECONDS} giây.`);
      }
      args.watchSeconds = n;
    } else if (flag === '--dry-run' || flag === '--include-system' || flag === '--help') {
      throw new Error(`Cờ ${flag} không nhận giá trị.`);
    } else {
      throw new Error(`Cờ không được hỗ trợ: "${flag}". Dùng --help để xem hướng dẫn.`);
    }
  }

  return args;
}

export function formatDeviceName(manufacturer, model, fallbackSerial = '') {
  const cleanMfg = sanitizeText(manufacturer, 40);
  const cleanModel = sanitizeText(model, 60);
  if (cleanMfg && cleanModel) {
    if (cleanModel.toLowerCase().startsWith(cleanMfg.toLowerCase())) {
      return sanitizeText(cleanModel, MAX_DEVICE_NAME_LEN);
    }
    const brandedMfg =
      MANUFACTURER_BRAND_CASING[cleanMfg.toLowerCase()] ||
      cleanMfg[0].toUpperCase() + cleanMfg.slice(1);
    return sanitizeText(`${brandedMfg} ${cleanModel}`, MAX_DEVICE_NAME_LEN);
  }
  return (
    sanitizeText(cleanModel || cleanMfg || fallbackSerial, MAX_DEVICE_NAME_LEN) || 'Android Device'
  );
}

export function formatOsVersion(release) {
  const clean = sanitizeText(release, MAX_OS_VERSION_LEN);
  if (!clean) return null;
  if (/^android\b/i.test(clean)) return clean;
  return sanitizeText(`Android ${clean}`, MAX_OS_VERSION_LEN);
}

export function runAdbCommand(
  args,
  { serial = null, execFileImpl = execFile, timeoutMs = ADB_TIMEOUT_MS } = {}
) {
  const fullArgs = serial ? ['-s', serial, ...args] : [...args];
  return new Promise((resolve, reject) => {
    execFileImpl(
      'adb',
      fullArgs,
      {
        encoding: 'utf8',
        maxBuffer: ADB_MAX_BUFFER_BYTES,
        timeout: timeoutMs,
        windowsHide: true,
      },
      (err, stdout, stderr) => {
        if (err) {
          if (err.code === 'ENOENT') {
            reject(
              new Error(
                'Không tìm thấy lệnh "adb" trong PATH. Hãy cài đặt Android Platform Tools và thêm vào PATH.'
              )
            );
            return;
          }
          const detail = sanitizeText(stderr || err.message || '', 300);
          reject(new Error(`Lệnh ADB thất bại (adb ${fullArgs.join(' ')}): ${detail}`));
          return;
        }
        resolve(typeof stdout === 'string' ? stdout : String(stdout || ''));
      }
    );
  });
}

async function readDeviceMetadata(serial, { execFileImpl = execFile } = {}) {
  const getProp = async (prop) => {
    try {
      const out = await runAdbCommand(['shell', 'getprop', prop], { serial, execFileImpl });
      return out.trim();
    } catch {
      return '';
    }
  };

  const [manufacturer, model, release, rawTz] = await Promise.all([
    getProp('ro.product.manufacturer'),
    getProp('ro.product.model'),
    getProp('ro.build.version.release'),
    getProp('persist.sys.timezone'),
  ]);

  return {
    deviceName: formatDeviceName(manufacturer, model, serial),
    osVersion: formatOsVersion(release),
    timeZone: isValidTimeZone(rawTz) ? rawTz : DEFAULT_TIMEZONE,
  };
}

export function saveTokenFile(filePath, data) {
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true });
  const payload = {
    apiUrl: data.apiUrl,
    deviceId: String(data.deviceId),
    childId: String(data.childId),
    deviceName: data.deviceName,
    agentToken: data.agentToken,
  };
  fs.writeFileSync(filePath, `${JSON.stringify(payload, null, 2)}\n`, {
    encoding: 'utf8',
    mode: 0o600,
  });
}

export function loadTokenFile(filePath) {
  if (!fs.existsSync(filePath)) {
    throw new Error(
      `Chưa tìm thấy tệp token tại "${filePath}". Hãy ghép nối thiết bị trước bằng cờ --pair-code XXXX-XXXX.`
    );
  }
  let parsed;
  try {
    parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch {
    throw new Error(
      `Tệp token "${filePath}" không phải JSON hợp lệ. Hãy ghép nối lại bằng --pair-code.`
    );
  }
  if (!parsed || typeof parsed.agentToken !== 'string' || !parsed.agentToken.trim()) {
    throw new Error(
      `Tệp token "${filePath}" thiếu agentToken hợp lệ. Hãy ghép nối lại bằng --pair-code.`
    );
  }
  return {
    apiUrl: isValidHttpUrl(parsed.apiUrl) ? parsed.apiUrl.replace(/\/+$/, '') : DEFAULT_API_URL,
    deviceId: parsed.deviceId ? String(parsed.deviceId) : null,
    childId: parsed.childId ? String(parsed.childId) : null,
    deviceName: typeof parsed.deviceName === 'string' ? parsed.deviceName : null,
    agentToken: parsed.agentToken.trim(),
  };
}

async function postJson(url, body, { bearerToken = null, fetchImpl = fetch } = {}) {
  const headers = {
    'Content-Type': 'application/json',
    Accept: 'application/json',
  };
  if (bearerToken) {
    headers.Authorization = `Bearer ${bearerToken}`;
  }

  let res;
  try {
    res = await fetchImpl(url, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(HTTP_TIMEOUT_MS),
    });
  } catch (err) {
    throw new Error(`Không thể kết nối tới máy chủ ${url}: ${err?.message || 'Lỗi mạng'}`);
  }

  let json = null;
  try {
    json = await res.json();
  } catch {
    json = null;
  }

  if (!res.ok) {
    const code = json?.error?.code || `HTTP_${res.status}`;
    const msg = json?.error?.message || res.statusText || 'Yêu cầu thất bại';
    const error = new Error(
      res.status === 401 && code === 'INVALID_AGENT_TOKEN'
        ? 'Token thiết bị không hợp lệ hoặc đã bị thu hồi (401). Hãy tạo mã ghép nối mới trong Cài đặt và chạy lại với --pair-code.'
        : `Máy chủ trả về lỗi ${res.status} (${code}): ${msg}`
    );
    error.statusCode = res.status;
    error.apiCode = code;
    throw error;
  }

  return json;
}

function formatBatteryVi(battery) {
  if (!battery || battery.battery_level === null) return 'Không rõ';
  const chargeLabel =
    battery.is_charging === true
      ? 'Đang sạc'
      : battery.is_charging === false
        ? 'Không sạc'
        : 'Pin';
  return `${chargeLabel} · ${battery.battery_level}%`;
}

function formatMinutesVi(seconds) {
  const mins = Math.round(seconds / 60);
  if (mins < 60) return `${mins} phút`;
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return m > 0 ? `${h}g ${m}p` : `${h} giờ`;
}

export function getHelpText() {
  return [
    'KidsGuard ADB Bridge — Đồng bộ dữ liệu sử dụng thực từ thiết bị Android qua ADB',
    '',
    'Cách dùng:',
    '  npm run adb:sync -- [tùy chọn]',
    '  node src/scripts/adb-bridge.js [tùy chọn]',
    '',
    'Tùy chọn:',
    '  --pair-code <XXXX-XXXX>  Ghép nối thiết bị mới với mã từ trang Cài đặt và đồng bộ ngay',
    `  --api <url>              Địa chỉ máy chủ KidsGuard (mặc định: ${DEFAULT_API_URL})`,
    '  --serial <id>            Chọn serial thiết bị ADB cụ thể (cần khi kết nối >1 máy)',
    `  --token-file <path>      Đường dẫn tệp lưu token (mặc định: ${DEFAULT_TOKEN_FILE})`,
    `  --days <1..14>           Số ngày lịch gần nhất cần đồng bộ (mặc định: ${DEFAULT_DAYS})`,
    `  --watch <giây>           Tự động đồng bộ lặp lại mỗi N giây (>= ${MIN_WATCH_SECONDS})`,
    '  --dry-run                Chỉ đọc và in dữ liệu thực từ ADB, không gọi API hay ghi token',
    '  --include-system         Bao gồm cả gói hệ thống/launcher/bàn phím Android',
    '  --help, -h               Hiển thị hướng dẫn này',
    '',
    'Ví dụ (PowerShell):',
    '  npm run adb:sync -- --pair-code ABCD-EFGH',
    '  npm run adb:sync -- --dry-run --days 7',
    '  npm run adb:sync -- --watch 300',
  ].join('\n');
}

function sleepAbortable(ms, signal) {
  return new Promise((resolve) => {
    if (signal?.aborted) {
      resolve();
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      resolve();
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

async function collectFromDevice(args, { execFileImpl = execFile, now = new Date() } = {}) {
  const devicesOut = await runAdbCommand(['devices', '-l'], { execFileImpl });
  const device = selectAdbDevice(parseAdbDevices(devicesOut), args.serial);
  const metadata = await readDeviceMetadata(device.serial, { execFileImpl });

  let battery = { battery_level: null, is_charging: null };
  try {
    const batteryOut = await runAdbCommand(['shell', 'dumpsys', 'battery'], {
      serial: device.serial,
      execFileImpl,
    });
    battery = parseDumpsysBattery(batteryOut);
  } catch {
    battery = { battery_level: null, is_charging: null };
  }

  const usageOut = await runAdbCommand(['shell', 'dumpsys', 'usagestats'], {
    serial: device.serial,
    execFileImpl,
  });
  const snapshots = parseDumpsysUsageStats(usageOut, {
    timeZone: metadata.timeZone,
    days: args.days,
    now,
    includeSystem: args.includeSystem,
  });

  return { device, metadata, battery, snapshots };
}

export async function runSyncOnce(
  args,
  {
    hasExplicitApi = false,
    execFileImpl = execFile,
    fetchImpl = fetch,
    now = new Date(),
    log = console.log,
  } = {}
) {
  const collected = await collectFromDevice(args, { execFileImpl, now });
  const { device, metadata, battery, snapshots } = collected;
  const distinctDays = new Set(snapshots.map((s) => s.date)).size;

  if (args.dryRun) {
    const previewPayload = buildUsagePayload({
      snapshots,
      battery,
      osVersion: metadata.osVersion,
      agentVersion: AGENT_VERSION,
      now,
    });
    log(`[Dry-Run] Thiết bị: ${metadata.deviceName} (${device.serial})`);
    log(
      `[Dry-Run] Hệ điều hành: ${metadata.osVersion || 'Không rõ'} | Múi giờ: ${metadata.timeZone} | Pin: ${formatBatteryVi(battery)}`
    );
    log(
      `[Dry-Run] Đã đọc ${snapshots.length} bản ghi ứng dụng trong ${distinctDays} ngày gần nhất (không gửi lên máy chủ).`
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
    const pairBody = {
      code: args.pairCode,
      device_name: metadata.deviceName,
      platform: 'android',
      os_version: metadata.osVersion ?? null,
      agent_version: AGENT_VERSION,
    };
    const pairRes = await postJson(`${args.apiUrl}/api/devices/pair`, pairBody, { fetchImpl });
    if (!pairRes?.agent_token || !pairRes?.device?.id) {
      throw new Error('Phản hồi ghép nối từ máy chủ không hợp lệ (thiếu agent_token hoặc device).');
    }
    tokenState = {
      apiUrl: args.apiUrl,
      deviceId: String(pairRes.device.id),
      childId: String(pairRes.device.child_id),
      deviceName: pairRes.device.name || metadata.deviceName,
      agentToken: pairRes.agent_token,
    };
    saveTokenFile(args.tokenFile, tokenState);
    log(
      `Đã ghép nối thành công "${tokenState.deviceName}" (Thiết bị #${tokenState.deviceId}, Hồ sơ trẻ #${tokenState.childId}). Đã lưu token tại ${args.tokenFile}.`
    );
  } else {
    tokenState = loadTokenFile(args.tokenFile);
  }

  const effectiveApiUrl = hasExplicitApi ? args.apiUrl : tokenState.apiUrl || args.apiUrl;

  const batches = [];
  if (snapshots.length <= MAX_SNAPSHOTS_PER_BATCH) {
    batches.push(snapshots);
  } else {
    for (let i = 0; i < snapshots.length; i += MAX_SNAPSHOTS_PER_BATCH) {
      batches.push(snapshots.slice(i, i + MAX_SNAPSHOTS_PER_BATCH));
    }
  }

  const totals = {
    accepted: 0,
    ignored_stale: 0,
    alerts_created: 0,
    source_switched: false,
    device_id: tokenState.deviceId,
    child_id: tokenState.childId,
  };

  for (const batch of batches) {
    const payload = buildUsagePayload({
      snapshots: batch,
      battery,
      osVersion: metadata.osVersion,
      agentVersion: AGENT_VERSION,
      now,
    });
    const res = await postJson(`${effectiveApiUrl}/api/usage`, payload, {
      bearerToken: tokenState.agentToken,
      fetchImpl,
    });
    totals.accepted += Number(res?.accepted || 0);
    totals.ignored_stale += Number(res?.ignored_stale || 0);
    totals.alerts_created += Number(res?.alerts_created || 0);
    if (res?.source_switched) totals.source_switched = true;
    if (res?.device_id) totals.device_id = String(res.device_id);
    if (res?.child_id) totals.child_id = String(res.child_id);
  }

  const displayName = tokenState.deviceName || metadata.deviceName;
  log(
    `Đồng bộ hoàn tất — Thiết bị: ${displayName} (${metadata.osVersion || 'Android'}) | Pin: ${formatBatteryVi(battery)}`
  );
  log(
    `Dữ liệu gửi: ${distinctDays} ngày, ${snapshots.length} bản ghi ứng dụng | Kết quả: accepted=${totals.accepted}, ignored_stale=${totals.ignored_stale}, alerts_created=${totals.alerts_created}`
  );
  if (totals.source_switched) {
    log('Đã tự động chuyển nguồn dữ liệu chính của trẻ sang "Thiết bị trẻ".');
  }

  return { dryRun: false, collected, result: totals };
}

async function runCli(argv) {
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

  if (!args.watchSeconds) {
    try {
      await runSyncOnce(args, { hasExplicitApi });
    } catch (err) {
      console.error(`Lỗi: ${err.message}`);
      process.exitCode = 1;
    }
    return;
  }

  const controller = new AbortController();
  const handleSignal = () => {
    if (!controller.signal.aborted) {
      console.log('\nĐang dừng chế độ theo dõi ADB Bridge...');
      controller.abort();
    }
  };
  process.on('SIGINT', handleSignal);
  process.on('SIGTERM', handleSignal);

  try {
    let currentArgs = args;
    let firstRun = true;
    while (!controller.signal.aborted) {
      try {
        await runSyncOnce(currentArgs, { hasExplicitApi, now: new Date() });
        // After successful initial pairing, subsequent watch cycles reuse the saved token file
        if (currentArgs.pairCode) {
          currentArgs = { ...currentArgs, pairCode: null };
        }
      } catch (err) {
        console.error(`Lỗi đồng bộ: ${err.message}`);
        if (firstRun && currentArgs.pairCode) {
          process.exitCode = 1;
          break;
        }
        if (err?.statusCode === 401 && err?.apiCode === 'INVALID_AGENT_TOKEN') {
          process.exitCode = 1;
          break;
        }
      }
      firstRun = false;
      if (controller.signal.aborted) break;
      console.log(
        `Đang chờ ${currentArgs.watchSeconds} giây cho lần đồng bộ tiếp theo (Ctrl+C để dừng)...`
      );
      await sleepAbortable(currentArgs.watchSeconds * 1000, controller.signal);
    }
  } finally {
    process.off('SIGINT', handleSignal);
    process.off('SIGTERM', handleSignal);
  }
}

const isCliEntry =
  process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isCliEntry) {
  await runCli(process.argv.slice(2));
}
