import { execFile } from 'node:child_process';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  formatDateInTimeZone,
  isValidDateString,
  isValidTimeZone,
  shiftDateString,
} from '../lib/timezone.js';
import { hasNullByte } from '../lib/validation.js';
import {
  DEFAULT_API_URL,
  DEFAULT_MAX_ATTEMPTS,
  DEFAULT_RETRY_BASE_MS,
  DEFAULT_TIMEZONE,
  DEFAULT_TOKEN_FILE,
  MAX_APP_NAME_LEN,
  MAX_FOREGROUND_SECONDS,
  MAX_LAUNCH_COUNT,
  MAX_OS_VERSION_LEN,
  MAX_PACKAGE_NAME_LEN,
  MAX_SNAPSHOTS_PER_BATCH,
  REPO_ROOT,
  buildUsagePayload as buildSharedUsagePayload,
  checkAgentToken,
  checkServerHealth,
  compareSnapshots,
  formatBatteryVi,
  formatMinutesVi,
  loadTokenFile,
  normalizeApiBase,
  normalizePairCode,
  pairWithServer,
  pushUsageBatches,
  readTokenFileOptional,
  resolveCliArgv,
  sanitizeText,
  saveTokenFile,
  sleepAbortable,
} from './lib/bridge-client.js';

export {
  DEFAULT_API_URL,
  DEFAULT_TIMEZONE,
  DEFAULT_TOKEN_FILE,
  REPO_ROOT,
  loadTokenFile,
  saveTokenFile,
};

export const DEFAULT_DAYS = 7;
export const MIN_DAYS = 1;
export const MAX_DAYS = 14;
export const MIN_WATCH_SECONDS = 30;
export const AGENT_VERSION = 'adb-bridge/1.1.0';

const MAX_DEVICE_NAME_LEN = 80;
const ADB_MAX_BUFFER_BYTES = 32 * 1024 * 1024;
const ADB_TIMEOUT_MS = 30_000;

const INTEGER_RE = /^\d+$/;
const DURATION_COLON_HMS_RE = /^(?:(\d+)d\s+)?(\d+):(\d{1,2}):(\d{1,2})(?:\.(\d+))?$/i;
const DURATION_COLON_MS_RE = /^(\d+):(\d{1,2})(?:\.(\d+))?$/;
const DURATION_UNITS_FULL_RE = /^\+?(?:\s*\d+(?:\.\d+)?\s*(?:ms|d|h|m|s))+$/i;
const DURATION_UNIT_TOKEN_RE = /(\d+(?:\.\d+)?)\s*(ms|d|h|m|s)/gi;
const HOSTNAME_RE =
  /^[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(?:\.[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)*$/;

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

const GENERIC_PREFIX_TLDS = new Set([
  'com',
  'org',
  'net',
  'io',
  'vn',
  'edu',
  'gov',
  'app',
  'tv',
  'us',
  'ch',
]);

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

export function validateAdbConnectTarget(raw) {
  if (typeof raw !== 'string' || hasNullByte(raw)) {
    throw new Error('--connect phải có định dạng host:port hợp lệ (ví dụ: 192.168.1.42:5555).');
  }
  const trimmed = raw.trim();
  if (!trimmed || /\s/.test(trimmed) || trimmed.startsWith('-')) {
    throw new Error('--connect phải có định dạng host:port hợp lệ (ví dụ: 192.168.1.42:5555).');
  }

  let host;
  let portStr;

  if (trimmed.startsWith('[')) {
    const match = /^\[([^\]]+)\]:(\d+)$/.exec(trimmed);
    if (!match) {
      throw new Error('--connect IPv6 phải có dạng [host]:port (ví dụ: [::1]:5555).');
    }
    host = match[1];
    portStr = match[2];
    if (!net.isIPv6(host)) {
      throw new Error(`--connect có địa chỉ IPv6 không hợp lệ: "${host}".`);
    }
  } else {
    const colonIdx = trimmed.lastIndexOf(':');
    if (colonIdx <= 0 || trimmed.indexOf(':') !== colonIdx) {
      throw new Error('--connect phải có định dạng host:port hợp lệ (ví dụ: 192.168.1.42:5555).');
    }
    host = trimmed.slice(0, colonIdx);
    portStr = trimmed.slice(colonIdx + 1);

    if (host.length > 253) {
      throw new Error('--connect có tên máy chủ quá dài.');
    }
    if (!net.isIPv4(host) && !HOSTNAME_RE.test(host)) {
      throw new Error(`--connect có địa chỉ hoặc tên máy chủ không hợp lệ: "${host}".`);
    }
  }

  if (!/^[1-9]\d{0,4}$/.test(portStr)) {
    throw new Error('--connect có cổng không hợp lệ (phải từ 1 đến 65535).');
  }
  const port = Number.parseInt(portStr, 10);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('--connect có cổng không hợp lệ (phải từ 1 đến 65535).');
  }

  return trimmed.startsWith('[') ? `[${host}]:${port}` : `${host}:${port}`;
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

function extractTimeOfDayMinutes(rawToken) {
  if (typeof rawToken !== 'string') return null;
  const match = /\b(\d{1,2}):(\d{2})(?::(\d{2}))?(?:\s*([AP]M))?\b/i.exec(rawToken);
  if (!match) return null;
  let hour = Number.parseInt(match[1], 10);
  const minute = Number.parseInt(match[2], 10);
  const ampm = match[4]?.toUpperCase();
  if (ampm === 'PM' && hour < 12) hour += 12;
  else if (ampm === 'AM' && hour === 12) hour = 0;
  if (hour < 0 || hour > 23 || minute < 0 || minute > 59) return null;
  return hour * 60 + minute;
}

function parseExactEpochMs(rawToken) {
  if (!rawToken) return null;
  const token = rawToken.trim();
  if (!token) return null;

  if (/^\d{12,13}$/.test(token)) {
    const ms = Number(token);
    if (Number.isFinite(ms) && ms >= 946_684_800_000) {
      return ms;
    }
    return null;
  }

  // ISO timestamp with T or space + explicit Z / offset / GMT+offset / UTC
  const isoTzMatch =
    /^(\d{4}-\d{2}-\d{2})[T\s](\d{2}:\d{2}:\d{2}(?:\.\d+)?)\s*(Z|UTC|GMT[+-]\d{2}:?\d{2}|[+-]\d{2}:?\d{2})\b/i.exec(
      token
    );
  if (isoTzMatch) {
    let tzPart = isoTzMatch[3].toUpperCase();
    if (tzPart === 'UTC') tzPart = 'Z';
    else if (tzPart.startsWith('GMT')) tzPart = tzPart.slice(3);
    if (/^[+-]\d{4}$/.test(tzPart)) {
      tzPart = `${tzPart.slice(0, 3)}:${tzPart.slice(3)}`;
    }
    const dt = new Date(`${isoTzMatch[1]}T${isoTzMatch[2]}${tzPart}`);
    if (!Number.isNaN(dt.getTime())) {
      return dt.getTime();
    }
  }

  return null;
}

function parseSlashDateParts(rawToken) {
  if (!rawToken) return null;
  let token = rawToken.trim();
  token = token.replace(/^\d{1,2}:\d{2}(?::\d{2})?(?:\s*[AP]M)?[,\s]+/i, '');
  const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})\b/.exec(token);
  if (!m) return null;
  return {
    first: Number.parseInt(m[1], 10),
    second: Number.parseInt(m[2], 10),
    year: m[3],
  };
}

function formatYmd(year, month, day) {
  const candidate = `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  return isValidDateString(candidate) && candidate >= '2000-01-01' ? candidate : null;
}

function parseDateToken(rawToken, timeZone, { preferDayFirst = false } = {}) {
  if (!rawToken) return null;
  let token = rawToken.trim();
  if (!token) return null;

  // 1. Exact epoch-ms or explicit-timezone ISO timestamp -> convert into target timeZone
  const exactMs = parseExactEpochMs(token);
  if (exactMs !== null) {
    const formatted = formatDateInTimeZone(new Date(exactMs), timeZone);
    return formatted >= '2000-01-01' ? formatted : null;
  }

  // Strip optional leading weekday (e.g., "Sun, ", "CN, ", "Th 2, ") or leading time ("14:20:00 20/12/2026")
  token = token.replace(/^(?:[A-Za-zÀ-ỹ]{2,9}\.?(?:\s+\d)?,\s+)/u, '');
  token = token.replace(/^\d{1,2}:\d{2}(?::\d{2})?(?:\s*[AP]M)?[,\s]+/i, '');

  // 2. Local YYYY-M-D or YYYY/M/D or YYYY.M.D
  const ymdMatch = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})\b/.exec(token);
  if (ymdMatch) {
    return formatYmd(ymdMatch[1], ymdMatch[2], ymdMatch[3]);
  }

  // 3. CJK localized dates: 2026年12月20日 / 2026년 12월 20일
  const cjkMatch = /^(\d{4})\s*[년年]\s*(\d{1,2})\s*[월月]\s*(\d{1,2})\s*[일日]?/.exec(token);
  if (cjkMatch) {
    return formatYmd(cjkMatch[1], cjkMatch[2], cjkMatch[3]);
  }

  // 4. Vietnamese ICU medium date: "20 thg 12, 2026" or "20 thg 12 2026" or "20 tháng 12, 2026"
  const viMatch = /^(\d{1,2})\s+(?:thg|tháng)\s+(\d{1,2}),?\s*(\d{4})\b/i.exec(token);
  if (viMatch) {
    return formatYmd(viMatch[3], viMatch[2], viMatch[1]);
  }

  // 5. Dotted European DD.MM.YYYY
  const dotMatch = /^(\d{1,2})\.(\d{1,2})\.(\d{4})\b/.exec(token);
  if (dotMatch) {
    return formatYmd(dotMatch[3], dotMatch[2], dotMatch[1]);
  }

  // 6. Slash date MM/DD/YYYY (US Android locale) or DD/MM/YYYY (vi-VN / en-GB)
  const slashMatch = /^(\d{1,2})\/(\d{1,2})\/(\d{4})\b/.exec(token);
  if (slashMatch) {
    const first = Number.parseInt(slashMatch[1], 10);
    const second = Number.parseInt(slashMatch[2], 10);
    const year = slashMatch[3];
    if (first > 12 && second >= 1 && second <= 12) {
      return formatYmd(year, second, first);
    }
    if (second > 12 && first >= 1 && first <= 12) {
      return formatYmd(year, first, second);
    }
    return preferDayFirst ? formatYmd(year, second, first) : formatYmd(year, first, second);
  }

  // 7. Named month: "Dec 20, 2026" or "20 Dec 2026"
  const mdyNamedMatch = /^([A-Za-z]{3})[a-z]*\.?\s+(\d{1,2}),?\s*(\d{4})\b/.exec(token);
  if (mdyNamedMatch) {
    const mm = MONTH_ABBR_MAP[mdyNamedMatch[1].toLowerCase()];
    if (mm) {
      return formatYmd(mdyNamedMatch[3], mm, mdyNamedMatch[2]);
    }
  }

  const dmyNamedMatch = /^(\d{1,2})\s+([A-Za-z]{3})[a-z]*\.?,?\s*(\d{4})\b/.exec(token);
  if (dmyNamedMatch) {
    const mm = MONTH_ABBR_MAP[dmyNamedMatch[2].toLowerCase()];
    if (mm) {
      return formatYmd(dmyNamedMatch[3], mm, dmyNamedMatch[1]);
    }
  }

  return null;
}

function extractBucketDateFromLine(line, timeZone) {
  const timeRangeMatch = /\btimeRange\s*=\s*(?:"([^"]+)"|'([^']+)'|([^\s,;]+))/i.exec(line);
  if (timeRangeMatch) {
    const rawRange = (timeRangeMatch[1] || timeRangeMatch[2] || timeRangeMatch[3] || '').trim();
    const parts = rawRange.split(/\s+[-–—]\s+|\s+to\s+/i);
    const startPart = parts[0]?.trim() || rawRange;
    const endPart = parts.length > 1 ? parts[parts.length - 1]?.trim() : null;

    // Exact epoch/ISO-tz midpoint handles midnight clock-skew & DST boundaries cleanly
    const startMs = parseExactEpochMs(startPart);
    const endMs = endPart ? parseExactEpochMs(endPart) : null;
    if (startMs !== null && endMs !== null && endMs > startMs && endMs - startMs <= 172_800_000) {
      const midDate = formatDateInTimeZone(new Date(Math.round((startMs + endMs) / 2)), timeZone);
      if (midDate >= '2000-01-01') return midDate;
    }

    // Disambiguate DD/MM/YYYY vs MM/DD/YYYY when start & end span consecutive days
    let preferDayFirst = false;
    if (endPart) {
      const sParts = parseSlashDateParts(startPart);
      const eParts = parseSlashDateParts(endPart);
      if (sParts && eParts && sParts.year === eParts.year) {
        if (sParts.first !== eParts.first && sParts.second === eParts.second) {
          preferDayFirst = true;
        }
      }
    }

    const startDate = parseDateToken(startPart, timeZone, { preferDayFirst });
    if (!startDate) return null;

    // Clock-skew / DST boundary guard: if bucket starts >= 23:00 on day D and ends > 00:05 on day D+1,
    // the bucket actually represents day D+1.
    if (endPart) {
      const endDate = parseDateToken(endPart, timeZone, { preferDayFirst });
      if (endDate && endDate === shiftDateString(startDate, 1)) {
        const startMin = extractTimeOfDayMinutes(startPart);
        const endMin = extractTimeOfDayMinutes(endPart);
        if (startMin !== null && startMin >= 23 * 60 && endMin !== null && endMin >= 5) {
          return endDate;
        }
      }
    }

    return startDate;
  }

  const beginTimeMatch = /\bbeginTime\s*=\s*(?:"([^"]+)"|'([^']+)'|([^\s,;]+))/i.exec(line);
  if (beginTimeMatch) {
    const rawBegin = (beginTimeMatch[1] || beginTimeMatch[2] || beginTimeMatch[3] || '').trim();
    const endTimeMatch = /\bendTime\s*=\s*(?:"([^"]+)"|'([^']+)'|([^\s,;]+))/i.exec(line);
    const rawEnd = endTimeMatch
      ? (endTimeMatch[1] || endTimeMatch[2] || endTimeMatch[3] || '').trim()
      : null;

    const startMs = parseExactEpochMs(rawBegin);
    const endMs = rawEnd ? parseExactEpochMs(rawEnd) : null;
    if (startMs !== null && endMs !== null && endMs > startMs && endMs - startMs <= 172_800_000) {
      const midDate = formatDateInTimeZone(new Date(Math.round((startMs + endMs) / 2)), timeZone);
      if (midDate >= '2000-01-01') return midDate;
    }

    const startDate = parseDateToken(rawBegin, timeZone);
    if (!startDate) return null;

    if (rawEnd) {
      const endDate = parseDateToken(rawEnd, timeZone);
      if (endDate && endDate === shiftDateString(startDate, 1)) {
        const startMin = extractTimeOfDayMinutes(rawBegin);
        const endMin = extractTimeOfDayMinutes(rawEnd);
        if (startMin !== null && startMin >= 23 * 60 && endMin !== null && endMin >= 5) {
          return endDate;
        }
      }
    }

    return startDate;
  }

  return null;
}

function extractQuotedOrTokenField(line, fieldNames) {
  for (const name of fieldNames) {
    const re = new RegExp(`(?:^|[\\s,;])${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s,;]+))`);
    const match = re.exec(line);
    if (match) {
      const value = match[1] ?? match[2] ?? match[3] ?? '';
      if (value !== '') return value;
    }
  }
  return null;
}

function extractAllDurationFields(line) {
  const fields = ['totalTimeUsed', 'totalTimeInForeground', 'totalTime'];
  const values = [];
  for (const name of fields) {
    const val = extractQuotedOrTokenField(line, [name]);
    if (val !== null) {
      values.push(val);
    }
  }
  return values;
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
  let sawBucketHeader = false;
  let pendingEntry = null;

  const deduped = new Map();

  function flushPendingEntry() {
    if (!pendingEntry) return;
    const entry = pendingEntry;
    pendingEntry = null;

    if (!entry.packageName) return;
    if (!includeSystem && isSystemPackage(entry.packageName)) return;

    // Resolve date: prefer explicit bucket date; fall back to lastTimeUsed ONLY when
    // no explicit timeRange/beginTime header existed in this daily section.
    let resolvedDate = entry.bucketDate;
    if (!resolvedDate && !entry.hadExplicitBucketHeader && entry.rawLastTimeUsed) {
      resolvedDate = parseDateToken(entry.rawLastTimeUsed, resolvedTz);
    }
    if (!resolvedDate) return;
    if (resolvedDate < minDateStr || resolvedDate > todayStr) return;

    if (entry.rawDurations.length === 0) return;
    let foregroundSeconds = 0;
    for (const rawDur of entry.rawDurations) {
      const secs = parseDurationToSeconds(rawDur);
      if (secs > 0) {
        foregroundSeconds = secs;
        break;
      }
    }
    foregroundSeconds = Math.min(MAX_FOREGROUND_SECONDS, foregroundSeconds);
    if (foregroundSeconds <= 0) return;

    const parsedLaunch =
      entry.rawLaunch !== null && INTEGER_RE.test(entry.rawLaunch) ? Number(entry.rawLaunch) : 0;
    const launchCount = Math.max(
      0,
      Math.min(MAX_LAUNCH_COUNT, Number.isFinite(parsedLaunch) ? parsedLaunch : 0)
    );

    const key = `${resolvedDate}\u0001${entry.packageName}`;
    const existing = deduped.get(key);
    if (existing) {
      existing.foreground_seconds = Math.max(existing.foreground_seconds, foregroundSeconds);
      existing.launch_count = Math.max(existing.launch_count, launchCount);
    } else {
      deduped.set(key, {
        date: resolvedDate,
        package_name: entry.packageName,
        app_name: resolveFriendlyAppName(entry.packageName, appNamesMap),
        foreground_seconds: foregroundSeconds,
        launch_count: launchCount,
      });
    }
  }

  for (const rawLine of stdout.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;

    // Detect daily section headers
    if (
      /^In-memory\s+daily\s+stats\b/i.test(line) ||
      /^Daily\s+stats\b/i.test(line) ||
      /^Interval\s+DAILY\b/i.test(line) ||
      /^daily\s*:?\s*$/i.test(line) ||
      /\b(?:type|interval)\s*=\s*"?DAILY"?\b/i.test(line)
    ) {
      flushPendingEntry();
      inDailySection = true;
      subSection = 'none';
      const hasInlineRange = /\b(?:timeRange|beginTime)\s*=/i.test(line);
      sawBucketHeader = hasInlineRange;
      currentDate = hasInlineRange ? extractBucketDateFromLine(line, resolvedTz) : null;
      continue;
    }

    // Detect non-daily interval or unrelated top-level sections
    if (
      /^(?:In-memory\s+)?(?:weekly|monthly|yearly|best)(?:\s+stats\b|\s*:?\s*$)/i.test(line) ||
      /^Interval\s+(?:WEEKLY|MONTHLY|YEARLY|BEST)\b/i.test(line) ||
      /\b(?:type|interval)\s*=\s*"?(?:WEEKLY|MONTHLY|YEARLY|BEST)"?\b/i.test(line) ||
      /^user\s*=\s*\d+\b/i.test(line) ||
      /^(?:Database\s+stats|Last\s+\d+\s+hour\s+events|App\s+Standby|Usage\s+Source|Pending\s+events|Chooser\s+counts|App\s+Idle|Broadcast|Service\s+stats|In-memory\s+events)\b/i.test(
        line
      )
    ) {
      flushPendingEntry();
      inDailySection = false;
      subSection = 'none';
      currentDate = null;
      sawBucketHeader = false;
      continue;
    }

    if (!inDailySection) continue;

    // New daily interval timestamp line
    if (/\b(?:timeRange|beginTime)\s*=/i.test(line)) {
      flushPendingEntry();
      sawBucketHeader = true;
      currentDate = extractBucketDateFromLine(line, resolvedTz);
      subSection = 'none';
      continue;
    }

    // Subsection markers inside an interval
    if (/^packages\s*:?\s*$/i.test(line)) {
      flushPendingEntry();
      subSection = 'packages';
      continue;
    }
    if (
      /^(?:configurations|event-log|events|choosers|chooser-counts|shortcuts|interactive|non-interactive|keyguard-shown|keyguard-hidden)\b/i.test(
        line
      )
    ) {
      flushPendingEntry();
      subSection = 'other';
      continue;
    }

    if (subSection === 'other') continue;

    // Start of a package record (single-line or multi-line)
    if (/(?:^|[\s,;])package\s*=/.test(line)) {
      flushPendingEntry();
      const rawPackage = extractQuotedOrTokenField(line, ['package']);
      const packageName = sanitizeText(rawPackage, MAX_PACKAGE_NAME_LEN);
      if (!packageName) continue;

      pendingEntry = {
        packageName,
        bucketDate: currentDate,
        hadExplicitBucketHeader: sawBucketHeader,
        rawDurations: extractAllDurationFields(line),
        rawLaunch: extractQuotedOrTokenField(line, ['appLaunchCount', 'launchCount', 'count']),
        rawLastTimeUsed: extractQuotedOrTokenField(line, ['lastTimeUsed', 'lastTime']),
      };
      continue;
    }

    // Continuation line for multi-line package records
    if (
      pendingEntry &&
      !/^(?:config|time|type|chooser|shortcut|user)\s*=/i.test(line)
    ) {
      const moreDurations = extractAllDurationFields(line);
      if (moreDurations.length > 0) {
        pendingEntry.rawDurations.push(...moreDurations);
      }
      if (pendingEntry.rawLaunch === null) {
        const launch = extractQuotedOrTokenField(line, ['appLaunchCount', 'launchCount', 'count']);
        if (launch !== null) pendingEntry.rawLaunch = launch;
      }
      if (pendingEntry.rawLastTimeUsed === null) {
        const lastUsed = extractQuotedOrTokenField(line, ['lastTimeUsed', 'lastTime']);
        if (lastUsed !== null) pendingEntry.rawLastTimeUsed = lastUsed;
      }
    }
  }

  flushPendingEntry();
  return Array.from(deduped.values()).sort(compareSnapshots);
}

export function buildUsagePayload({
  snapshots = [],
  battery = null,
  osVersion = null,
  agentVersion = AGENT_VERSION,
  now = new Date(),
} = {}) {
  return buildSharedUsagePayload({
    snapshots,
    battery,
    osVersion,
    agentVersion: sanitizeText(agentVersion, 40) || AGENT_VERSION,
    now,
    capToBatchLimit: true,
    fallbackAppName: resolveFriendlyAppName,
  });
}

export function parseCliArgs(argv = []) {
  const args = {
    pairCode: null,
    apiUrl: DEFAULT_API_URL,
    serial: null,
    connect: null,
    tokenFile: DEFAULT_TOKEN_FILE,
    days: DEFAULT_DAYS,
    watchSeconds: null,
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
    } else if (flag === '--serial') {
      const val = readValue('--serial', inlineValue, indexRef).trim();
      if (!val || /\s/.test(val) || val.startsWith('-')) {
        throw new Error('--serial không hợp lệ.');
      }
      args.serial = val;
    } else if (flag === '--connect') {
      args.connect = validateAdbConnectTarget(readValue('--connect', inlineValue, indexRef));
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
    } else if (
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

export async function connectWirelessAdb(target, { execFileImpl = execFile } = {}) {
  const validated = validateAdbConnectTarget(target);
  const stdout = await runAdbCommand(['connect', validated], { execFileImpl });
  const text = stdout.trim();

  if (/\b(?:unable to connect|failed to connect|cannot connect|refused|timed out)\b/i.test(text)) {
    throw new Error(
      `Không thể kết nối ADB không dây tới ${validated}: ${sanitizeText(text, 240)}. Hãy bật Gỡ lỗi không dây (Wireless Debugging) hoặc chạy "adb tcpip 5555" cùng mạng Wi-Fi.`
    );
  }
  if (!/\bconnected to\b/i.test(text)) {
    throw new Error(
      `Kết nối ADB không dây tới ${validated} chưa thành công: ${sanitizeText(text || 'Không có phản hồi', 240)}.`
    );
  }

  return { target: validated, message: text };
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
    '  --connect <host:port>    Kết nối ADB không dây qua Wi-Fi trước khi đọc dữ liệu',
    '  --serial <id>            Chọn serial thiết bị ADB cụ thể (cần khi kết nối >1 máy)',
    `  --token-file <path>      Đường dẫn tệp lưu token (mặc định: ${DEFAULT_TOKEN_FILE})`,
    `  --days <1..14>           Số ngày lịch gần nhất cần đồng bộ (mặc định: ${DEFAULT_DAYS})`,
    `  --watch <giây>           Tự động đồng bộ lặp lại mỗi N giây (>= ${MIN_WATCH_SECONDS})`,
    '  --dry-run                Chỉ đọc và in dữ liệu thực từ ADB, không gọi API hay ghi token',
    '  --diagnose               Kiểm tra adb, thiết bị kết nối, máy chủ /api/health và token',
    '  --include-system         Bao gồm cả gói hệ thống/launcher/bàn phím Android',
    '  --help, -h               Hiển thị hướng dẫn này',
    '',
    'Ví dụ (PowerShell):',
    '  npm run adb:sync -- --diagnose',
    '  npm run adb:sync -- --connect 192.168.1.42:5555 --dry-run',
    '  npm run adb:sync -- --pair-code ABCD-EFGH',
    '  npm run adb:sync -- --watch 300',
  ].join('\n');
}

export async function runDiagnose(
  args,
  { hasExplicitApi = false, execFileImpl = execFile, fetchImpl = fetch, log = console.log } = {}
) {
  log('=== KidsGuard ADB Bridge — Chẩn đoán hệ thống ===');

  // 1. Check adb binary
  const adbCheck = { available: false, version: null, error: null };
  try {
    const verOut = await runAdbCommand(['version'], { execFileImpl });
    const firstLine = verOut.split(/\r?\n/).find((l) => l.trim()) || 'adb';
    adbCheck.available = true;
    adbCheck.version = firstLine.trim();
    log(`[OK] ADB binary: ${adbCheck.version}`);
  } catch (err) {
    adbCheck.error = err.message;
    log(`[LỖI] ADB binary: ${err.message}`);
  }

  // 2. Optional wireless ADB connect
  let wirelessConnect = null;
  if (adbCheck.available && args.connect) {
    try {
      const res = await connectWirelessAdb(args.connect, { execFileImpl });
      wirelessConnect = { ok: true, target: res.target, message: res.message };
      log(`[OK] ADB Wi-Fi (${res.target}): ${res.message}`);
    } catch (err) {
      wirelessConnect = { ok: false, target: args.connect, message: err.message };
      log(`[LỖI] ADB Wi-Fi (${args.connect}): ${err.message}`);
    }
  }

  // 3. List connected devices
  const devicesCheck = { list: [], onlineCount: 0, error: null };
  if (adbCheck.available) {
    try {
      const out = await runAdbCommand(['devices', '-l'], { execFileImpl });
      const list = parseAdbDevices(out);
      devicesCheck.list = list;
      devicesCheck.onlineCount = list.filter((d) => d.state === 'device').length;

      if (list.length === 0) {
        log('[CẢNH BÁO] Thiết bị Android: Chưa phát hiện thiết bị nào qua ADB.');
      } else {
        log(
          `[${devicesCheck.onlineCount > 0 ? 'OK' : 'CẢNH BÁO'}] Thiết bị Android: ${list.length} phát hiện (${devicesCheck.onlineCount} sẵn sàng):`
        );
        for (const d of list) {
          const modelPart = d.model ? ` · model=${d.model.replace(/_/g, ' ')}` : '';
          log(`  - ${d.serial} [${d.state}]${modelPart}`);
        }
        if (list.some((d) => d.state === 'unauthorized')) {
          log('  Gợi ý: Mở khóa điện thoại và nhấn "Cho phép gỡ lỗi USB" cho máy đang unauthorized.');
        }
        if (list.some((d) => d.state === 'offline')) {
          log('  Gợi ý: Thử rút/cắm lại cáp USB hoặc chạy "adb kill-server; adb start-server".');
        }
      }
    } catch (err) {
      devicesCheck.error = err.message;
      log(`[LỖI] Liệt kê thiết bị ADB: ${err.message}`);
    }
  }

  // 4. Read token file & resolve effective API URL
  const tokenFileState = readTokenFileOptional(args.tokenFile);
  const effectiveApiUrl = hasExplicitApi
    ? args.apiUrl
    : tokenFileState.data?.apiUrl || args.apiUrl;

  // 5. Server health check
  const server = await checkServerHealth({ apiBase: effectiveApiUrl, fetchImpl });
  if (server.ok) {
    log(
      `[OK] Máy chủ KidsGuard (${effectiveApiUrl}/api/health): HTTP ${server.status}, db=${server.db || 'ok'} (${server.latencyMs}ms)`
    );
  } else {
    log(`[LỖI] Máy chủ KidsGuard (${effectiveApiUrl}/api/health): ${server.error}`);
  }

  // 6. Token file & server validity check
  const token = {
    path: args.tokenFile,
    exists: tokenFileState.exists,
    deviceId: tokenFileState.data?.deviceId || null,
    childId: tokenFileState.data?.childId || null,
    deviceName: tokenFileState.data?.deviceName || null,
    valid: null,
    message: null,
  };

  if (!tokenFileState.exists) {
    token.message = 'Chưa có tệp token. Hãy ghép nối bằng --pair-code XXXX-XXXX.';
    log(`[CẢNH BÁO] Token (${args.tokenFile}): ${token.message}`);
  } else if (tokenFileState.error) {
    token.valid = false;
    token.message = tokenFileState.error;
    log(`[LỖI] Token (${args.tokenFile}): ${tokenFileState.error}`);
  } else if (!server.ok) {
    token.message = 'Đã đọc tệp token cục bộ nhưng không thể xác minh vì máy chủ chưa phản hồi.';
    log(`[CẢNH BÁO] Token (${args.tokenFile}): ${token.message}`);
  } else {
    const verify = await checkAgentToken({
      apiBase: effectiveApiUrl,
      agentToken: tokenFileState.data.agentToken,
      fetchImpl,
    });
    token.valid = verify.valid;
    token.message = verify.message;
    const tag = verify.valid === true ? 'OK' : verify.valid === false ? 'LỖI' : 'CẢNH BÁO';
    log(
      `[${tag}] Token (${token.deviceName || 'Thiết bị'} #${token.deviceId || '?'}): ${verify.message}`
    );
  }

  const ready =
    adbCheck.available &&
    devicesCheck.onlineCount > 0 &&
    server.ok &&
    token.exists &&
    token.valid === true;

  return {
    ready,
    adb: adbCheck,
    wirelessConnect,
    devices: devicesCheck,
    apiUrl: effectiveApiUrl,
    server,
    token,
  };
}

async function collectFromDevice(args, { execFileImpl = execFile, now = new Date() } = {}) {
  let connectedTarget = null;
  if (args.connect) {
    const res = await connectWirelessAdb(args.connect, { execFileImpl });
    connectedTarget = res.target;
  }

  const devicesOut = await runAdbCommand(['devices', '-l'], { execFileImpl });
  const parsedDevices = parseAdbDevices(devicesOut);
  const preferredSerial =
    args.serial ||
    (connectedTarget && parsedDevices.some((d) => d.serial === connectedTarget)
      ? connectedTarget
      : null);

  const device = selectAdbDevice(parsedDevices, preferredSerial);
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
    sleepImpl = sleepAbortable,
    maxAttempts = DEFAULT_MAX_ATTEMPTS,
    baseDelayMs = DEFAULT_RETRY_BASE_MS,
    now = new Date(),
    log = console.log,
    signal,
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
    const pairRes = await pairWithServer({
      apiBase: args.apiUrl,
      pairCode: args.pairCode,
      deviceName: metadata.deviceName,
      platform: 'android',
      osVersion: metadata.osVersion ?? null,
      agentVersion: AGENT_VERSION,
      fetchImpl,
      signal,
    });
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

  const totals = await pushUsageBatches({
    apiBase: effectiveApiUrl,
    agentToken: tokenState.agentToken,
    snapshots,
    battery,
    osVersion: metadata.osVersion,
    agentVersion: AGENT_VERSION,
    now,
    batchSize: MAX_SNAPSHOTS_PER_BATCH,
    maxAttempts,
    baseDelayMs,
    fetchImpl,
    sleepImpl,
    signal,
    fallbackAppName: resolveFriendlyAppName,
  });

  if (!totals.device_id) totals.device_id = tokenState.deviceId;
  if (!totals.child_id) totals.child_id = tokenState.childId;

  const displayName = tokenState.deviceName || metadata.deviceName;
  log(
    `Đồng bộ hoàn tất — Thiết bị: ${displayName} (${metadata.osVersion || 'Android'}) | Pin: ${formatBatteryVi(battery)}`
  );
  log(
    `Dữ liệu gửi: ${distinctDays} ngày, ${snapshots.length} bản ghi (${totals.batches_sent} gói) | Kết quả: accepted=${totals.accepted}, ignored_stale=${totals.ignored_stale}, alerts_created=${totals.alerts_created}`
  );
  if (totals.source_switched) {
    log('Đã tự động chuyển nguồn dữ liệu chính của trẻ sang "Thiết bị trẻ".');
  }

  return { dryRun: false, collected, result: totals };
}

async function runCli(argv) {
  const effectiveArgv = resolveCliArgv(argv, {
    booleanFlags: ['dry-run', 'diagnose', 'include-system'],
    valueFlags: ['pair-code', 'api', 'serial', 'connect', 'token-file', 'days', 'watch'],
  });
  let args;
  try {
    args = parseCliArgs(effectiveArgv);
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

  const hasExplicitApi = effectiveArgv.some(
    (token) => token === '--api' || token.startsWith('--api=')
  );

  if (args.diagnose) {
    await runDiagnose(args, { hasExplicitApi });
    return;
  }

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
        await runSyncOnce(currentArgs, {
          hasExplicitApi,
          now: new Date(),
          signal: controller.signal,
        });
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
