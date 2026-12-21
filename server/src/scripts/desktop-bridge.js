import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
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
  compareSnapshots,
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
  writeJsonAtomic,
} from './lib/bridge-client.js';

export { REPO_ROOT, DEFAULT_API_URL, DEFAULT_TIMEZONE, MAX_PAYLOAD_BYTES };
export const DEFAULT_TOKEN_FILE = path.join(REPO_ROOT, '.local-desktop-agent-token.json');
export const DEFAULT_STATE_FILE = path.join(REPO_ROOT, '.local-desktop-usage.json');
export const AGENT_VERSION = 'desktop-bridge/1.0.0';
export const DEFAULT_DAYS = 7;
export const MIN_DAYS = 1;
export const MAX_DAYS = 14;
export const DEFAULT_SAMPLE_SECONDS = 15;
export const MIN_SAMPLE_SECONDS = 5;
export const MAX_SAMPLE_SECONDS = 300;
export const MIN_WATCH_SECONDS = 30;
export const APPLE_COCOA_EPOCH_OFFSET_SECONDS = 978_307_200;

const EXEC_TIMEOUT_MS = 15_000;
const SQLITE_MAX_BUFFER_BYTES = 32 * 1024 * 1024;
const INTEGER_RE = /^\d+$/;
const PID_RE = /^[1-9]\d{0,9}$/;
const HEX_WINDOW_ID_RE = /^0x[0-9a-f]+$/i;
const MAX_SPLIT_DAYS_PER_SESSION = 15;

export const MACOS_APP_NAMES = Object.freeze({
  // Browsers
  'com.apple.Safari': 'Safari',
  'com.google.Chrome': 'Google Chrome',
  'com.google.Chrome.canary': 'Google Chrome Canary',
  'org.mozilla.firefox': 'Firefox',
  'com.microsoft.edgemac': 'Microsoft Edge',
  'com.brave.Browser': 'Brave',
  'company.thebrowser.Browser': 'Arc',
  'com.operasoftware.Opera': 'Opera',
  'com.vivaldi.Vivaldi': 'Vivaldi',
  'com.coccoc.Coccoc': 'Cốc Cốc',

  // Messaging & Social
  'com.tinyspeck.slackmacgap': 'Slack',
  'com.hnc.Discord': 'Discord',
  'us.zoom.xos': 'Zoom',
  'com.microsoft.teams2': 'Microsoft Teams',
  'com.microsoft.teams': 'Microsoft Teams',
  'ru.keepcoder.Telegram': 'Telegram',
  'net.whatsapp.WhatsApp': 'WhatsApp',
  'com.vng.zalo': 'Zalo',
  'vn.com.vng.zalo': 'Zalo',
  'com.facebook.archon': 'Messenger',
  'com.facebook.archon.developerID': 'Messenger',
  'com.apple.MobileSMS': 'Messages',
  'com.apple.FaceTime': 'FaceTime',
  'com.apple.mail': 'Mail',

  // Games & Entertainment
  'com.roblox.RobloxPlayer': 'Roblox',
  'com.roblox.RobloxStudio': 'Roblox Studio',
  'com.mojang.minecraftlauncher': 'Minecraft',
  'com.valvesoftware.steam': 'Steam',
  'com.epicgames.EpicGamesLauncher': 'Epic Games',
  'com.spotify.client': 'Spotify',
  'com.apple.TV': 'Apple TV',
  'com.apple.Music': 'Apple Music',
  'com.apple.podcasts': 'Apple Podcasts',
  'com.apple.iBooksX': 'Apple Books',
  'org.videolan.vlc': 'VLC',
  'com.obsproject.obs-studio': 'OBS Studio',

  // Education, Coding & Productivity
  'com.microsoft.VSCode': 'VS Code',
  'com.apple.dt.Xcode': 'Xcode',
  'com.apple.Terminal': 'Terminal',
  'com.googlecode.iterm2': 'iTerm2',
  'com.microsoft.Word': 'Microsoft Word',
  'com.microsoft.Excel': 'Microsoft Excel',
  'com.microsoft.Powerpoint': 'Microsoft PowerPoint',
  'com.apple.iWork.Pages': 'Pages',
  'com.apple.iWork.Numbers': 'Numbers',
  'com.apple.iWork.Keynote': 'Keynote',
  'com.apple.Notes': 'Notes',
  'com.openai.chat': 'ChatGPT',
  'notion.id': 'Notion',
  'md.obsidian': 'Obsidian',
  'com.figma.Desktop': 'Figma',
  'com.canva.CanvaDesktop': 'Canva',
  'com.lemon.lvoverseas': 'CapCut',
  'com.duolingo.DuolingoMobile': 'Duolingo',
  'net.ankiweb.dtop': 'Anki',
});

const MACOS_APP_NAMES_LOWER = new Map(
  Object.entries(MACOS_APP_NAMES).map(([bundleId, name]) => [
    bundleId.toLowerCase(),
    { canonicalId: bundleId, name },
  ])
);

const MACOS_SYSTEM_BUNDLES = new Set([
  'com.apple.loginwindow',
  'com.apple.finder',
  'com.apple.dock',
  'com.apple.systemuiserver',
  'com.apple.controlcenter',
  'com.apple.notificationcenterui',
  'com.apple.windowmanager',
  'com.apple.spotlight',
  'com.apple.screensaver.engine',
  'com.apple.securityagent',
  'com.apple.coreautha',
  'com.apple.usernotificationcenter',
  'com.apple.universalcontrol',
  'com.apple.systempreferences',
  'com.apple.systemsettings',
  'com.apple.installer',
  'com.apple.keychainaccess',
  'com.apple.activitymonitor',
  'com.apple.archiveutility',
  'com.apple.coreservices.uiagent',
  'com.apple.accessibility.universalaccessauthwarn',
]);

const MACOS_SYSTEM_BUNDLE_PATTERNS = [
  /^com\.apple\.(?:xpc|webkit|coreservices|security|cloudkit|siri|inputmethod|appkit)\./,
  /\.helper(?:\.|$)/,
  /(?:^|\.)(?:uiagent|securityagent|daemon)$/,
  /^com\.apple\.preference\./,
];

export const LINUX_APP_NAMES = Object.freeze({
  firefox: 'Firefox',
  chromium: 'Chromium',
  'google-chrome': 'Google Chrome',
  brave: 'Brave',
  'microsoft-edge': 'Microsoft Edge',
  opera: 'Opera',
  vivaldi: 'Vivaldi',
  coccoc: 'Cốc Cốc',
  discord: 'Discord',
  code: 'VS Code',
  steam: 'Steam',
  libreoffice: 'LibreOffice',
  telegram: 'Telegram',
  slack: 'Slack',
  zoom: 'Zoom',
  spotify: 'Spotify',
  vlc: 'VLC',
  obs: 'OBS Studio',
  gimp: 'GIMP',
  blender: 'Blender',
  inkscape: 'Inkscape',
  thunderbird: 'Thunderbird',
  obsidian: 'Obsidian',
  notion: 'Notion',
  anki: 'Anki',
  minecraft: 'Minecraft',
  roblox: 'Roblox',
  lutris: 'Lutris',
  heroic: 'Heroic Games Launcher',
  wine: 'Wine',
  zalo: 'Zalo',
  'gnome-terminal': 'Terminal',
  konsole: 'Konsole',
  alacritty: 'Alacritty',
  kitty: 'Kitty',
  wezterm: 'WezTerm',
});

const LINUX_PROCESS_ALIASES = Object.freeze({
  'firefox-esr': 'firefox',
  'firefox-bin': 'firefox',
  'firefox.real': 'firefox',
  navigator: 'firefox',
  'chromium-browser': 'chromium',
  'chrome-browser': 'google-chrome',
  chrome: 'google-chrome',
  'google-chrome-stable': 'google-chrome',
  'google-chrome-beta': 'google-chrome',
  'google-chrome-unstable': 'google-chrome',
  'brave-browser': 'brave',
  'brave-browser-stable': 'brave',
  'microsoft-edge-stable': 'microsoft-edge',
  'microsoft-edge-beta': 'microsoft-edge',
  'msedge': 'microsoft-edge',
  'vivaldi-bin': 'vivaldi',
  'coccoc-browser': 'coccoc',
  'discord-ptb': 'discord',
  'discord-canary': 'discord',
  vesktop: 'discord',
  'code-oss': 'code',
  codium: 'code',
  vscodium: 'code',
  'code-insiders': 'code',
  steamwebhelper: 'steam',
  steam_osx: 'steam',
  soffice: 'libreoffice',
  'soffice.bin': 'libreoffice',
  'libreoffice-writer': 'libreoffice',
  'libreoffice-calc': 'libreoffice',
  'libreoffice-impress': 'libreoffice',
  'telegram-desktop': 'telegram',
  'telegram-deskto': 'telegram',
  'zoom.real': 'zoom',
  'obs-studio': 'obs',
  'gimp-2.10': 'gimp',
  'gimp-3.0': 'gimp',
  'minecraft-launcher': 'minecraft',
  'minecraft-launc': 'minecraft',
  'prismlauncher': 'minecraft',
  'vinegar': 'roblox',
  'sober': 'roblox',
  'gnome-terminal-server': 'gnome-terminal',
  'gnome-terminal-': 'gnome-terminal',
});

const LINUX_SYSTEM_APPS = new Set([
  'gnome-shell',
  'plasmashell',
  'kwin',
  'kwin_x11',
  'kwin_wayland',
  'xfwm4',
  'xfce4-panel',
  'xfdesktop',
  'mate-panel',
  'cinnamon',
  'mutter',
  'sway',
  'hyprland',
  'waybar',
  'polybar',
  'i3',
  'i3bar',
  'openbox',
  'picom',
  'xorg',
  'xwayland',
  'systemd',
  'dbus-daemon',
  'ksmserver',
  'kscreenlocker_greet',
  'gnome-screensaver',
  'xscreensaver',
  'light-locker',
  'i3lock',
  'swaylock',
  'nm-applet',
  'ibus-daemon',
  'fcitx',
  'fcitx5',
  'dunst',
  'mako',
  'rofi',
  'dmenu',
  'plank',
  'docky',
  'nautilus',
  'dolphin',
  'thunar',
  'nemo',
  'pcmanfm',
  'gnome-control-center',
  'systemsettings',
  'systemsettings5',
]);

const LINUX_SYSTEM_PATTERNS = [
  /^xdg-desktop-portal/,
  /^polkit-/,
  /^gdm/,
  /^sddm/,
  /^lightdm/,
  /screensaver/,
  /screenlocker/,
  /-daemon$/,
  /^kworker/,
];

const MACOS_ACTIVE_APP_SCRIPT = [
  'tell application "System Events"',
  '  set frontApp to first application process whose frontmost is true',
  '  set appName to name of frontApp',
  '  set bundleId to ""',
  '  try',
  '    set bundleId to bundle identifier of frontApp',
  '  end try',
  '  if bundleId is missing value then set bundleId to ""',
  '  return bundleId & tab & appName',
  'end tell',
].join('\n');

const GENERIC_TAIL_SEGMENTS = new Set(['app', 'client', 'desktop', 'macos', 'mac', 'player', 'main', 'ui']);
const GENERIC_PREFIX_TLDS = new Set(['com', 'org', 'net', 'io', 'vn', 'us', 'ru', 'md', 'company']);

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

function slugifyAppToken(raw) {
  const cleaned = sanitizeText(raw, 120)
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return cleaned || 'unknown';
}

export function detectDesktopPlatform(nodePlatform = process.platform, overridePlatform = null) {
  if (overridePlatform !== null && overridePlatform !== undefined && overridePlatform !== '') {
    const clean = sanitizeText(String(overridePlatform), 20).toLowerCase();
    if (clean === 'macos' || clean === 'darwin') return 'macos';
    if (clean === 'linux') return 'linux';
    throw new Error('--platform chỉ hỗ trợ "macos" hoặc "linux".');
  }
  if (nodePlatform === 'darwin') return 'macos';
  if (nodePlatform === 'linux') return 'linux';
  return null;
}

export function isMacSystemBundle(bundleId) {
  if (typeof bundleId !== 'string') return true;
  const lower = sanitizeText(bundleId, MAX_PACKAGE_NAME_LEN).toLowerCase();
  if (!lower) return true;
  if (MACOS_APP_NAMES_LOWER.has(lower)) return false;
  if (MACOS_SYSTEM_BUNDLES.has(lower)) return true;
  return MACOS_SYSTEM_BUNDLE_PATTERNS.some((re) => re.test(lower));
}

export function resolveMacAppName(bundleId, localizedName = null) {
  const trimmed = sanitizeText(bundleId, MAX_PACKAGE_NAME_LEN);
  if (trimmed) {
    const curated = MACOS_APP_NAMES_LOWER.get(trimmed.toLowerCase());
    if (curated) return curated.name;
  }
  const cleanLocal = sanitizeText(localizedName, MAX_APP_NAME_LEN);
  if (cleanLocal && cleanLocal.toLowerCase() !== 'missing value') {
    return cleanLocal;
  }
  if (!trimmed) return 'Unknown App';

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
  return sanitizeText(formatFallbackTitle(chosen) || trimmed, MAX_APP_NAME_LEN);
}

export function canonicalizeMacBundleId(bundleId, appName = '') {
  const trimmed = sanitizeText(bundleId, MAX_PACKAGE_NAME_LEN);
  if (trimmed && trimmed.toLowerCase() !== 'missing value') {
    const curated = MACOS_APP_NAMES_LOWER.get(trimmed.toLowerCase());
    return curated ? curated.canonicalId : trimmed;
  }
  const cleanName = sanitizeText(appName, 120);
  if (!cleanName) return '';
  return sanitizeText(`macos.app.${slugifyAppToken(cleanName)}`, MAX_PACKAGE_NAME_LEN);
}

export function normalizeLinuxAppIdentifier(rawName) {
  const trimmed = sanitizeText(rawName, MAX_PACKAGE_NAME_LEN);
  if (!trimmed) return '';
  const base = path.posix.basename(trimmed.replace(/\\/g, '/')).trim();
  const withoutSuffix = base.replace(/\.(?:bin|sh|py|exe)$/i, '');
  const lower = withoutSuffix.toLowerCase().replace(/\s+/g, '-');
  const aliased =
    LINUX_PROCESS_ALIASES[base.toLowerCase()] ||
    LINUX_PROCESS_ALIASES[lower] ||
    lower;
  return sanitizeText(aliased, MAX_PACKAGE_NAME_LEN);
}

export function isLinuxSystemApp(processName) {
  const normalized = normalizeLinuxAppIdentifier(processName);
  if (!normalized) return true;
  if (Object.prototype.hasOwnProperty.call(LINUX_APP_NAMES, normalized)) return false;
  if (LINUX_SYSTEM_APPS.has(normalized)) return true;
  return LINUX_SYSTEM_PATTERNS.some((re) => re.test(normalized));
}

export function resolveLinuxAppName(processName, fallbackLabel = null) {
  const normalized = normalizeLinuxAppIdentifier(processName);
  if (normalized && Object.prototype.hasOwnProperty.call(LINUX_APP_NAMES, normalized)) {
    return LINUX_APP_NAMES[normalized];
  }
  const cleanLabel = sanitizeText(fallbackLabel, MAX_APP_NAME_LEN);
  if (cleanLabel) return cleanLabel;
  if (!normalized) return 'Unknown App';
  return sanitizeText(formatFallbackTitle(normalized) || normalized, MAX_APP_NAME_LEN);
}

export function isSystemAppForPlatform(platform, packageName) {
  return platform === 'macos' ? isMacSystemBundle(packageName) : isLinuxSystemApp(packageName);
}

export function resolveAppNameForPlatform(platform, packageName, fallbackName = null) {
  return platform === 'macos'
    ? resolveMacAppName(packageName, fallbackName)
    : resolveLinuxAppName(packageName, fallbackName);
}

function runCommand(cmd, args, { execFileImpl = execFile, timeoutMs = EXEC_TIMEOUT_MS, maxBuffer } = {}) {
  return new Promise((resolve, reject) => {
    const opts = {
      encoding: 'utf8',
      timeout: timeoutMs,
      windowsHide: true,
    };
    if (typeof maxBuffer === 'number') {
      opts.maxBuffer = maxBuffer;
    }
    execFileImpl(cmd, [...args], opts, (err, stdout, stderr) => {
      if (err) {
        err.stderrText = typeof stderr === 'string' ? stderr : String(stderr || '');
        err.stdoutText = typeof stdout === 'string' ? stdout : String(stdout || '');
        reject(err);
        return;
      }
      resolve(typeof stdout === 'string' ? stdout : String(stdout || ''));
    });
  });
}

// ============================================================================
// macOS Parsers & Collectors
// ============================================================================

export function parseSwVersOutput(stdout) {
  if (typeof stdout !== 'string' || !stdout.trim()) {
    return { productName: '', productVersion: '', buildVersion: '', osVersion: null };
  }
  let productName = '';
  let productVersion = '';
  let buildVersion = '';
  for (const rawLine of stdout.split(/\r?\n/)) {
    const match = /^([A-Za-z]+)\s*:\s*(.+)$/.exec(rawLine.trim());
    if (!match) continue;
    const key = match[1].toLowerCase();
    const val = sanitizeText(match[2], 60);
    if (key === 'productname') productName = val;
    else if (key === 'productversion') productVersion = val;
    else if (key === 'buildversion') buildVersion = val;
  }
  return {
    productName,
    productVersion,
    buildVersion,
    osVersion: formatMacOsVersion(productName, productVersion),
  };
}

export function formatMacOsVersion(productName, productVersion) {
  const name = sanitizeText(productName, 30);
  const version = sanitizeText(productVersion, 30);
  if (!name && !version) return null;
  if (name && version) {
    if (name.toLowerCase().includes(version.toLowerCase())) {
      return sanitizeText(name, MAX_OS_VERSION_LEN);
    }
    return sanitizeText(`${name} ${version}`, MAX_OS_VERSION_LEN);
  }
  if (version) {
    return sanitizeText(/^macos\b|^mac\s+os\b/i.test(version) ? version : `macOS ${version}`, MAX_OS_VERSION_LEN);
  }
  return sanitizeText(name, MAX_OS_VERSION_LEN);
}

export function parseMacModel(stdout) {
  const clean = sanitizeText(typeof stdout === 'string' ? stdout.split(/\r?\n/)[0] : '', 60);
  return clean || null;
}

export function formatMacDeviceName(hostname, model) {
  const cleanHost = sanitizeText(hostname, 60).replace(/\.local$/i, '');
  const cleanModel = parseMacModel(model);
  if (cleanHost && cleanModel) {
    if (cleanHost.toLowerCase().includes(cleanModel.toLowerCase())) {
      return sanitizeText(cleanHost, MAX_DEVICE_NAME_LEN);
    }
    return sanitizeText(`${cleanHost} (${cleanModel})`, MAX_DEVICE_NAME_LEN);
  }
  return sanitizeText(cleanHost || cleanModel, MAX_DEVICE_NAME_LEN) || 'Mac Device';
}

export function parsePmsetBattery(stdout) {
  if (typeof stdout !== 'string' || !stdout.trim()) {
    return { battery_level: null, is_charging: null };
  }

  let drawingFromAc = null;
  let batteryLine = null;

  for (const rawLine of stdout.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    if (/AC Power/i.test(line)) {
      drawingFromAc = true;
    } else if (/Battery Power/i.test(line)) {
      drawingFromAc = false;
    }
    if (/InternalBattery/i.test(line) && /\d+%/.test(line)) {
      batteryLine = line;
      break;
    }
    if (!batteryLine && !/UPS/i.test(line) && /\d+%;/.test(line)) {
      batteryLine = line;
    }
  }

  // Desktop Macs (iMac, Mac mini, Mac Studio, Mac Pro) have no internal battery line
  if (!batteryLine) {
    return { battery_level: null, is_charging: null };
  }

  const pctMatch = /(\d{1,3})%/.exec(batteryLine);
  if (!pctMatch) {
    return { battery_level: null, is_charging: null };
  }

  const battery_level = Math.max(0, Math.min(100, Number.parseInt(pctMatch[1], 10)));
  let is_charging = null;

  if (/\b(?:not charging|discharging)\b/i.test(batteryLine)) {
    is_charging = false;
  } else if (/\b(?:charging|finishing charge|charged)\b/i.test(batteryLine)) {
    is_charging = true;
  } else if (drawingFromAc !== null) {
    is_charging = drawingFromAc;
  }

  return { battery_level, is_charging };
}

export function parseMacActiveApp(stdout) {
  if (typeof stdout !== 'string') return null;
  const line = stdout.replace(/\0/g, '').replace(/[\r\n]+$/g, '');
  if (!line.trim()) return null;

  let rawBundle = '';
  let rawName = '';
  if (line.includes('\t')) {
    const idx = line.indexOf('\t');
    rawBundle = line.slice(0, idx).trim();
    rawName = line.slice(idx + 1).trim();
  } else if (line.includes('|')) {
    const idx = line.indexOf('|');
    rawBundle = line.slice(0, idx).trim();
    rawName = line.slice(idx + 1).trim();
  } else {
    const trimmed = line.trim();
    if (/^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/i.test(trimmed)) {
      rawBundle = trimmed;
    } else {
      rawName = trimmed;
    }
  }

  if (rawBundle.toLowerCase() === 'missing value') rawBundle = '';
  if (rawName.toLowerCase() === 'missing value') rawName = '';

  const package_name = canonicalizeMacBundleId(rawBundle, rawName);
  if (!package_name) return null;

  return {
    package_name,
    app_name: resolveMacAppName(package_name, rawName),
  };
}

function toUnixMsFromKnowledgeTimestamp(raw) {
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    if (raw >= 1e12) return Math.round(raw);
    if (raw >= 1_400_000_000) return Math.round(raw * 1000);
    if (raw > 0) return Math.round((raw + APPLE_COCOA_EPOCH_OFFSET_SECONDS) * 1000);
    return NaN;
  }
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!trimmed) return NaN;
    const asNum = Number(trimmed);
    if (Number.isFinite(asNum)) {
      return toUnixMsFromKnowledgeTimestamp(asNum);
    }
    const parsed = Date.parse(trimmed);
    return Number.isFinite(parsed) ? parsed : NaN;
  }
  return NaN;
}

function findLocalMidnightBoundaryMs(cursorMs, endMs, currentDateStr, timeZone) {
  let lo = cursorMs;
  let hi = Math.min(endMs, cursorMs + 26 * 3_600_000);
  if (formatDateInTimeZone(new Date(hi), timeZone) === currentDateStr) {
    return hi;
  }
  while (hi - lo > 1000) {
    const mid = Math.floor((lo + hi) / 2);
    if (formatDateInTimeZone(new Date(mid), timeZone) === currentDateStr) {
      lo = mid;
    } else {
      hi = mid;
    }
  }
  return hi;
}

export function parseKnowledgeCRows(
  rawInput,
  {
    timeZone = DEFAULT_TIMEZONE,
    days = DEFAULT_DAYS,
    now = new Date(),
    includeSystem = false,
  } = {}
) {
  let rows;
  if (typeof rawInput === 'string') {
    const trimmed = rawInput.trim();
    if (!trimmed) return [];
    try {
      rows = JSON.parse(trimmed);
    } catch {
      throw new Error('Dữ liệu JSON từ knowledgeC.db không hợp lệ.');
    }
  } else {
    rows = rawInput;
  }

  if (!Array.isArray(rows) || rows.length === 0) return [];

  const resolvedTz = isValidTimeZone(timeZone) ? timeZone : DEFAULT_TIMEZONE;
  const clampedDays =
    Number.isInteger(days) && days >= MIN_DAYS && days <= MAX_DAYS ? days : DEFAULT_DAYS;
  const nowDate = now instanceof Date ? now : new Date(now);
  const effectiveNow = Number.isNaN(nowDate.getTime()) ? new Date() : nowDate;
  const todayStr = formatDateInTimeZone(effectiveNow, resolvedTz);
  const minDateStr = shiftDateString(todayStr, -(clampedDays - 1));

  const totals = new Map();

  function addEntry(dateStr, pkg, seconds, launches) {
    if (dateStr < minDateStr || dateStr > todayStr) return;
    const key = `${dateStr}\u0001${pkg}`;
    const existing = totals.get(key);
    if (existing) {
      existing.foreground_seconds = Math.min(
        MAX_FOREGROUND_SECONDS,
        existing.foreground_seconds + seconds
      );
      existing.launch_count = Math.min(MAX_LAUNCH_COUNT, existing.launch_count + launches);
    } else {
      totals.set(key, {
        date: dateStr,
        package_name: pkg,
        app_name: resolveMacAppName(pkg),
        foreground_seconds: Math.min(MAX_FOREGROUND_SECONDS, seconds),
        launch_count: Math.min(MAX_LAUNCH_COUNT, launches),
      });
    }
  }

  for (const row of rows) {
    if (!row || typeof row !== 'object') continue;
    const rawBundle = row.bundle_id ?? row.ZVALUESTRING ?? row.package_name ?? row.bundleId;
    const pkg = canonicalizeMacBundleId(rawBundle);
    if (!pkg) continue;
    if (!includeSystem && isMacSystemBundle(pkg)) continue;

    // Support pre-aggregated rows too ({ date, bundle_id, foreground_seconds, launch_count })
    if (isValidDateString(row.date) && row.foreground_seconds !== undefined) {
      const secs = Math.round(Number(row.foreground_seconds));
      if (Number.isFinite(secs) && secs > 0) {
        const lc = Number.isFinite(Number(row.launch_count))
          ? Math.max(0, Math.round(Number(row.launch_count)))
          : 1;
        addEntry(row.date, pkg, secs, lc);
      }
      continue;
    }

    const startMs = toUnixMsFromKnowledgeTimestamp(row.start_date ?? row.ZSTARTDATE);
    const endMs = toUnixMsFromKnowledgeTimestamp(row.end_date ?? row.ZENDDATE);
    if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) continue;

    const startDateStr = formatDateInTimeZone(new Date(startMs), resolvedTz);
    const endDateStr = formatDateInTimeZone(new Date(endMs), resolvedTz);

    if (startDateStr === endDateStr) {
      const secs = Math.round((endMs - startMs) / 1000);
      if (secs > 0) {
        addEntry(startDateStr, pkg, secs, 1);
      }
      continue;
    }

    // Split midnight-spanning sessions across exact local day boundaries
    let cursorMs = startMs;
    let sliceCount = 0;
    while (cursorMs < endMs && sliceCount < MAX_SPLIT_DAYS_PER_SESSION) {
      const curDateStr = formatDateInTimeZone(new Date(cursorMs), resolvedTz);
      const nextBoundaryMs = findLocalMidnightBoundaryMs(cursorMs, endMs, curDateStr, resolvedTz);
      const sliceEndMs = Math.min(endMs, nextBoundaryMs);
      const secs = Math.round((sliceEndMs - cursorMs) / 1000);
      if (secs > 0) {
        addEntry(curDateStr, pkg, secs, sliceCount === 0 ? 1 : 0);
      }
      if (sliceEndMs <= cursorMs) break;
      cursorMs = sliceEndMs;
      sliceCount += 1;
    }
  }

  return Array.from(totals.values()).sort(compareSnapshots);
}

export async function readMacMetadata({ execFileImpl = execFile, hostnameImpl = os.hostname } = {}) {
  const [productName, productVersion, model] = await Promise.all([
    runCommand('sw_vers', ['-productName'], { execFileImpl }).catch(() => ''),
    runCommand('sw_vers', ['-productVersion'], { execFileImpl }).catch(() => ''),
    runCommand('sysctl', ['-n', 'hw.model'], { execFileImpl }).catch(() => ''),
  ]);
  const host = typeof hostnameImpl === 'function' ? hostnameImpl() : '';
  return {
    deviceName: formatMacDeviceName(host, model),
    osVersion: formatMacOsVersion(productName, productVersion),
    model: parseMacModel(model),
  };
}

export async function readMacBattery({ execFileImpl = execFile } = {}) {
  try {
    const out = await runCommand('pmset', ['-g', 'batt'], { execFileImpl });
    return parsePmsetBattery(out);
  } catch {
    return { battery_level: null, is_charging: null };
  }
}

export async function sampleMacActiveApp({ execFileImpl = execFile } = {}) {
  try {
    const out = await runCommand('osascript', ['-e', MACOS_ACTIVE_APP_SCRIPT], { execFileImpl });
    return { app: parseMacActiveApp(out), permissionDenied: false, error: null };
  } catch (err) {
    const detail = `${err?.stderrText || ''} ${err?.message || ''}`;
    if (
      /not allowed assistive access|-1743|not authorized to send apple events|1002/i.test(detail)
    ) {
      return {
        app: null,
        permissionDenied: true,
        error:
          'Terminal chưa được cấp quyền Accessibility/Automation để đọc ứng dụng đang mở. Mở System Settings -> Privacy & Security -> Accessibility & Automation rồi bật cho Terminal.',
      };
    }
    return {
      app: null,
      permissionDenied: false,
      error: sanitizeText(err?.stderrText || err?.message || 'osascript thất bại', 240),
    };
  }
}

export function getDefaultMacKnowledgeCDbPath(homeDir = os.homedir()) {
  return path.join(homeDir, 'Library', 'Application Support', 'Knowledge', 'knowledgeC.db');
}

export async function readMacKnowledgeCUsage({
  dbPath = getDefaultMacKnowledgeCDbPath(),
  timeZone = DEFAULT_TIMEZONE,
  days = DEFAULT_DAYS,
  now = new Date(),
  includeSystem = false,
  execFileImpl = execFile,
  existsSyncImpl = fs.existsSync,
} = {}) {
  if (!dbPath || hasNullByte(dbPath)) {
    return {
      available: false,
      reason: 'invalid_path',
      guidance: 'Đường dẫn knowledgeC.db không hợp lệ.',
      snapshots: [],
    };
  }

  if (typeof existsSyncImpl === 'function' && !existsSyncImpl(dbPath)) {
    return {
      available: false,
      reason: 'missing_db',
      guidance: `Không tìm thấy tệp Screen Time tại "${dbPath}". Đảm bảo đã bật Screen Time trên macOS.`,
      snapshots: [],
    };
  }

  const nowDate = now instanceof Date ? now : new Date(now);
  const effectiveNowMs = Number.isNaN(nowDate.getTime()) ? Date.now() : nowDate.getTime();
  const clampedDays =
    Number.isInteger(days) && days >= MIN_DAYS && days <= MAX_DAYS ? days : DEFAULT_DAYS;
  const sinceUnixSeconds = Math.floor(effectiveNowMs / 1000) - (clampedDays + 1) * 86_400;
  const sinceCocoaSeconds = Math.floor(sinceUnixSeconds - APPLE_COCOA_EPOCH_OFFSET_SECONDS);

  const sql = [
    'SELECT ZVALUESTRING AS bundle_id, ZSTARTDATE AS start_date, ZENDDATE AS end_date',
    'FROM ZOBJECT',
    "WHERE ZSTREAMNAME = '/app/usage'",
    '  AND ZVALUESTRING IS NOT NULL',
    "  AND ZVALUESTRING != ''",
    '  AND ZENDDATE > ZSTARTDATE',
    `  AND ZENDDATE >= ${sinceCocoaSeconds}`,
    'ORDER BY ZSTARTDATE ASC;',
  ].join(' ');

  try {
    const out = await runCommand('sqlite3', ['-readonly', '-json', dbPath, sql], {
      execFileImpl,
      maxBuffer: SQLITE_MAX_BUFFER_BYTES,
    });
    const snapshots = parseKnowledgeCRows(out, {
      timeZone,
      days: clampedDays,
      now: nowDate,
      includeSystem,
    });
    return {
      available: true,
      reason: null,
      guidance: null,
      snapshots,
    };
  } catch (err) {
    if (err?.code === 'ENOENT') {
      return {
        available: false,
        reason: 'missing_sqlite3',
        guidance:
          'Không tìm thấy lệnh "sqlite3" trong PATH để đọc knowledgeC.db. Sẽ tự động chuyển sang chế độ lấy mẫu ứng dụng đang mở (osascript).',
        snapshots: [],
      };
    }
    const detail = `${err?.stderrText || ''} ${err?.message || ''}`;
    if (
      /authorization denied|unable to open database|operation not permitted|permission denied|EACCES|EPERM/i.test(
        detail
      )
    ) {
      return {
        available: false,
        reason: 'permission_denied',
        guidance:
          'Không có quyền đọc knowledgeC.db (thiếu Full Disk Access). Hãy mở System Settings -> Privacy & Security -> Full Disk Access và cấp quyền cho Terminal/Node, hoặc chạy --watch để lấy mẫu trực tiếp qua osascript.',
        snapshots: [],
      };
    }
    return {
      available: false,
      reason: 'query_error',
      guidance: `Không thể truy vấn knowledgeC.db: ${sanitizeText(detail, 240)}`,
      snapshots: [],
    };
  }
}

// ============================================================================
// Linux Parsers & Collectors
// ============================================================================

export function parseLinuxOsRelease(content) {
  if (typeof content !== 'string' || !content.trim()) return null;

  const fields = {};
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eqIdx = line.indexOf('=');
    if (eqIdx <= 0) continue;
    const key = line.slice(0, eqIdx).trim();
    let val = line.slice(eqIdx + 1).trim();
    if (val.startsWith('"') && val.endsWith('"') && val.length >= 2) {
      val = val.slice(1, -1).replace(/\\(["\\$`])/g, '$1');
    } else if (val.startsWith("'") && val.endsWith("'") && val.length >= 2) {
      val = val.slice(1, -1);
    }
    fields[key] = sanitizeText(val, MAX_OS_VERSION_LEN);
  }

  if (fields.PRETTY_NAME) {
    return sanitizeText(fields.PRETTY_NAME, MAX_OS_VERSION_LEN);
  }
  if (fields.NAME && fields.VERSION_ID) {
    return sanitizeText(`${fields.NAME} ${fields.VERSION_ID}`, MAX_OS_VERSION_LEN);
  }
  return sanitizeText(fields.NAME || fields.ID || '', MAX_OS_VERSION_LEN) || null;
}

export function parseLinuxBatteryEntry({ capacityRaw, statusRaw } = {}) {
  const capText = sanitizeText(String(capacityRaw ?? ''), 16);
  const statusText = sanitizeText(String(statusRaw ?? ''), 40).toLowerCase();

  let battery_level = null;
  if (/^-?\d+$/.test(capText)) {
    const n = Number.parseInt(capText, 10);
    if (n >= 0) {
      battery_level = Math.max(0, Math.min(100, n));
    }
  }

  let is_charging = null;
  if (statusText === 'charging' || statusText === 'full') {
    is_charging = true;
  } else if (statusText === 'discharging' || statusText === 'not charging') {
    is_charging = false;
  }

  return { battery_level, is_charging, status: statusText };
}

export function parseLinuxBatteryEntries(entries) {
  if (!Array.isArray(entries) || entries.length === 0) {
    return { battery_level: null, is_charging: null };
  }

  const parsed = entries
    .map((e) => parseLinuxBatteryEntry(e))
    .filter((e) => e.battery_level !== null || e.is_charging !== null);

  if (parsed.length === 0) {
    return { battery_level: null, is_charging: null };
  }

  const levels = parsed.map((e) => e.battery_level).filter((n) => typeof n === 'number');
  const battery_level =
    levels.length > 0
      ? Math.max(0, Math.min(100, Math.round(levels.reduce((a, b) => a + b, 0) / levels.length)))
      : null;

  let is_charging = null;
  if (parsed.some((e) => e.status === 'charging')) {
    is_charging = true;
  } else if (parsed.some((e) => e.status === 'discharging')) {
    is_charging = false;
  } else if (parsed.some((e) => e.status === 'full')) {
    is_charging = true;
  } else if (parsed.some((e) => e.status === 'not charging')) {
    is_charging = false;
  }

  return { battery_level, is_charging };
}

export function readLinuxBattery({
  powerSupplyDir = '/sys/class/power_supply',
  fsImpl = fs,
} = {}) {
  try {
    const names = fsImpl.readdirSync(powerSupplyDir).sort();
    const batDirs = names.filter((n) => /^BAT/i.test(n));

    let candidates = batDirs;
    if (candidates.length === 0) {
      candidates = names.filter((name) => {
        try {
          const typeVal = fsImpl
            .readFileSync(path.join(powerSupplyDir, name, 'type'), 'utf8')
            .trim()
            .toLowerCase();
          if (typeVal !== 'battery') return false;
          const scopePath = path.join(powerSupplyDir, name, 'scope');
          if (fsImpl.existsSync(scopePath)) {
            const scopeVal = fsImpl.readFileSync(scopePath, 'utf8').trim().toLowerCase();
            if (scopeVal === 'device') return false;
          }
          return true;
        } catch {
          return false;
        }
      });
    }

    if (candidates.length === 0) {
      return { battery_level: null, is_charging: null };
    }

    const entries = candidates.map((name) => {
      const base = path.join(powerSupplyDir, name);
      let capacityRaw = '';
      let statusRaw = '';
      try {
        capacityRaw = fsImpl.readFileSync(path.join(base, 'capacity'), 'utf8');
      } catch {
        capacityRaw = '';
      }
      try {
        statusRaw = fsImpl.readFileSync(path.join(base, 'status'), 'utf8');
      } catch {
        statusRaw = '';
      }
      return { capacityRaw, statusRaw };
    });

    return parseLinuxBatteryEntries(entries);
  } catch {
    return { battery_level: null, is_charging: null };
  }
}

export function readLinuxMetadata({
  osReleasePaths = ['/etc/os-release', '/usr/lib/os-release'],
  fsImpl = fs,
  hostnameImpl = os.hostname,
} = {}) {
  let osVersion = null;
  for (const p of osReleasePaths) {
    try {
      if (fsImpl.existsSync(p)) {
        const parsed = parseLinuxOsRelease(fsImpl.readFileSync(p, 'utf8'));
        if (parsed) {
          osVersion = parsed;
          break;
        }
      }
    } catch {
      // Try next candidate
    }
  }
  const host = sanitizeText(typeof hostnameImpl === 'function' ? hostnameImpl() : '', MAX_DEVICE_NAME_LEN);
  return {
    deviceName: host || 'Linux Desktop',
    osVersion,
  };
}

export function parseXdotoolPid(stdout) {
  if (typeof stdout !== 'string' || !stdout.trim()) return null;
  const lines = stdout
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    if (PID_RE.test(lines[i])) {
      return lines[i];
    }
  }
  return null;
}

export function parseXpropActiveWindowId(stdout) {
  if (typeof stdout !== 'string' || !stdout.trim()) return null;
  const match = /window id #\s*(0x[0-9a-f]+)/i.exec(stdout);
  if (!match) return null;
  const id = match[1].toLowerCase();
  if (!HEX_WINDOW_ID_RE.test(id) || /^0x0+$/.test(id)) return null;
  return id;
}

export function parseXpropWindowMeta(stdout) {
  if (typeof stdout !== 'string' || !stdout.trim()) {
    return { pid: null, wmClass: null };
  }
  let pid = null;
  let wmClass = null;

  for (const rawLine of stdout.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    const pidMatch = /^_NET_WM_PID\([^)]+\)\s*=\s*(\d+)/.exec(line);
    if (pidMatch && PID_RE.test(pidMatch[1])) {
      pid = pidMatch[1];
      continue;
    }
    const classMatch = /^WM_CLASS\([^)]+\)\s*=\s*(.+)$/.exec(line);
    if (classMatch) {
      const quoted = [...classMatch[1].matchAll(/"([^"]+)"/g)].map((m) => m[1].trim()).filter(Boolean);
      if (quoted.length > 0) {
        wmClass = quoted[0];
      }
    }
  }

  return { pid, wmClass };
}

function readLinuxProcName(pid, { procDir = '/proc', fsImpl = fs } = {}) {
  if (!pid || !PID_RE.test(String(pid))) return null;
  const pidStr = String(pid);
  try {
    const comm = sanitizeText(fsImpl.readFileSync(path.join(procDir, pidStr, 'comm'), 'utf8'), 120);
    if (comm && !/^(?:web content|mainthread|isolated web co|threadpoolforeg)$/i.test(comm)) {
      return comm;
    }
  } catch {
    // Fall through to cmdline
  }
  try {
    const rawCmdline = fsImpl.readFileSync(path.join(procDir, pidStr, 'cmdline'), 'utf8');
    const argv0 = rawCmdline.split('\0').find((part) => part.trim().length > 0);
    if (argv0) {
      return sanitizeText(path.posix.basename(argv0), 120);
    }
  } catch {
    // Process may have exited
  }
  return null;
}

export async function sampleLinuxActiveWindow({
  execFileImpl = execFile,
  fsImpl = fs,
  procDir = '/proc',
} = {}) {
  // 1. Primary collector: xdotool getactivewindow getwindowpid + /proc/<pid>/comm
  try {
    const out = await runCommand('xdotool', ['getactivewindow', 'getwindowpid'], { execFileImpl });
    const pid = parseXdotoolPid(out);
    if (pid) {
      const comm = readLinuxProcName(pid, { procDir, fsImpl });
      const pkg = normalizeLinuxAppIdentifier(comm);
      if (pkg) {
        return {
          app: { package_name: pkg, app_name: resolveLinuxAppName(pkg) },
          method: 'xdotool',
          error: null,
        };
      }
    }
  } catch {
    // Fall through to xprop
  }

  // 2. Fallback collector: xprop -root _NET_ACTIVE_WINDOW -> xprop -id <wid> _NET_WM_PID WM_CLASS
  try {
    const rootOut = await runCommand('xprop', ['-root', '_NET_ACTIVE_WINDOW'], { execFileImpl });
    const wid = parseXpropActiveWindowId(rootOut);
    if (!wid) {
      return { app: null, method: 'xprop', error: null };
    }
    const winOut = await runCommand('xprop', ['-id', wid, '_NET_WM_PID', 'WM_CLASS'], {
      execFileImpl,
    });
    const meta = parseXpropWindowMeta(winOut);
    const procName = meta.pid ? readLinuxProcName(meta.pid, { procDir, fsImpl }) : null;
    const pkg = normalizeLinuxAppIdentifier(procName || meta.wmClass);
    if (pkg) {
      return {
        app: { package_name: pkg, app_name: resolveLinuxAppName(pkg) },
        method: 'xprop',
        error: null,
      };
    }
    return { app: null, method: 'xprop', error: null };
  } catch (err) {
    const msg =
      err?.code === 'ENOENT'
        ? 'Không tìm thấy "xdotool" hoặc "xprop". Cài đặt bằng: sudo apt install xdotool x11-utils (hoặc dùng --import <file.json>).'
        : sanitizeText(err?.stderrText || err?.message || 'Không thể đọc cửa sổ đang mở.', 240);
    return { app: null, method: 'none', error: msg };
  }
}

// ============================================================================
// Monotonic Daily Local State Accumulator (--state-file)
// ============================================================================

export function createEmptyUsageState(platform = 'linux') {
  return {
    version: 1,
    platform,
    lastActive: null,
    days: {},
  };
}

export function loadUsageState(stateFile, platform = 'linux') {
  if (!stateFile || typeof stateFile !== 'string' || hasNullByte(stateFile)) {
    return createEmptyUsageState(platform);
  }
  if (!fs.existsSync(stateFile)) {
    return createEmptyUsageState(platform);
  }
  try {
    const parsed = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
    if (!parsed || typeof parsed !== 'object' || typeof parsed.days !== 'object' || !parsed.days) {
      return createEmptyUsageState(platform);
    }
    const cleanDays = {};
    for (const [dateKey, apps] of Object.entries(parsed.days)) {
      if (!isValidDateString(dateKey) || !apps || typeof apps !== 'object') continue;
      const cleanApps = {};
      for (const [pkgKey, entry] of Object.entries(apps)) {
        const pkg = sanitizeText(pkgKey, MAX_PACKAGE_NAME_LEN);
        if (!pkg || !entry || typeof entry !== 'object') continue;
        const fg = Math.max(0, Math.min(MAX_FOREGROUND_SECONDS, Math.round(Number(entry.foreground_seconds) || 0)));
        const lc = Math.max(0, Math.min(MAX_LAUNCH_COUNT, Math.round(Number(entry.launch_count) || 0)));
        const appName =
          sanitizeText(entry.app_name, MAX_APP_NAME_LEN) || resolveAppNameForPlatform(platform, pkg);
        cleanApps[pkg] = {
          app_name: appName,
          foreground_seconds: fg,
          launch_count: lc,
        };
      }
      if (Object.keys(cleanApps).length > 0) {
        cleanDays[dateKey] = cleanApps;
      }
    }
    const lastActive =
      parsed.lastActive &&
      typeof parsed.lastActive === 'object' &&
      isValidDateString(parsed.lastActive.date) &&
      typeof parsed.lastActive.package_name === 'string'
        ? {
            date: parsed.lastActive.date,
            package_name: sanitizeText(parsed.lastActive.package_name, MAX_PACKAGE_NAME_LEN),
            at: typeof parsed.lastActive.at === 'string' ? parsed.lastActive.at : null,
          }
        : null;
    return {
      version: 1,
      platform: parsed.platform || platform,
      lastActive,
      days: cleanDays,
    };
  } catch {
    return createEmptyUsageState(platform);
  }
}

export function saveUsageState(stateFile, state) {
  if (!stateFile || typeof stateFile !== 'string' || hasNullByte(stateFile)) {
    throw new Error('Đường dẫn --state-file không hợp lệ.');
  }
  writeJsonAtomic(stateFile, state, { mode: 0o600 });
}

export function recordUsageSample(
  state,
  {
    date,
    packageName,
    appName,
    deltaSeconds,
    now = new Date(),
    maxGapSeconds = 300,
    maxRetentionDays = MAX_DAYS,
  }
) {
  if (!isValidDateString(date)) return state;
  const pkg = sanitizeText(packageName, MAX_PACKAGE_NAME_LEN);
  const delta = Math.round(Number(deltaSeconds));
  if (!pkg || !Number.isFinite(delta) || delta <= 0) return state;

  const nowDate = now instanceof Date ? now : new Date(now);
  const nowIso = Number.isNaN(nowDate.getTime()) ? new Date().toISOString() : nowDate.toISOString();

  if (!state.days || typeof state.days !== 'object') {
    state.days = {};
  }
  if (!state.days[date]) {
    state.days[date] = {};
  }

  const prevActive = state.lastActive;
  let isNewLaunch = true;
  if (prevActive && prevActive.date === date && prevActive.package_name === pkg) {
    const prevMs = prevActive.at ? Date.parse(prevActive.at) : NaN;
    const nowMs = Date.parse(nowIso);
    if (Number.isFinite(prevMs) && Number.isFinite(nowMs) && nowMs - prevMs <= maxGapSeconds * 1000) {
      isNewLaunch = false;
    }
  }

  const existing = state.days[date][pkg];
  const resolvedName =
    sanitizeText(appName, MAX_APP_NAME_LEN) ||
    existing?.app_name ||
    resolveAppNameForPlatform(state.platform || 'linux', pkg);

  if (existing) {
    existing.app_name = resolvedName;
    existing.foreground_seconds = Math.min(
      MAX_FOREGROUND_SECONDS,
      existing.foreground_seconds + delta
    );
    if (isNewLaunch) {
      existing.launch_count = Math.min(MAX_LAUNCH_COUNT, existing.launch_count + 1);
    }
  } else {
    state.days[date][pkg] = {
      app_name: resolvedName,
      foreground_seconds: Math.min(MAX_FOREGROUND_SECONDS, delta),
      launch_count: 1,
    };
  }

  state.lastActive = {
    date,
    package_name: pkg,
    at: nowIso,
  };

  // Prune days outside retention window
  const cutoff = shiftDateString(date, -(Math.max(1, maxRetentionDays) - 1));
  for (const key of Object.keys(state.days)) {
    if (key < cutoff) {
      delete state.days[key];
    }
  }

  return state;
}

export function stateToSnapshots(
  state,
  {
    platform = 'linux',
    timeZone = DEFAULT_TIMEZONE,
    days = DEFAULT_DAYS,
    now = new Date(),
    includeSystem = false,
  } = {}
) {
  if (!state || typeof state.days !== 'object' || !state.days) return [];
  const resolvedTz = isValidTimeZone(timeZone) ? timeZone : DEFAULT_TIMEZONE;
  const clampedDays =
    Number.isInteger(days) && days >= MIN_DAYS && days <= MAX_DAYS ? days : DEFAULT_DAYS;
  const nowDate = now instanceof Date ? now : new Date(now);
  const effectiveNow = Number.isNaN(nowDate.getTime()) ? new Date() : nowDate;
  const todayStr = formatDateInTimeZone(effectiveNow, resolvedTz);
  const minDateStr = shiftDateString(todayStr, -(clampedDays - 1));

  const raw = [];
  for (const [dateStr, apps] of Object.entries(state.days)) {
    if (!isValidDateString(dateStr) || dateStr < minDateStr || dateStr > todayStr) continue;
    if (!apps || typeof apps !== 'object') continue;
    for (const [pkg, entry] of Object.entries(apps)) {
      if (!entry || typeof entry !== 'object') continue;
      if (!includeSystem && isSystemAppForPlatform(platform, pkg)) continue;
      const fg = Math.round(Number(entry.foreground_seconds) || 0);
      if (fg <= 0) continue;
      raw.push({
        date: dateStr,
        package_name: pkg,
        app_name: entry.app_name || resolveAppNameForPlatform(platform, pkg),
        foreground_seconds: fg,
        launch_count: Math.round(Number(entry.launch_count) || 0),
      });
    }
  }

  return normalizeSnapshots(raw, {
    fallbackAppName: (pkg) => resolveAppNameForPlatform(platform, pkg),
    dropZero: true,
  });
}

// ============================================================================
// JSON Import (--import <json>)
// ============================================================================

export function parseDesktopImportJson(
  rawInput,
  {
    platform = 'macos',
    timeZone = DEFAULT_TIMEZONE,
    now = new Date(),
    includeSystem = false,
  } = {}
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
    throw new Error('Dữ liệu --import phải là object hoặc mảng JSON.');
  }

  const resolvedTz = isValidTimeZone(timeZone) ? timeZone : DEFAULT_TIMEZONE;
  const nowDate = now instanceof Date ? now : new Date(now);
  const fallbackDate = formatDateInTimeZone(
    Number.isNaN(nowDate.getTime()) ? new Date() : nowDate,
    resolvedTz
  );

  const items = [];
  if (Array.isArray(parsed)) {
    items.push(...parsed);
  } else if (Array.isArray(parsed.snapshots)) {
    items.push(...parsed.snapshots);
  } else if (Array.isArray(parsed.apps)) {
    const topDate = isValidDateString(parsed.date) ? parsed.date : fallbackDate;
    for (const app of parsed.apps) {
      if (app && typeof app === 'object') {
        items.push({ date: topDate, ...app });
      }
    }
  } else if (parsed.days && typeof parsed.days === 'object') {
    for (const [dateKey, apps] of Object.entries(parsed.days)) {
      if (!isValidDateString(dateKey) || !apps || typeof apps !== 'object') continue;
      for (const [pkgKey, entry] of Object.entries(apps)) {
        if (!entry || typeof entry !== 'object') continue;
        items.push({
          date: dateKey,
          package_name: pkgKey,
          app_name: entry.app_name,
          foreground_seconds: entry.foreground_seconds,
          launch_count: entry.launch_count,
        });
      }
    }
  } else {
    throw new Error('JSON --import phải chứa mảng gốc, trường "snapshots", "apps", hoặc "days".');
  }

  const extracted = [];
  for (const item of items) {
    if (!item || typeof item !== 'object') continue;
    const dateStr = isValidDateString(item.date) ? item.date : fallbackDate;
    const rawPkg = item.package_name ?? item.bundle_id ?? item.process_name ?? item.app ?? '';
    const pkg =
      platform === 'macos'
        ? canonicalizeMacBundleId(rawPkg, item.app_name ?? item.name ?? '')
        : normalizeLinuxAppIdentifier(rawPkg || item.app_name || item.name || '');
    if (!pkg) continue;
    if (!includeSystem && isSystemAppForPlatform(platform, pkg)) continue;

    let fgSeconds;
    if (item.foreground_seconds !== undefined) {
      fgSeconds = Number(item.foreground_seconds);
    } else if (item.duration_seconds !== undefined) {
      fgSeconds = Number(item.duration_seconds);
    } else if (item.seconds !== undefined) {
      fgSeconds = Number(item.seconds);
    } else if (item.minutes !== undefined) {
      fgSeconds = Number(item.minutes) * 60;
    } else {
      continue;
    }
    if (!Number.isFinite(fgSeconds) || fgSeconds < 0) continue;

    const appName = resolveAppNameForPlatform(platform, pkg, item.app_name ?? item.name ?? null);
    extracted.push({
      date: dateStr,
      package_name: pkg,
      app_name: appName,
      foreground_seconds: fgSeconds,
      launch_count: Number(item.launch_count ?? item.launches ?? 0) || 0,
    });
  }

  const snapshots = normalizeSnapshots(extracted, {
    fallbackAppName: (pkg) => resolveAppNameForPlatform(platform, pkg),
  });

  const metadata = {
    deviceName:
      !Array.isArray(parsed) && typeof parsed.device_name === 'string'
        ? sanitizeText(parsed.device_name, MAX_DEVICE_NAME_LEN) || null
        : null,
    osVersion:
      !Array.isArray(parsed) && typeof parsed.os_version === 'string'
        ? sanitizeText(parsed.os_version, MAX_OS_VERSION_LEN) || null
        : null,
    battery: {
      battery_level:
        !Array.isArray(parsed) && typeof parsed.battery_level === 'number'
          ? Math.max(0, Math.min(100, Math.round(parsed.battery_level)))
          : null,
      is_charging:
        !Array.isArray(parsed) && typeof parsed.is_charging === 'boolean'
          ? parsed.is_charging
          : null,
    },
  };

  return { snapshots, metadata };
}

// ============================================================================
// CLI Argument Parser & Help
// ============================================================================

export function parseCliArgs(argv = []) {
  const args = {
    platform: null,
    pairCode: null,
    apiUrl: DEFAULT_API_URL,
    tokenFile: DEFAULT_TOKEN_FILE,
    stateFile: DEFAULT_STATE_FILE,
    days: DEFAULT_DAYS,
    watchSeconds: null,
    sampleSeconds: DEFAULT_SAMPLE_SECONDS,
    importFile: null,
    deviceName: null,
    osVersion: null,
    timeZone: null,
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
    } else if (flag === '--platform') {
      const val = readValue('--platform', inlineValue, indexRef);
      args.platform = detectDesktopPlatform(process.platform, val);
    } else if (flag === '--token-file') {
      const val = readValue('--token-file', inlineValue, indexRef).trim();
      if (!val) throw new Error('--token-file không được để trống.');
      args.tokenFile = path.resolve(val);
    } else if (flag === '--state-file') {
      const val = readValue('--state-file', inlineValue, indexRef).trim();
      if (!val) throw new Error('--state-file không được để trống.');
      args.stateFile = path.resolve(val);
    } else if (flag === '--import') {
      const val = readValue('--import', inlineValue, indexRef).trim();
      if (!val) throw new Error('--import không được để trống.');
      args.importFile = path.resolve(val);
    } else if (flag === '--device-name') {
      const val = sanitizeText(readValue('--device-name', inlineValue, indexRef), MAX_DEVICE_NAME_LEN);
      if (!val) throw new Error('--device-name không được để trống.');
      args.deviceName = val;
    } else if (flag === '--os-version') {
      const val = sanitizeText(readValue('--os-version', inlineValue, indexRef), MAX_OS_VERSION_LEN);
      if (!val) throw new Error('--os-version không được để trống.');
      args.osVersion = val;
    } else if (flag === '--timezone') {
      const val = readValue('--timezone', inlineValue, indexRef).trim();
      if (!isValidTimeZone(val)) {
        throw new Error(`--timezone không phải múi giờ IANA hợp lệ: "${val}".`);
      }
      args.timeZone = val;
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
    } else if (flag === '--sample') {
      const val = readValue('--sample', inlineValue, indexRef).trim();
      if (!INTEGER_RE.test(val)) {
        throw new Error(
          `--sample phải là số nguyên giây từ ${MIN_SAMPLE_SECONDS} đến ${MAX_SAMPLE_SECONDS}.`
        );
      }
      const n = Number.parseInt(val, 10);
      if (n < MIN_SAMPLE_SECONDS || n > MAX_SAMPLE_SECONDS) {
        throw new Error(
          `--sample phải nằm trong khoảng ${MIN_SAMPLE_SECONDS}..${MAX_SAMPLE_SECONDS} giây.`
        );
      }
      args.sampleSeconds = n;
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

export function getHelpText() {
  return [
    'KidsGuard Desktop Bridge — Đồng bộ thời gian sử dụng ứng dụng từ macOS & Linux',
    '',
    'Cách dùng:',
    '  npm run desktop:sync -- [tùy chọn]',
    '  node src/scripts/desktop-bridge.js [tùy chọn]',
    '',
    'Tùy chọn:',
    '  --platform <macos|linux> Ghi đè nền tảng (mặc định tự nhận diện process.platform)',
    '  --pair-code <XXXX-XXXX>  Ghép nối thiết bị mới với mã từ trang Cài đặt và đồng bộ ngay',
    `  --api <url>              Địa chỉ máy chủ KidsGuard (mặc định: ${DEFAULT_API_URL})`,
    `  --token-file <path>      Tệp lưu token thiết bị (mặc định: ${DEFAULT_TOKEN_FILE})`,
    `  --state-file <path>      Tệp tích lũy thời lượng hằng ngày (mặc định: ${DEFAULT_STATE_FILE})`,
    `  --days <1..14>           Số ngày lịch cần đồng bộ (mặc định: ${DEFAULT_DAYS})`,
    `  --watch <giây>           Tự động đồng bộ định kỳ mỗi N giây (>= ${MIN_WATCH_SECONDS})`,
    `  --sample <giây>          Chu kỳ lấy mẫu cửa sổ đang mở trong chế độ --watch (${MIN_SAMPLE_SECONDS}..${MAX_SAMPLE_SECONDS}, mặc định: ${DEFAULT_SAMPLE_SECONDS})`,
    '  --import <file.json>     Nhập & đồng bộ dữ liệu sử dụng từ tệp JSON',
    '  --device-name <tên>      Ghi đè tên thiết bị hiển thị',
    '  --os-version <phiên bản> Ghi đè thông tin hệ điều hành',
    '  --dry-run                Chỉ đọc và in kết quả thu thập, không gọi API hay ghi tệp',
    '  --diagnose               Kiểm tra môi trường, quyền hệ thống, máy chủ và token',
    '  --include-system         Bao gồm cả tiến trình/daemon hệ thống',
    '  --help, -h               Hiển thị hướng dẫn này',
    '',
    'Ví dụ:',
    '  npm run desktop:sync -- --diagnose',
    '  npm run desktop:sync -- --pair-code ABCD-EFGH',
    '  npm run desktop:sync -- --watch 300 --sample 15',
    '  npm run desktop:sync -- --platform macos --import ./usage.json --dry-run',
  ].join('\n');
}

// ============================================================================
// Diagnostics & Collection Orchestration
// ============================================================================

function resolveEffectiveTimeZone(explicitTz) {
  if (explicitTz && isValidTimeZone(explicitTz)) return explicitTz;
  try {
    const sysTz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (isValidTimeZone(sysTz)) return sysTz;
  } catch {
    // Fall back to default
  }
  return DEFAULT_TIMEZONE;
}

export async function runDiagnose(
  args,
  {
    hasExplicitApi = false,
    nodePlatform = process.platform,
    execFileImpl = execFile,
    fetchImpl = fetch,
    fsImpl = fs,
    hostnameImpl = os.hostname,
    knowledgeCDbPath = getDefaultMacKnowledgeCDbPath(),
    linuxPaths = {},
    env = process.env,
    log = console.log,
  } = {}
) {
  const detectedPlatform = detectDesktopPlatform(nodePlatform, args.platform);
  const tokenInfo = readTokenFileOptional(args.tokenFile);
  const effectiveApiUrl = hasExplicitApi
    ? args.apiUrl
    : tokenInfo.data?.apiUrl || args.apiUrl;

  const report = {
    hostPlatform: nodePlatform,
    targetPlatform: detectedPlatform,
    supportedHost: detectedPlatform !== null,
    checks: {},
    health: null,
    token: {
      file: args.tokenFile,
      exists: tokenInfo.exists,
      valid: null,
      error: tokenInfo.error,
    },
  };

  log('=== KidsGuard Desktop Bridge — Chẩn đoán hệ thống ===');
  log(`Hệ điều hành máy chạy: ${nodePlatform} | Nền tảng mục tiêu: ${detectedPlatform || 'Không hỗ trợ trực tiếp'}`);

  if (!detectedPlatform) {
    log(
      'Gợi ý: desktop-bridge hỗ trợ trực tiếp macOS và Linux. Trên Windows, hãy dùng "npm run windows:sync" hoặc truyền "--platform macos|linux --import <file.json>".'
    );
  } else if (detectedPlatform === 'macos') {
    const meta = await readMacMetadata({ execFileImpl, hostnameImpl });
    const batt = await readMacBattery({ execFileImpl });
    const active = await sampleMacActiveApp({ execFileImpl });
    const kc = await readMacKnowledgeCUsage({
      dbPath: knowledgeCDbPath,
      days: 1,
      execFileImpl,
      existsSyncImpl: (p) => fsImpl.existsSync(p),
    });
    report.checks = {
      metadata: meta,
      battery: batt,
      activeApp: active,
      knowledgeC: {
        available: kc.available,
        reason: kc.reason,
        guidance: kc.guidance,
        snapshotCount: kc.snapshots.length,
      },
    };
    log(`macOS metadata: ${meta.deviceName} | ${meta.osVersion || 'Không đọc được sw_vers'} | Pin: ${formatBatteryVi(batt)}`);
    log(
      `Screen Time (knowledgeC.db): ${kc.available ? `Sẵn sàng (${kc.snapshots.length} bản ghi gần nhất)` : `Chưa khả dụng (${kc.reason}) — ${kc.guidance}`}`
    );
    log(
      `Lấy mẫu cửa sổ (osascript): ${active.app ? `${active.app.app_name} (${active.app.package_name})` : active.error || 'Không có dữ liệu'}`
    );
  } else if (detectedPlatform === 'linux') {
    const meta = readLinuxMetadata({
      osReleasePaths: linuxPaths.osReleasePaths,
      fsImpl,
      hostnameImpl,
    });
    const batt = readLinuxBattery({
      powerSupplyDir: linuxPaths.powerSupplyDir,
      fsImpl,
    });
    const active = await sampleLinuxActiveWindow({
      execFileImpl,
      fsImpl,
      procDir: linuxPaths.procDir,
    });
    const displaySession = env.WAYLAND_DISPLAY
      ? `Wayland (${env.WAYLAND_DISPLAY})`
      : env.DISPLAY
        ? `X11 (${env.DISPLAY})`
        : 'Không có DISPLAY/WAYLAND_DISPLAY';
    report.checks = {
      metadata: meta,
      battery: batt,
      displaySession,
      activeWindow: active,
    };
    log(`Linux metadata: ${meta.deviceName} | ${meta.osVersion || 'Không đọc được /etc/os-release'} | Pin: ${formatBatteryVi(batt)}`);
    log(`Phiên đồ họa: ${displaySession}`);
    log(
      `Cửa sổ đang mở (${active.method}): ${active.app ? `${active.app.app_name} (${active.app.package_name})` : active.error || 'Không phát hiện cửa sổ X11'}`
    );
  }

  report.health = await checkServerHealth({ apiBase: effectiveApiUrl, fetchImpl });
  log(
    `Máy chủ API (${effectiveApiUrl}/api/health): ${report.health.ok ? `OK (${report.health.latencyMs}ms, db=${report.health.db || 'ok'})` : `Lỗi — ${report.health.error}`}`
  );

  if (tokenInfo.exists && tokenInfo.data) {
    const tokenCheck = await checkAgentToken({
      apiBase: effectiveApiUrl,
      agentToken: tokenInfo.data.agentToken,
      fetchImpl,
    });
    report.token.valid = tokenCheck.valid;
    report.token.status = tokenCheck.status;
    report.token.code = tokenCheck.code;
    report.token.message = tokenCheck.message;
    log(`Token thiết bị (${args.tokenFile}): ${tokenCheck.message}`);
  } else if (tokenInfo.error) {
    log(`Token thiết bị (${args.tokenFile}): Lỗi — ${tokenInfo.error}`);
  } else {
    log(`Token thiết bị (${args.tokenFile}): Chưa ghép nối (dùng --pair-code XXXX-XXXX để ghép nối).`);
  }

  return report;
}

export async function collectDesktopData(
  args,
  {
    nodePlatform = process.platform,
    execFileImpl = execFile,
    fsImpl = fs,
    hostnameImpl = os.hostname,
    knowledgeCDbPath = getDefaultMacKnowledgeCDbPath(),
    linuxPaths = {},
    now = new Date(),
    log = console.log,
    sampleActiveOnce = true,
  } = {}
) {
  const platform = detectDesktopPlatform(nodePlatform, args.platform);
  if (!platform) {
    throw new Error(
      `desktop-bridge chỉ hỗ trợ macOS và Linux (hiện tại: ${nodePlatform}). Trên Windows hãy chạy "npm run windows:sync", hoặc truyền "--platform macos|linux --import <file.json>".`
    );
  }

  const timeZone = resolveEffectiveTimeZone(args.timeZone);
  const nowDate = now instanceof Date ? now : new Date(now);
  const effectiveNow = Number.isNaN(nowDate.getTime()) ? new Date() : nowDate;
  const todayStr = formatDateInTimeZone(effectiveNow, timeZone);

  if (args.importFile) {
    if (!fsImpl.existsSync(args.importFile)) {
      throw new Error(`Không tìm thấy tệp JSON để nhập: "${args.importFile}".`);
    }
    const rawText = fsImpl.readFileSync(args.importFile, 'utf8');
    const imported = parseDesktopImportJson(rawText, {
      platform,
      timeZone,
      now: effectiveNow,
      includeSystem: args.includeSystem,
    });
    const hostFallback = sanitizeText(
      typeof hostnameImpl === 'function' ? hostnameImpl() : '',
      MAX_DEVICE_NAME_LEN
    );
    const defaultName = platform === 'macos' ? 'Mac Device' : 'Linux Desktop';
    return {
      platform,
      timeZone,
      metadata: {
        deviceName: args.deviceName || imported.metadata.deviceName || hostFallback || defaultName,
        osVersion: args.osVersion || imported.metadata.osVersion || null,
      },
      battery: imported.metadata.battery,
      snapshots: imported.snapshots,
      sourceMode: 'import',
    };
  }

  const state = loadUsageState(args.stateFile, platform);

  if (platform === 'macos') {
    const [meta, battery, kc] = await Promise.all([
      readMacMetadata({ execFileImpl, hostnameImpl }),
      readMacBattery({ execFileImpl }),
      readMacKnowledgeCUsage({
        dbPath: knowledgeCDbPath,
        timeZone,
        days: args.days,
        now: effectiveNow,
        includeSystem: args.includeSystem,
        execFileImpl,
        existsSyncImpl: (p) => fsImpl.existsSync(p),
      }),
    ]);

    if (!kc.available && kc.guidance) {
      log(`[Thông báo macOS] ${kc.guidance}`);
    }

    if (sampleActiveOnce) {
      const sampled = await sampleMacActiveApp({ execFileImpl });
      if (sampled.app && (args.includeSystem || !isMacSystemBundle(sampled.app.package_name))) {
        recordUsageSample(state, {
          date: todayStr,
          packageName: sampled.app.package_name,
          appName: sampled.app.app_name,
          deltaSeconds: args.sampleSeconds,
          now: effectiveNow,
        });
        if (!args.dryRun) {
          saveUsageState(args.stateFile, state);
        }
      }
    }

    const stateSnaps = stateToSnapshots(state, {
      platform: 'macos',
      timeZone,
      days: args.days,
      now: effectiveNow,
      includeSystem: args.includeSystem,
    });
    const mergedSnapshots = normalizeSnapshots([...kc.snapshots, ...stateSnaps], {
      fallbackAppName: (pkg) => resolveMacAppName(pkg),
      dropZero: true,
    });

    return {
      platform: 'macos',
      timeZone,
      metadata: {
        deviceName: args.deviceName || meta.deviceName,
        osVersion: args.osVersion || meta.osVersion,
      },
      battery,
      snapshots: mergedSnapshots,
      sourceMode: kc.available ? 'knowledgeC+sample' : 'osascript-sample',
    };
  }

  // Linux live collection
  const meta = readLinuxMetadata({
    osReleasePaths: linuxPaths.osReleasePaths,
    fsImpl,
    hostnameImpl,
  });
  const battery = readLinuxBattery({
    powerSupplyDir: linuxPaths.powerSupplyDir,
    fsImpl,
  });

  if (sampleActiveOnce) {
    const sampled = await sampleLinuxActiveWindow({
      execFileImpl,
      fsImpl,
      procDir: linuxPaths.procDir,
    });
    if (sampled.app && (args.includeSystem || !isLinuxSystemApp(sampled.app.package_name))) {
      recordUsageSample(state, {
        date: todayStr,
        packageName: sampled.app.package_name,
        appName: sampled.app.app_name,
        deltaSeconds: args.sampleSeconds,
        now: effectiveNow,
      });
      if (!args.dryRun) {
        saveUsageState(args.stateFile, state);
      }
    } else if (sampled.error) {
      log(`[Thông báo Linux] ${sampled.error}`);
    }
  }

  const snapshots = stateToSnapshots(state, {
    platform: 'linux',
    timeZone,
    days: args.days,
    now: effectiveNow,
    includeSystem: args.includeSystem,
  });

  return {
    platform: 'linux',
    timeZone,
    metadata: {
      deviceName: args.deviceName || meta.deviceName,
      osVersion: args.osVersion || meta.osVersion,
    },
    battery,
    snapshots,
    sourceMode: 'x11-sample',
  };
}

export async function runSyncOnce(
  args,
  {
    hasExplicitApi = false,
    nodePlatform = process.platform,
    execFileImpl = execFile,
    fetchImpl = fetch,
    fsImpl = fs,
    hostnameImpl = os.hostname,
    knowledgeCDbPath = getDefaultMacKnowledgeCDbPath(),
    linuxPaths = {},
    now = new Date(),
    log = console.log,
    sleepImpl = sleepAbortable,
    sampleActiveOnce = true,
    maxPayloadBytes = MAX_PAYLOAD_BYTES,
  } = {}
) {
  const collected = await collectDesktopData(args, {
    nodePlatform,
    execFileImpl,
    fsImpl,
    hostnameImpl,
    knowledgeCDbPath,
    linuxPaths,
    now,
    log,
    sampleActiveOnce,
  });
  const { platform, metadata, battery, snapshots } = collected;
  const distinctDays = new Set(snapshots.map((s) => s.date)).size;

  if (args.dryRun) {
    const previewPayload = buildUsagePayload({
      snapshots,
      battery,
      osVersion: metadata.osVersion,
      agentVersion: AGENT_VERSION,
      now,
      capToBatchLimit: false,
      fallbackAppName: (pkg) => resolveAppNameForPlatform(platform, pkg),
    });
    log(`[Dry-Run] Thiết bị (${platform}): ${metadata.deviceName}`);
    log(
      `[Dry-Run] Hệ điều hành: ${metadata.osVersion || 'Không rõ'} | Múi giờ: ${collected.timeZone} | Pin: ${formatBatteryVi(battery)}`
    );
    log(
      `[Dry-Run] Đã thu thập ${snapshots.length} bản ghi ứng dụng trong ${distinctDays} ngày (không gửi lên máy chủ).`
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
      platform,
      osVersion: metadata.osVersion,
      agentVersion: AGENT_VERSION,
      fetchImpl,
    });
    tokenState = {
      apiUrl: args.apiUrl,
      deviceId: String(pairRes.device.id),
      childId: String(pairRes.device.child_id),
      deviceName: pairRes.device.name || metadata.deviceName,
      platform,
      agentToken: pairRes.agent_token,
    };
    saveTokenFile(args.tokenFile, tokenState);
    log(
      `Đã ghép nối thành công "${tokenState.deviceName}" (${platform}, Thiết bị #${tokenState.deviceId}, Hồ sơ trẻ #${tokenState.childId}). Đã lưu token tại ${args.tokenFile}.`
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
    fallbackAppName: (pkg) => resolveAppNameForPlatform(platform, pkg),
  });

  if (!result.device_id) result.device_id = tokenState.deviceId;
  if (!result.child_id) result.child_id = tokenState.childId;

  const displayName = tokenState.deviceName || metadata.deviceName;
  log(
    `Đồng bộ hoàn tất — Thiết bị (${platform}): ${displayName} (${metadata.osVersion || platform}) | Pin: ${formatBatteryVi(battery)}`
  );
  log(
    `Dữ liệu gửi: ${distinctDays} ngày, ${result.snapshots_sent} bản ghi (${result.batches_sent} gói) | accepted=${result.accepted}, ignored_stale=${result.ignored_stale}, alerts_created=${result.alerts_created}`
  );
  if (result.source_switched) {
    log('Đã tự động chuyển nguồn dữ liệu chính của trẻ sang "Thiết bị trẻ".');
  }

  return { dryRun: false, collected, result };
}

export async function runWatchLoop(
  args,
  {
    hasExplicitApi = false,
    signal,
    nodePlatform = process.platform,
    execFileImpl = execFile,
    fetchImpl = fetch,
    fsImpl = fs,
    hostnameImpl = os.hostname,
    knowledgeCDbPath = getDefaultMacKnowledgeCDbPath(),
    linuxPaths = {},
    nowProvider = () => new Date(),
    sleepImpl = sleepAbortable,
    log = console.log,
    errorLog = console.error,
  } = {}
) {
  let currentArgs = { ...args };
  let firstRun = true;
  const platform = detectDesktopPlatform(nodePlatform, currentArgs.platform);
  if (!platform) {
    throw new Error(
      `desktop-bridge --watch chỉ hỗ trợ macOS và Linux (hiện tại: ${nodePlatform}).`
    );
  }
  const timeZone = resolveEffectiveTimeZone(currentArgs.timeZone);
  const sampleMs = currentArgs.sampleSeconds * 1000;
  const syncMs = currentArgs.watchSeconds * 1000;

  while (!signal?.aborted) {
    try {
      await runSyncOnce(currentArgs, {
        hasExplicitApi,
        nodePlatform,
        execFileImpl,
        fetchImpl,
        fsImpl,
        hostnameImpl,
        knowledgeCDbPath,
        linuxPaths,
        now: nowProvider(),
        log,
        sleepImpl,
        sampleActiveOnce: firstRun,
      });
      if (currentArgs.pairCode) {
        currentArgs = { ...currentArgs, pairCode: null };
      }
    } catch (err) {
      errorLog(`Lỗi đồng bộ: ${err.message}`);
      if (firstRun && currentArgs.pairCode) {
        throw err;
      }
      if (err?.statusCode === 401 && err?.apiCode === 'INVALID_AGENT_TOKEN') {
        throw err;
      }
      // 403 CHILD_PAUSED preserves token file and retries on next watch cycle
    }
    firstRun = false;

    if (signal?.aborted) break;

    let elapsedMs = 0;
    while (elapsedMs < syncMs && !signal?.aborted) {
      const waitMs = Math.min(sampleMs, syncMs - elapsedMs);
      await sleepImpl(waitMs, signal);
      if (signal?.aborted) break;
      elapsedMs += waitMs;

      if (!currentArgs.importFile) {
        const tickNow = nowProvider();
        const todayStr = formatDateInTimeZone(tickNow, timeZone);
        const sampled =
          platform === 'macos'
            ? await sampleMacActiveApp({ execFileImpl })
            : await sampleLinuxActiveWindow({
                execFileImpl,
                fsImpl,
                procDir: linuxPaths.procDir,
              });
        if (
          sampled.app &&
          (currentArgs.includeSystem || !isSystemAppForPlatform(platform, sampled.app.package_name))
        ) {
          const state = loadUsageState(currentArgs.stateFile, platform);
          recordUsageSample(state, {
            date: todayStr,
            packageName: sampled.app.package_name,
            appName: sampled.app.app_name,
            deltaSeconds: Math.max(1, Math.round(waitMs / 1000)),
            now: tickNow,
            maxGapSeconds: Math.max(300, currentArgs.sampleSeconds * 5),
          });
          if (!currentArgs.dryRun) {
            saveUsageState(currentArgs.stateFile, state);
          }
        }
      }
    }
  }
}

const CLI_BOOLEAN_FLAGS = ['dry-run', 'diagnose', 'include-system', 'help'];
const CLI_VALUE_FLAGS = [
  'platform',
  'pair-code',
  'api',
  'token-file',
  'state-file',
  'days',
  'watch',
  'sample',
  'import',
  'device-name',
  'os-version',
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

  if (args.diagnose) {
    try {
      await runDiagnose(args, { hasExplicitApi });
    } catch (err) {
      console.error(`Lỗi chẩn đoán: ${err.message}`);
      process.exitCode = 1;
    }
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
      console.log('\nĐang dừng chế độ theo dõi Desktop Bridge...');
      controller.abort();
    }
  };
  process.on('SIGINT', handleSignal);
  process.on('SIGTERM', handleSignal);

  try {
    await runWatchLoop(args, { hasExplicitApi, signal: controller.signal });
  } catch (err) {
    console.error(`Lỗi: ${err.message}`);
    process.exitCode = 1;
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
