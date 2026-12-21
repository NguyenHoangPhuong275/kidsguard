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
  DEFAULT_MAX_ATTEMPTS,
  DEFAULT_RETRY_BASE_MS,
  DEFAULT_TIMEZONE,
  MAX_APP_NAME_LEN,
  MAX_DEVICE_NAME_LEN,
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
  writeJsonAtomic,
} from './lib/bridge-client.js';

export {
  DEFAULT_API_URL,
  DEFAULT_TIMEZONE,
  REPO_ROOT,
  loadTokenFile,
  saveTokenFile,
};

export const DEFAULT_TOKEN_FILE = path.join(REPO_ROOT, '.local-windows-token.json');
export const DEFAULT_STATE_FILE = path.join(REPO_ROOT, '.local-windows-usage.json');
export const DEFAULT_DAYS = 7;
export const MIN_DAYS = 1;
export const MAX_DAYS = 14;
export const DEFAULT_SAMPLE_SECONDS = 5;
export const MIN_SAMPLE_SECONDS = 1;
export const MAX_SAMPLE_SECONDS = 60;
export const MIN_WATCH_SECONDS = 30;
export const AGENT_VERSION = 'windows-bridge/1.0.0';

const STATE_RETENTION_DAYS = 30;
const PS_TIMEOUT_MS = 15_000;
const PS_MAX_BUFFER_BYTES = 8 * 1024 * 1024;
const INTEGER_RE = /^\d+$/;

// Strictly constant PowerShell script — ZERO user input interpolation.
const WINDOWS_TELEMETRY_PS_SCRIPT = `
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
$ErrorActionPreference = 'SilentlyContinue'

$reg = Get-ItemProperty -Path 'HKLM:\\SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion'
$osInfo = @{
  productName = $reg.ProductName
  displayVersion = $reg.DisplayVersion
  releaseId = $reg.ReleaseId
  currentBuild = $reg.CurrentBuildNumber
  ubr = $reg.UBR
  envVersion = [System.Environment]::OSVersion.Version.ToString()
  hostname = $env:COMPUTERNAME
}

$batteries = @(Get-CimInstance -ClassName Win32_Battery | ForEach-Object {
  @{
    estimatedChargeRemaining = $_.EstimatedChargeRemaining
    batteryStatus = $_.BatteryStatus
  }
})

if (-not ('KidsGuardWin32' -as [type])) {
  Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
using System.Text;

public static class KidsGuardWin32 {
  public delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);

  [DllImport("user32.dll")]
  public static extern IntPtr GetForegroundWindow();

  [DllImport("user32.dll")]
  public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);

  [DllImport("user32.dll", CharSet = CharSet.Unicode)]
  public static extern int GetWindowText(IntPtr hWnd, StringBuilder lpString, int nMaxCount);

  [DllImport("user32.dll")]
  public static extern bool EnumChildWindows(IntPtr hWndParent, EnumWindowsProc lpEnumFunc, IntPtr lParam);

  public static uint ResolveForegroundPid(IntPtr hWnd, uint parentPid) {
    uint foundPid = parentPid;
    EnumChildWindows(hWnd, (child, lParam) => {
      uint childPid = 0;
      GetWindowThreadProcessId(child, out childPid);
      if (childPid != 0 && childPid != parentPid) {
        foundPid = childPid;
        return false;
      }
      return true;
    }, IntPtr.Zero);
    return foundPid;
  }

  public static string ReadWindowTitle(IntPtr hWnd) {
    if (hWnd == IntPtr.Zero) return "";
    StringBuilder sb = new StringBuilder(512);
    int len = GetWindowText(hWnd, sb, sb.Capacity);
    return len > 0 ? sb.ToString() : "";
  }
}
'@
}

$foreground = $null
$hwnd = [KidsGuardWin32]::GetForegroundWindow()
if ($hwnd -ne [IntPtr]::Zero) {
  [uint32]$fgPid = 0
  [void][KidsGuardWin32]::GetWindowThreadProcessId($hwnd, [ref]$fgPid)
  if ($fgPid -gt 0) {
    $proc = Get-Process -Id $fgPid
    if ($proc -and $proc.ProcessName -eq 'ApplicationFrameHost') {
      $uwpPid = [KidsGuardWin32]::ResolveForegroundPid($hwnd, $fgPid)
      if ($uwpPid -gt 0 -and $uwpPid -ne $fgPid) {
        $childProc = Get-Process -Id $uwpPid
        if ($childProc) {
          $proc = $childProc
          $fgPid = $uwpPid
        }
      }
    }
    if ($proc) {
      $title = [KidsGuardWin32]::ReadWindowTitle($hwnd)
      if (-not $title) { $title = $proc.MainWindowTitle }
      $foreground = @{
        pid = [int]$fgPid
        processName = [string]$proc.ProcessName
        windowTitle = [string]$title
        description = [string]$proc.Description
      }
    }
  }
}

$runningApps = @(Get-Process | Where-Object { $_.MainWindowHandle -ne 0 -and $_.ProcessName } | ForEach-Object {
  @{
    pid = [int]$_.Id
    processName = [string]$_.ProcessName
    windowTitle = [string]$_.MainWindowTitle
    description = [string]$_.Description
  }
})

@{
  os = $osInfo
  batteries = $batteries
  foreground = $foreground
  runningApps = $runningApps
} | ConvertTo-Json -Depth 4 -Compress
`.trim();

const WINDOWS_FOREGROUND_ONLY_PS_SCRIPT = `
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
$ErrorActionPreference = 'SilentlyContinue'

if (-not ('KidsGuardWin32' -as [type])) {
  Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
using System.Text;

public static class KidsGuardWin32 {
  public delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);

  [DllImport("user32.dll")]
  public static extern IntPtr GetForegroundWindow();

  [DllImport("user32.dll")]
  public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);

  [DllImport("user32.dll", CharSet = CharSet.Unicode)]
  public static extern int GetWindowText(IntPtr hWnd, StringBuilder lpString, int nMaxCount);

  [DllImport("user32.dll")]
  public static extern bool EnumChildWindows(IntPtr hWndParent, EnumWindowsProc lpEnumFunc, IntPtr lParam);

  public static uint ResolveForegroundPid(IntPtr hWnd, uint parentPid) {
    uint foundPid = parentPid;
    EnumChildWindows(hWnd, (child, lParam) => {
      uint childPid = 0;
      GetWindowThreadProcessId(child, out childPid);
      if (childPid != 0 && childPid != parentPid) {
        foundPid = childPid;
        return false;
      }
      return true;
    }, IntPtr.Zero);
    return foundPid;
  }

  public static string ReadWindowTitle(IntPtr hWnd) {
    if (hWnd == IntPtr.Zero) return "";
    StringBuilder sb = new StringBuilder(512);
    int len = GetWindowText(hWnd, sb, sb.Capacity);
    return len > 0 ? sb.ToString() : "";
  }
}
'@
}

$foreground = $null
$hwnd = [KidsGuardWin32]::GetForegroundWindow()
if ($hwnd -ne [IntPtr]::Zero) {
  [uint32]$fgPid = 0
  [void][KidsGuardWin32]::GetWindowThreadProcessId($hwnd, [ref]$fgPid)
  if ($fgPid -gt 0) {
    $proc = Get-Process -Id $fgPid
    if ($proc -and $proc.ProcessName -eq 'ApplicationFrameHost') {
      $uwpPid = [KidsGuardWin32]::ResolveForegroundPid($hwnd, $fgPid)
      if ($uwpPid -gt 0 -and $uwpPid -ne $fgPid) {
        $childProc = Get-Process -Id $uwpPid
        if ($childProc) {
          $proc = $childProc
          $fgPid = $uwpPid
        }
      }
    }
    if ($proc) {
      $title = [KidsGuardWin32]::ReadWindowTitle($hwnd)
      if (-not $title) { $title = $proc.MainWindowTitle }
      $foreground = @{
        pid = [int]$fgPid
        processName = [string]$proc.ProcessName
        windowTitle = [string]$title
        description = [string]$proc.Description
      }
    }
  }
}

@{ foreground = $foreground } | ConvertTo-Json -Depth 3 -Compress
`.trim();

export const CURATED_WINDOWS_APPS = Object.freeze({
  // Browsers
  chrome: 'Google Chrome',
  msedge: 'Microsoft Edge',
  firefox: 'Firefox',
  coccoc: 'Cốc Cốc',
  brave: 'Brave',
  opera: 'Opera',
  operagx: 'Opera GX',
  vivaldi: 'Vivaldi',
  arc: 'Arc',

  // Games & Launchers
  robloxplayerbeta: 'Roblox',
  robloxstudiobeta: 'Roblox Studio',
  'minecraft.windows': 'Minecraft',
  minecraftlauncher: 'Minecraft',
  minecraft: 'Minecraft',
  steam: 'Steam',
  epicgameslauncher: 'Epic Games',
  leagueclient: 'League of Legends',
  leagueclientux: 'League of Legends',
  'league of legends': 'League of Legends',
  'valorant-win64-shipping': 'VALORANT',
  valorant: 'VALORANT',
  genshinimpact: 'Genshin Impact',
  starrail: 'Honkai: Star Rail',
  zenlesszonezero: 'Zenless Zone Zero',
  garena: 'Garena',
  'fortniteclient-win64-shipping': 'Fortnite',
  cs2: 'Counter-Strike 2',
  dota2: 'Dota 2',
  bluestacks: 'BlueStacks',
  'hd-player': 'BlueStacks',
  dnplayer: 'LDPlayer',

  // Social & Messaging
  zalo: 'Zalo',
  discord: 'Discord',
  telegram: 'Telegram',
  messenger: 'Messenger',
  whatsapp: 'WhatsApp',
  viber: 'Viber',
  skype: 'Skype',
  slack: 'Slack',
  teams: 'Microsoft Teams',
  'ms-teams': 'Microsoft Teams',
  zoom: 'Zoom',

  // Video, Music & Creative
  spotify: 'Spotify',
  vlc: 'VLC Media Player',
  capcut: 'CapCut',
  obs64: 'OBS Studio',
  obs32: 'OBS Studio',
  photoshop: 'Adobe Photoshop',
  illustrator: 'Adobe Illustrator',
  'adobe premiere pro': 'Adobe Premiere Pro',
  blender: 'Blender',
  figma: 'Figma',
  canva: 'Canva',
  tiktok: 'TikTok',
  netflix: 'Netflix',

  // Study, Office & Dev
  code: 'VS Code',
  'code - insiders': 'VS Code Insiders',
  cursor: 'Cursor',
  windsurf: 'Windsurf',
  winword: 'Microsoft Word',
  excel: 'Microsoft Excel',
  powerpnt: 'Microsoft PowerPoint',
  onenote: 'Microsoft OneNote',
  outlook: 'Microsoft Outlook',
  olk: 'Microsoft Outlook',
  'soffice.bin': 'LibreOffice',
  notion: 'Notion',
  obsidian: 'Obsidian',
  anki: 'Anki',
  acrobat: 'Adobe Acrobat',
  acrord32: 'Adobe Acrobat Reader',
  foxitpdfreader: 'Foxit PDF Reader',
  'notepad++': 'Notepad++',
  notepadplusplus: 'Notepad++',
  notepad: 'Notepad',
  windowsterminal: 'Windows Terminal',
  pycharm64: 'PyCharm',
  idea64: 'IntelliJ IDEA',
  devenv: 'Visual Studio',
  'scratch desktop': 'Scratch',
  'scratch 3': 'Scratch',
  geogebra: 'GeoGebra',
});

const SYSTEM_WINDOWS_PROCESSES = new Set([
  'idle',
  'system',
  'registry',
  'smss',
  'csrss',
  'wininit',
  'winlogon',
  'services',
  'lsass',
  'svchost',
  'dwm',
  'explorer',
  'taskmgr',
  'taskhost',
  'taskhostw',
  'sihost',
  'ctfmon',
  'conhost',
  'fontdrvhost',
  'audiodg',
  'spoolsv',
  'searchhost',
  'searchapp',
  'searchui',
  'searchindexer',
  'searchprotocolhost',
  'searchfilterhost',
  'startmenuexperiencehost',
  'shellexperiencehost',
  'shellhost',
  'lockapp',
  'logonui',
  'runtimebroker',
  'applicationframehost',
  'textinputhost',
  'widgetservice',
  'widgets',
  'phoneexperiencehost',
  'systemsettings',
  'systemsettingsbroker',
  'securityhealthsystray',
  'securityhealthhost',
  'securityhealthservice',
  'msmpeng',
  'smartscreen',
  'dllhost',
  'rundll32',
  'mmc',
  'msiexec',
  'wuauclt',
  'tiworker',
  'trustedinstaller',
  'wmiprvse',
  'wudfhost',
  'dashost',
  'backgroundtaskhost',
  'compattelrunner',
  'musnotification',
  'pickerhost',
  'credentialuibroker',
  'consent',
  'useroobebroker',
  'werfault',
  'wermgr',
  'crashpad_handler',
  'openconsole',
]);

const SYSTEM_WINDOWS_PATTERNS = [
  /^(?:windows|microsoft)\.internal\./i,
  /(?:^|_)broker$/i,
  /^securityhealth/i,
  /experiencehost$/i,
];

const GENERIC_DESCRIPTIONS = new Set([
  'application frame host',
  'host process for windows services',
  'windows explorer',
  'windows command processor',
  'console window host',
  'desktop window manager',
  'runtime broker',
]);

function stripProcessDecoration(raw) {
  if (typeof raw !== 'string') return '';
  let clean = sanitizeText(raw, MAX_PACKAGE_NAME_LEN).toLowerCase();
  if (clean.startsWith('win:') || clean.startsWith('win.')) {
    clean = clean.slice(4);
  }
  if (clean.endsWith('.exe')) {
    clean = clean.slice(0, -4);
  }
  return clean.trim();
}

export function normalizeWindowsPackageName(processName) {
  const base = stripProcessDecoration(processName);
  if (!base) return '';
  const slug = base
    .replace(/\+/g, 'plus')
    .replace(/\s+/g, '-')
    .replace(/[^a-z0-9._-]/g, '')
    .replace(/^[^a-z0-9]+|[^a-z0-9]+$/g, '');
  if (!slug) return '';
  return sanitizeText(`win:${slug}`, MAX_PACKAGE_NAME_LEN);
}

export function isSystemWindowsProcess(processOrPackage) {
  const base = stripProcessDecoration(processOrPackage);
  if (!base) return true;
  if (Object.hasOwn(CURATED_WINDOWS_APPS, base)) return false;
  if (SYSTEM_WINDOWS_PROCESSES.has(base)) return true;
  return SYSTEM_WINDOWS_PATTERNS.some((re) => re.test(base));
}

function formatFallbackProcessName(baseName) {
  const spaced = baseName
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/[._-]+/g, ' ')
    .trim();
  if (!spaced) return 'Unknown App';
  return spaced
    .split(/\s+/)
    .map((word) => (word.length > 0 ? word[0].toUpperCase() + word.slice(1) : ''))
    .join(' ');
}

export function resolveWindowsAppName(
  processName,
  { description = '', windowTitle = '', customMap = {} } = {}
) {
  const rawClean = sanitizeText(processName, MAX_PACKAGE_NAME_LEN);
  const base = stripProcessDecoration(rawClean);
  if (!base) return 'Unknown App';

  if (customMap && typeof customMap === 'object') {
    const pkg = normalizeWindowsPackageName(base);
    for (const [k, v] of Object.entries(customMap)) {
      if (typeof v !== 'string') continue;
      const keyNorm = stripProcessDecoration(k);
      if (k.toLowerCase() === pkg || keyNorm === base) {
        const cleanVal = sanitizeText(v, MAX_APP_NAME_LEN);
        if (cleanVal) return cleanVal;
      }
    }
  }

  const cleanDesc = sanitizeText(description, MAX_APP_NAME_LEN);
  const cleanTitle = sanitizeText(windowTitle, MAX_APP_NAME_LEN);

  // Context-aware disambiguation for shared executable names
  if (base === 'browser' && /cốc\s*cốc|coccoc/i.test(`${cleanDesc} ${cleanTitle}`)) {
    return 'Cốc Cốc';
  }
  if (base === 'javaw' && /\bminecraft\b/i.test(cleanTitle)) {
    return 'Minecraft';
  }

  if (Object.hasOwn(CURATED_WINDOWS_APPS, base)) {
    return CURATED_WINDOWS_APPS[base];
  }

  // Try matching hyphenated slug against curated map keys with spaces (e.g. win.league-of-legends)
  const spacedBase = base.replace(/-/g, ' ');
  if (Object.hasOwn(CURATED_WINDOWS_APPS, spacedBase)) {
    return CURATED_WINDOWS_APPS[spacedBase];
  }

  if (cleanDesc && !GENERIC_DESCRIPTIONS.has(cleanDesc.toLowerCase())) {
    return cleanDesc;
  }

  const displaySource = rawClean
    .replace(/^win[:.]/i, '')
    .replace(/\.exe$/i, '')
    .trim();
  return sanitizeText(formatFallbackProcessName(displaySource || base), MAX_APP_NAME_LEN);
}

export function formatWindowsOsVersion(osInfo) {
  if (!osInfo || typeof osInfo !== 'object') {
    return sanitizeText(`Windows ${os.release()}`, MAX_OS_VERSION_LEN);
  }

  let productName = sanitizeText(osInfo.productName, 40);
  const displayVersion = sanitizeText(osInfo.displayVersion || osInfo.releaseId, 16);
  const buildNum = Number.parseInt(String(osInfo.currentBuild || ''), 10);
  const hasBuild = Number.isInteger(buildNum) && buildNum > 0;

  // Windows 11 compatibility quirk: registry ProductName often remains "Windows 10 ..." on build >= 22000
  if (hasBuild && buildNum >= 22000) {
    if (!productName) {
      productName = 'Windows 11';
    } else if (/Windows\s+10/i.test(productName)) {
      productName = productName.replace(/Windows\s+10/i, 'Windows 11');
    }
  }

  if (!productName) {
    const envVer = sanitizeText(osInfo.envVersion, 30);
    return sanitizeText(envVer ? `Windows ${envVer}` : `Windows ${os.release()}`, MAX_OS_VERSION_LEN);
  }

  const parts = [productName];
  if (displayVersion && !productName.toLowerCase().includes(displayVersion.toLowerCase())) {
    parts.push(displayVersion);
  }
  if (hasBuild) {
    parts.push(`(${buildNum})`);
  }

  return sanitizeText(parts.join(' '), MAX_OS_VERSION_LEN);
}

export function parseWindowsBattery(rawBatteries) {
  const list = Array.isArray(rawBatteries)
    ? rawBatteries
    : rawBatteries && typeof rawBatteries === 'object'
      ? [rawBatteries]
      : [];

  const levels = [];
  let sawCharging = false;
  let sawDischarging = false;

  // Win32_Battery.BatteryStatus values:
  // 2 (AC/Connected), 3 (Fully Charged), 6..9 (Charging states) -> plugged in / charging
  // 1 (Discharging/Other), 4 (Low), 5 (Critical), 11 (Partially Charged) -> discharging
  const CHARGING_CODES = new Set([2, 3, 6, 7, 8, 9]);
  const DISCHARGING_CODES = new Set([1, 4, 5, 11]);

  for (const item of list) {
    if (!item || typeof item !== 'object') continue;
    const rawLevel = item.estimatedChargeRemaining ?? item.EstimatedChargeRemaining;
    if (rawLevel !== null && rawLevel !== undefined && rawLevel !== '') {
      const n = Number(rawLevel);
      if (Number.isFinite(n) && n >= 0) {
        levels.push(Math.max(0, Math.min(100, Math.round(n))));
      }
    }

    const rawStatus = item.batteryStatus ?? item.BatteryStatus;
    if (rawStatus !== null && rawStatus !== undefined && rawStatus !== '') {
      const code = Number(rawStatus);
      if (CHARGING_CODES.has(code)) sawCharging = true;
      else if (DISCHARGING_CODES.has(code)) sawDischarging = true;
    }
  }

  if (levels.length === 0) {
    return { battery_level: null, is_charging: null };
  }

  const avgLevel = Math.round(levels.reduce((sum, v) => sum + v, 0) / levels.length);
  const isCharging = sawCharging ? true : sawDischarging ? false : null;

  return {
    battery_level: Math.max(0, Math.min(100, avgLevel)),
    is_charging: isCharging,
  };
}

export function parseWindowsTelemetryOutput(stdout) {
  if (typeof stdout !== 'string' || !stdout.trim()) {
    throw new Error('PowerShell không trả về dữ liệu hệ thống Windows.');
  }

  const trimmed = stdout.replace(/^\uFEFF/, '').trim();
  const jsonStart = trimmed.indexOf('{');
  const jsonEnd = trimmed.lastIndexOf('}');
  if (jsonStart < 0 || jsonEnd < jsonStart) {
    throw new Error('Đầu ra PowerShell không chứa JSON hợp lệ.');
  }

  let parsed;
  try {
    parsed = JSON.parse(trimmed.slice(jsonStart, jsonEnd + 1));
  } catch (err) {
    throw new Error(`Không thể phân tích JSON từ PowerShell: ${err.message}`);
  }

  const hostname =
    sanitizeText(parsed?.os?.hostname, MAX_DEVICE_NAME_LEN) ||
    sanitizeText(os.hostname(), MAX_DEVICE_NAME_LEN) ||
    'Windows PC';

  const osVersion = formatWindowsOsVersion(parsed?.os);
  const battery = parseWindowsBattery(parsed?.batteries);

  let foreground = null;
  if (parsed?.foreground && typeof parsed.foreground === 'object' && parsed.foreground.processName) {
    const processName = sanitizeText(parsed.foreground.processName, MAX_PACKAGE_NAME_LEN);
    const packageName = normalizeWindowsPackageName(processName);
    if (packageName) {
      const description = sanitizeText(parsed.foreground.description, MAX_APP_NAME_LEN);
      const windowTitle = sanitizeText(parsed.foreground.windowTitle, MAX_APP_NAME_LEN);
      foreground = {
        pid: Number.isInteger(Number(parsed.foreground.pid)) ? Number(parsed.foreground.pid) : null,
        process_name: processName,
        package_name: packageName,
        app_name: resolveWindowsAppName(processName, { description, windowTitle }),
        window_title: windowTitle,
        description,
        is_system: isSystemWindowsProcess(processName),
      };
    }
  }

  const rawRunning = Array.isArray(parsed?.runningApps)
    ? parsed.runningApps
    : parsed?.runningApps && typeof parsed.runningApps === 'object'
      ? [parsed.runningApps]
      : [];

  const runningByPkg = new Map();
  for (const proc of rawRunning) {
    if (!proc || typeof proc !== 'object' || !proc.processName) continue;
    const processName = sanitizeText(proc.processName, MAX_PACKAGE_NAME_LEN);
    const packageName = normalizeWindowsPackageName(processName);
    if (!packageName) continue;
    if (!runningByPkg.has(packageName)) {
      const description = sanitizeText(proc.description, MAX_APP_NAME_LEN);
      const windowTitle = sanitizeText(proc.windowTitle, MAX_APP_NAME_LEN);
      runningByPkg.set(packageName, {
        pid: Number.isInteger(Number(proc.pid)) ? Number(proc.pid) : null,
        process_name: processName,
        package_name: packageName,
        app_name: resolveWindowsAppName(processName, { description, windowTitle }),
        window_title: windowTitle,
        is_system: isSystemWindowsProcess(processName),
      });
    }
  }

  return {
    hostname,
    osVersion,
    battery,
    foreground,
    runningApps: Array.from(runningByPkg.values()),
  };
}

export function runPowerShellCommand(
  script,
  { execFileImpl = execFile, timeoutMs = PS_TIMEOUT_MS } = {}
) {
  return new Promise((resolve, reject) => {
    execFileImpl(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', script],
      {
        encoding: 'utf8',
        maxBuffer: PS_MAX_BUFFER_BYTES,
        timeout: timeoutMs,
        windowsHide: true,
      },
      (err, stdout, stderr) => {
        if (err) {
          if (err.code === 'ENOENT') {
            reject(
              new Error(
                'Không tìm thấy "powershell.exe". windows-bridge yêu cầu Windows 10/11 (hoặc dùng cờ --import <file.json>).'
              )
            );
            return;
          }
          const detail = sanitizeText(stderr || err.message || '', 300);
          reject(new Error(`Lỗi thực thi PowerShell: ${detail}`));
          return;
        }
        resolve(typeof stdout === 'string' ? stdout : String(stdout || ''));
      }
    );
  });
}

export async function collectWindowsTelemetry({ execFileImpl = execFile } = {}) {
  const stdout = await runPowerShellCommand(WINDOWS_TELEMETRY_PS_SCRIPT, { execFileImpl });
  return parseWindowsTelemetryOutput(stdout);
}

export async function collectForegroundSampleOnly({ execFileImpl = execFile } = {}) {
  const stdout = await runPowerShellCommand(WINDOWS_FOREGROUND_ONLY_PS_SCRIPT, { execFileImpl });
  const parsed = parseWindowsTelemetryOutput(stdout);
  return parsed.foreground;
}

export function createEmptyUsageState() {
  return {
    version: 1,
    updated_at: null,
    last_active_date: null,
    last_active_package: null,
    days: {},
  };
}

export function loadUsageState(stateFile) {
  if (!stateFile || typeof stateFile !== 'string' || hasNullByte(stateFile)) {
    throw new Error('Đường dẫn tệp trạng thái sử dụng không hợp lệ.');
  }
  if (!fs.existsSync(stateFile)) {
    return createEmptyUsageState();
  }
  let parsed;
  try {
    parsed = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
  } catch {
    throw new Error(
      `Tệp trạng thái "${stateFile}" không phải JSON hợp lệ. Hãy kiểm tra hoặc xóa tệp để khởi tạo lại.`
    );
  }
  if (!parsed || typeof parsed !== 'object') {
    return createEmptyUsageState();
  }

  const normalized = createEmptyUsageState();
  normalized.updated_at = typeof parsed.updated_at === 'string' ? parsed.updated_at : null;
  normalized.last_active_date = isValidDateString(parsed.last_active_date)
    ? parsed.last_active_date
    : null;
  normalized.last_active_package =
    typeof parsed.last_active_package === 'string'
      ? sanitizeText(parsed.last_active_package, MAX_PACKAGE_NAME_LEN) || null
      : null;

  if (parsed.days && typeof parsed.days === 'object') {
    for (const [dateStr, dayMap] of Object.entries(parsed.days)) {
      if (!isValidDateString(dateStr) || !dayMap || typeof dayMap !== 'object') continue;
      const cleanDay = {};
      for (const [rawPkg, rec] of Object.entries(dayMap)) {
        if (!rec || typeof rec !== 'object') continue;
        const pkg = normalizeWindowsPackageName(rec.package_name || rawPkg);
        if (!pkg) continue;
        const fgRaw = Number(rec.foreground_seconds);
        if (!Number.isFinite(fgRaw) || fgRaw < 0) continue;
        const lcRaw = Number(rec.launch_count ?? 0);
        cleanDay[pkg] = {
          package_name: pkg,
          app_name: sanitizeText(rec.app_name, MAX_APP_NAME_LEN) || resolveWindowsAppName(pkg),
          foreground_seconds: Math.max(0, Math.min(MAX_FOREGROUND_SECONDS, Math.round(fgRaw))),
          launch_count: Number.isFinite(lcRaw)
            ? Math.max(0, Math.min(MAX_LAUNCH_COUNT, Math.round(lcRaw)))
            : 0,
          last_seen_at: typeof rec.last_seen_at === 'string' ? rec.last_seen_at : null,
        };
      }
      if (Object.keys(cleanDay).length > 0) {
        normalized.days[dateStr] = cleanDay;
      }
    }
  }

  return normalized;
}

export function saveUsageState(
  stateFile,
  state,
  { timeZone = DEFAULT_TIMEZONE, now = new Date(), retainDays = STATE_RETENTION_DAYS } = {}
) {
  const resolvedTz = isValidTimeZone(timeZone) ? timeZone : DEFAULT_TIMEZONE;
  const nowDate = now instanceof Date ? now : new Date(now);
  const effectiveNow = Number.isNaN(nowDate.getTime()) ? new Date() : nowDate;
  const todayStr = formatDateInTimeZone(effectiveNow, resolvedTz);
  const minRetainDate = shiftDateString(todayStr, -(retainDays - 1));

  const prunedDays = {};
  if (state?.days && typeof state.days === 'object') {
    for (const [dateStr, dayMap] of Object.entries(state.days)) {
      if (!isValidDateString(dateStr)) continue;
      if (dateStr < minRetainDate) continue;
      if (dayMap && typeof dayMap === 'object' && Object.keys(dayMap).length > 0) {
        prunedDays[dateStr] = dayMap;
      }
    }
  }

  const out = {
    version: 1,
    updated_at: effectiveNow.toISOString(),
    last_active_date: state?.last_active_date || null,
    last_active_package: state?.last_active_package || null,
    days: prunedDays,
  };

  writeJsonAtomic(stateFile, out, { mode: 0o600 });
  return out;
}

export function recordForegroundSample(
  state,
  {
    foreground,
    deltaSeconds = DEFAULT_SAMPLE_SECONDS,
    timeZone = DEFAULT_TIMEZONE,
    now = new Date(),
    includeSystem = false,
  } = {}
) {
  const resolvedTz = isValidTimeZone(timeZone) ? timeZone : DEFAULT_TIMEZONE;
  const nowDate = now instanceof Date ? now : new Date(now);
  const effectiveNow = Number.isNaN(nowDate.getTime()) ? new Date() : nowDate;
  const dateStr = formatDateInTimeZone(effectiveNow, resolvedTz);

  if (!foreground || !foreground.package_name) {
    state.last_active_package = null;
    return { recorded: false, reason: 'no_foreground_window', date: dateStr };
  }

  const pkg = normalizeWindowsPackageName(foreground.package_name);
  if (!pkg) {
    state.last_active_package = null;
    return { recorded: false, reason: 'invalid_package', date: dateStr };
  }

  if (!includeSystem && isSystemWindowsProcess(pkg)) {
    state.last_active_package = null;
    return { recorded: false, reason: 'system_process', date: dateStr, package_name: pkg };
  }

  const safeDelta = Math.max(
    1,
    Math.min(MAX_FOREGROUND_SECONDS, Math.round(Number(deltaSeconds) || 0))
  );

  if (!state.days[dateStr]) {
    state.days[dateStr] = {};
  }

  const appName = sanitizeText(foreground.app_name, MAX_APP_NAME_LEN) || resolveWindowsAppName(pkg);
  const isNewSessionFocus =
    state.last_active_date !== dateStr || state.last_active_package !== pkg;

  const existing = state.days[dateStr][pkg];
  if (existing) {
    existing.foreground_seconds = Math.min(
      MAX_FOREGROUND_SECONDS,
      existing.foreground_seconds + safeDelta
    );
    if (isNewSessionFocus) {
      existing.launch_count = Math.min(MAX_LAUNCH_COUNT, existing.launch_count + 1);
    }
    if (appName) {
      existing.app_name = appName;
    }
    existing.last_seen_at = effectiveNow.toISOString();
  } else {
    state.days[dateStr][pkg] = {
      package_name: pkg,
      app_name: appName,
      foreground_seconds: safeDelta,
      launch_count: 1,
      last_seen_at: effectiveNow.toISOString(),
    };
  }

  state.last_active_date = dateStr;
  state.last_active_package = pkg;
  state.updated_at = effectiveNow.toISOString();

  return {
    recorded: true,
    date: dateStr,
    package_name: pkg,
    app_name: state.days[dateStr][pkg].app_name,
    foreground_seconds: state.days[dateStr][pkg].foreground_seconds,
    launch_count: state.days[dateStr][pkg].launch_count,
  };
}

export function mergeSnapshotsIntoState(state, snapshots, { now = new Date() } = {}) {
  const nowDate = now instanceof Date ? now : new Date(now);
  const effectiveNow = Number.isNaN(nowDate.getTime()) ? new Date() : nowDate;
  let merged = 0;

  if (!Array.isArray(snapshots)) return 0;

  for (const snap of snapshots) {
    if (!snap || typeof snap !== 'object') continue;
    if (!isValidDateString(snap.date)) continue;
    const pkg = normalizeWindowsPackageName(snap.package_name);
    if (!pkg) continue;
    const fg = Math.max(0, Math.min(MAX_FOREGROUND_SECONDS, Math.round(Number(snap.foreground_seconds) || 0)));
    if (fg <= 0) continue;
    const lc = Math.max(0, Math.min(MAX_LAUNCH_COUNT, Math.round(Number(snap.launch_count) || 0)));
    const appName = sanitizeText(snap.app_name, MAX_APP_NAME_LEN) || resolveWindowsAppName(pkg);

    if (!state.days[snap.date]) {
      state.days[snap.date] = {};
    }
    const existing = state.days[snap.date][pkg];
    if (existing) {
      if (fg > existing.foreground_seconds) {
        existing.foreground_seconds = fg;
        existing.app_name = appName;
      }
      if (lc > existing.launch_count) {
        existing.launch_count = lc;
      }
      existing.last_seen_at = effectiveNow.toISOString();
    } else {
      state.days[snap.date][pkg] = {
        package_name: pkg,
        app_name: appName,
        foreground_seconds: fg,
        launch_count: lc,
        last_seen_at: effectiveNow.toISOString(),
      };
    }
    merged += 1;
  }

  if (merged > 0) {
    state.updated_at = effectiveNow.toISOString();
  }
  return merged;
}

export function extractSnapshotsFromState(
  state,
  {
    days = DEFAULT_DAYS,
    timeZone = DEFAULT_TIMEZONE,
    now = new Date(),
    includeSystem = false,
  } = {}
) {
  const resolvedTz = isValidTimeZone(timeZone) ? timeZone : DEFAULT_TIMEZONE;
  const clampedDays =
    Number.isInteger(days) && days >= MIN_DAYS && days <= MAX_DAYS ? days : DEFAULT_DAYS;
  const nowDate = now instanceof Date ? now : new Date(now);
  const effectiveNow = Number.isNaN(nowDate.getTime()) ? new Date() : nowDate;
  const todayStr = formatDateInTimeZone(effectiveNow, resolvedTz);
  const minDateStr = shiftDateString(todayStr, -(clampedDays - 1));

  const out = [];
  if (!state?.days || typeof state.days !== 'object') return out;

  for (const [dateStr, dayMap] of Object.entries(state.days)) {
    if (!isValidDateString(dateStr)) continue;
    if (dateStr < minDateStr || dateStr > todayStr) continue;
    if (!dayMap || typeof dayMap !== 'object') continue;

    for (const [rawPkg, rec] of Object.entries(dayMap)) {
      if (!rec || typeof rec !== 'object') continue;
      const pkg = normalizeWindowsPackageName(rec.package_name || rawPkg);
      if (!pkg) continue;
      if (!includeSystem && isSystemWindowsProcess(pkg)) continue;
      const fg = Math.max(
        0,
        Math.min(MAX_FOREGROUND_SECONDS, Math.round(Number(rec.foreground_seconds) || 0))
      );
      if (fg <= 0) continue;
      const lc = Math.max(0, Math.min(MAX_LAUNCH_COUNT, Math.round(Number(rec.launch_count) || 0)));
      out.push({
        date: dateStr,
        package_name: pkg,
        app_name: sanitizeText(rec.app_name, MAX_APP_NAME_LEN) || resolveWindowsAppName(pkg),
        foreground_seconds: fg,
        launch_count: lc,
      });
    }
  }

  return out.sort(compareSnapshots);
}

export function parseWindowsImportJson(
  rawText,
  { timeZone = DEFAULT_TIMEZONE, now = new Date(), includeSystem = false } = {}
) {
  if (typeof rawText !== 'string' || !rawText.trim()) {
    throw new Error('Tệp JSON nhập (--import) bị rỗng.');
  }
  if (hasNullByte(rawText)) {
    throw new Error('Tệp JSON nhập (--import) chứa ký tự NUL không hợp lệ.');
  }

  let parsed;
  try {
    parsed = JSON.parse(rawText.replace(/^\uFEFF/, ''));
  } catch (err) {
    throw new Error(`Tệp --import không phải JSON hợp lệ: ${err.message}`);
  }

  const resolvedTz = isValidTimeZone(timeZone) ? timeZone : DEFAULT_TIMEZONE;
  const nowDate = now instanceof Date ? now : new Date(now);
  const effectiveNow = Number.isNaN(nowDate.getTime()) ? new Date() : nowDate;
  const todayStr = formatDateInTimeZone(effectiveNow, resolvedTz);

  const rawItems = [];
  if (Array.isArray(parsed)) {
    rawItems.push(...parsed);
  } else if (parsed && typeof parsed === 'object') {
    if (Array.isArray(parsed.snapshots)) {
      rawItems.push(...parsed.snapshots);
    } else if (parsed.days && typeof parsed.days === 'object') {
      for (const [dateStr, dayMap] of Object.entries(parsed.days)) {
        if (!dayMap || typeof dayMap !== 'object') continue;
        for (const [pkgKey, rec] of Object.entries(dayMap)) {
          if (rec && typeof rec === 'object') {
            rawItems.push({ date: dateStr, package_name: rec.package_name || pkgKey, ...rec });
          }
        }
      }
    } else {
      throw new Error(
        'Định dạng --import không hợp lệ. Cần mảng snapshots, đối tượng { "snapshots": [...] }, hoặc tệp trạng thái { "days": { ... } }.'
      );
    }
  } else {
    throw new Error('Định dạng --import không hợp lệ.');
  }

  const deduped = new Map();
  for (const item of rawItems) {
    if (!item || typeof item !== 'object') continue;

    const dateStr = item.date === undefined || item.date === null ? todayStr : String(item.date).trim();
    if (!isValidDateString(dateStr)) continue;

    const rawProc = item.package_name ?? item.process_name ?? item.processName ?? item.app;
    const pkg = normalizeWindowsPackageName(rawProc);
    if (!pkg) continue;
    if (!includeSystem && isSystemWindowsProcess(pkg)) continue;

    let fgRaw;
    if (item.foreground_seconds !== undefined && item.foreground_seconds !== null) {
      fgRaw = Number(item.foreground_seconds);
    } else if (item.seconds !== undefined && item.seconds !== null) {
      fgRaw = Number(item.seconds);
    } else if (item.minutes !== undefined && item.minutes !== null) {
      fgRaw = Number(item.minutes) * 60;
    } else {
      continue;
    }
    if (!Number.isFinite(fgRaw) || fgRaw <= 0) continue;

    const fg = Math.min(MAX_FOREGROUND_SECONDS, Math.round(fgRaw));
    const lcRaw = Number(item.launch_count ?? item.launches ?? 0);
    const lc = Number.isFinite(lcRaw) ? Math.max(0, Math.min(MAX_LAUNCH_COUNT, Math.round(lcRaw))) : 0;
    const appName =
      sanitizeText(item.app_name ?? item.appName, MAX_APP_NAME_LEN) ||
      resolveWindowsAppName(rawProc);

    const key = `${dateStr}\u0001${pkg}`;
    const existing = deduped.get(key);
    if (existing) {
      if (fg > existing.foreground_seconds) {
        existing.foreground_seconds = fg;
        existing.app_name = appName;
      }
      if (lc > existing.launch_count) {
        existing.launch_count = lc;
      }
    } else {
      deduped.set(key, {
        date: dateStr,
        package_name: pkg,
        app_name: appName,
        foreground_seconds: fg,
        launch_count: lc,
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
  return buildSharedUsagePayload({
    snapshots,
    battery,
    osVersion,
    agentVersion: sanitizeText(agentVersion, 40) || AGENT_VERSION,
    now,
    capToBatchLimit: false,
    fallbackAppName: resolveWindowsAppName,
  });
}

export function parseCliArgs(argv = []) {
  const args = {
    pairCode: null,
    apiUrl: DEFAULT_API_URL,
    tokenFile: DEFAULT_TOKEN_FILE,
    stateFile: DEFAULT_STATE_FILE,
    deviceName: null,
    timeZone: null,
    days: DEFAULT_DAYS,
    watchSeconds: null,
    sampleSeconds: DEFAULT_SAMPLE_SECONDS,
    importFile: null,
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
      if (!val) throw new Error('--import phải chỉ định đường dẫn tệp JSON.');
      args.importFile = path.resolve(val);
    } else if (flag === '--device-name') {
      const val = sanitizeText(readValue('--device-name', inlineValue, indexRef), MAX_DEVICE_NAME_LEN);
      if (!val) throw new Error('--device-name không được để trống.');
      args.deviceName = val;
    } else if (flag === '--timezone') {
      const val = readValue('--timezone', inlineValue, indexRef).trim();
      if (!isValidTimeZone(val)) {
        throw new Error(`--timezone không hợp lệ: "${val}" (ví dụ: Asia/Ho_Chi_Minh).`);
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

function resolveEffectiveTimeZone(requestedTz) {
  if (requestedTz && isValidTimeZone(requestedTz)) return requestedTz;
  try {
    const sysTz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (isValidTimeZone(sysTz)) return sysTz;
  } catch {
    // Fallback below
  }
  return DEFAULT_TIMEZONE;
}

export function getHelpText() {
  return [
    'KidsGuard Windows Bridge — Thu thập & đồng bộ thời lượng ứng dụng thực trên Windows 10/11',
    '',
    'Cách dùng:',
    '  npm run windows:sync -- [tùy chọn]',
    '  node src/scripts/windows-bridge.js [tùy chọn]',
    '',
    'Tùy chọn:',
    '  --pair-code <XXXX-XXXX>  Ghép nối máy tính Windows mới với mã từ Cài đặt và đồng bộ ngay',
    `  --api <url>              Địa chỉ máy chủ KidsGuard (mặc định: ${DEFAULT_API_URL})`,
    `  --token-file <path>      Đường dẫn tệp lưu token (mặc định: ${DEFAULT_TOKEN_FILE})`,
    `  --state-file <path>      Tệp tích lũy thời lượng hằng ngày (mặc định: ${DEFAULT_STATE_FILE})`,
    '  --import <file.json>     Nhập & đồng bộ dữ liệu sử dụng từ tệp JSON',
    '  --device-name <name>     Đặt tên hiển thị tùy chỉnh cho máy Windows (mặc định: hostname)',
    '  --timezone <iana>        Múi giờ IANA (mặc định: múi giờ hệ thống hoặc Asia/Ho_Chi_Minh)',
    `  --days <1..14>           Số ngày gần nhất gửi lên máy chủ (mặc định: ${DEFAULT_DAYS})`,
    `  --watch <giây>           Theo dõi liên tục & gửi dữ liệu mỗi N giây (>= ${MIN_WATCH_SECONDS})`,
    `  --sample <giây>          Chu kỳ lấy mẫu cửa sổ đang mở (${MIN_SAMPLE_SECONDS}..${MAX_SAMPLE_SECONDS}, mặc định: ${DEFAULT_SAMPLE_SECONDS})`,
    '  --dry-run                Chỉ đọc hệ thống & in bản xem trước, không ghi tệp hay gọi API',
    '  --diagnose               Kiểm tra PowerShell, OS, pin, cửa sổ đang mở, máy chủ và token',
    '  --include-system         Bao gồm cả tiến trình hệ thống Windows',
    '  --help, -h               Hiển thị hướng dẫn này',
    '',
    'Ví dụ (PowerShell):',
    '  npm run windows:sync -- --diagnose',
    '  npm run windows:sync -- --dry-run',
    '  npm run windows:sync -- --pair-code ABCD-EFGH --watch 60 --sample 5',
    '  npm run windows:sync -- --import .\\windows-usage.json',
  ].join('\n');
}

export async function runDiagnose(
  args,
  {
    hasExplicitApi = false,
    execFileImpl = execFile,
    fetchImpl = fetch,
    platform = process.platform,
    log = console.log,
  } = {}
) {
  log('=== KidsGuard Windows Bridge — Chẩn đoán hệ thống ===');

  const isWindows = platform === 'win32';
  if (!isWindows) {
    log(
      `[CẢNH BÁO] Hệ điều hành hiện tại là "${platform}" (không phải Windows). Chỉ chế độ --import hoạt động ngoài Windows.`
    );
  }

  let telemetry = null;
  let telemetryError = null;
  try {
    telemetry = await collectWindowsTelemetry({ execFileImpl });
    log(`[OK] PowerShell & OS: ${telemetry.osVersion} | Máy: ${telemetry.hostname}`);
    if (telemetry.battery.battery_level !== null) {
      log(`[OK] Pin: ${formatBatteryVi(telemetry.battery)}`);
    } else {
      log('[OK] Pin: Không có pin (máy tính để bàn / desktop)');
    }
    if (telemetry.foreground) {
      const sysNote = telemetry.foreground.is_system ? ' [tiến trình hệ thống]' : '';
      log(
        `[OK] Cửa sổ đang hoạt động: ${telemetry.foreground.app_name} (${telemetry.foreground.package_name}, PID ${telemetry.foreground.pid ?? '?'})${sysNote}`
      );
    } else {
      log('[CẢNH BÁO] Cửa sổ đang hoạt động: Không phát hiện cửa sổ foreground (có thể màn hình đang khóa).');
    }
    const visibleUserApps = telemetry.runningApps.filter((a) => !a.is_system);
    log(
      `[OK] Ứng dụng người dùng đang mở: ${visibleUserApps.length} ứng dụng (tổng ${telemetry.runningApps.length} cửa sổ)`
    );
  } catch (err) {
    telemetryError = err.message;
    log(`[LỖI] Thu thập dữ liệu Windows: ${err.message}`);
  }

  // Local accumulator state check
  const stateCheck = { path: args.stateFile, exists: fs.existsSync(args.stateFile), daysCount: 0, error: null };
  if (stateCheck.exists) {
    try {
      const st = loadUsageState(args.stateFile);
      stateCheck.daysCount = Object.keys(st.days).length;
      log(`[OK] Tệp tích lũy (${args.stateFile}): ${stateCheck.daysCount} ngày dữ liệu.`);
    } catch (err) {
      stateCheck.error = err.message;
      log(`[LỖI] Tệp tích lũy (${args.stateFile}): ${err.message}`);
    }
  } else {
    log(`[OK] Tệp tích lũy (${args.stateFile}): Chưa tạo (sẽ tự tạo khi đồng bộ).`);
  }

  // Token file & server check
  const tokenFileState = readTokenFileOptional(args.tokenFile);
  const effectiveApiUrl = hasExplicitApi
    ? args.apiUrl
    : tokenFileState.data?.apiUrl || args.apiUrl;

  const server = await checkServerHealth({ apiBase: effectiveApiUrl, fetchImpl });
  if (server.ok) {
    log(
      `[OK] Máy chủ KidsGuard (${effectiveApiUrl}/api/health): HTTP ${server.status}, db=${server.db || 'ok'} (${server.latencyMs}ms)`
    );
  } else {
    log(`[LỖI] Máy chủ KidsGuard (${effectiveApiUrl}/api/health): ${server.error}`);
  }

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
    token.message = 'Đã đọc tệp token cục bộ nhưng máy chủ chưa phản hồi để xác minh.';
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
      `[${tag}] Token (${token.deviceName || 'Windows PC'} #${token.deviceId || '?'}): ${verify.message}`
    );
  }

  return {
    ready: Boolean(telemetry && server.ok && token.exists && token.valid === true),
    telemetry,
    telemetryError,
    state: stateCheck,
    apiUrl: effectiveApiUrl,
    server,
    token,
  };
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
  const effectiveTz = resolveEffectiveTimeZone(args.timeZone);
  let telemetry = null;

  if (args.importFile) {
    if (!fs.existsSync(args.importFile)) {
      throw new Error(`Không tìm thấy tệp JSON nhập: "${args.importFile}".`);
    }
    try {
      telemetry = await collectWindowsTelemetry({ execFileImpl });
    } catch {
      telemetry = {
        hostname: sanitizeText(os.hostname(), MAX_DEVICE_NAME_LEN) || 'Windows PC',
        osVersion: sanitizeText(`Windows ${os.release()}`, MAX_OS_VERSION_LEN),
        battery: { battery_level: null, is_charging: null },
        foreground: null,
        runningApps: [],
      };
    }
  } else {
    telemetry = await collectWindowsTelemetry({ execFileImpl });
  }

  const deviceName = args.deviceName || telemetry.hostname || 'Windows PC';
  const state = loadUsageState(args.stateFile);

  let snapshots;
  if (args.importFile) {
    const rawJson = fs.readFileSync(args.importFile, 'utf8');
    const imported = parseWindowsImportJson(rawJson, {
      timeZone: effectiveTz,
      now,
      includeSystem: args.includeSystem,
    });
    mergeSnapshotsIntoState(state, imported, { now });
    snapshots = imported;
  } else {
    recordForegroundSample(state, {
      foreground: telemetry.foreground,
      deltaSeconds: args.sampleSeconds,
      timeZone: effectiveTz,
      now,
      includeSystem: args.includeSystem,
    });
    snapshots = extractSnapshotsFromState(state, {
      days: args.days,
      timeZone: effectiveTz,
      now,
      includeSystem: args.includeSystem,
    });
  }

  const distinctDays = new Set(snapshots.map((s) => s.date)).size;

  if (args.dryRun) {
    const previewPayload = buildUsagePayload({
      snapshots,
      battery: telemetry.battery,
      osVersion: telemetry.osVersion,
      agentVersion: AGENT_VERSION,
      now,
    });

    log(`[Dry-Run] Thiết bị Windows: ${deviceName}`);
    log(
      `[Dry-Run] Hệ điều hành: ${telemetry.osVersion || 'Windows'} | Múi giờ: ${effectiveTz} | Pin: ${formatBatteryVi(telemetry.battery)}`
    );
    if (telemetry.foreground) {
      log(
        `[Dry-Run] Cửa sổ đang mở: ${telemetry.foreground.app_name} (${telemetry.foreground.package_name})`
      );
    } else {
      log('[Dry-Run] Cửa sổ đang mở: Không phát hiện (màn hình khóa hoặc không có cửa sổ nền trước)');
    }
    const visibleApps = telemetry.runningApps.filter((a) => args.includeSystem || !a.is_system);
    if (visibleApps.length > 0) {
      log(
        `[Dry-Run] Ứng dụng đang chạy (${visibleApps.length}): ${visibleApps
          .slice(0, 8)
          .map((a) => a.app_name)
          .join(', ')}${visibleApps.length > 8 ? ', ...' : ''}`
      );
    }
    log(
      `[Dry-Run] Bản ghi sử dụng sẵn sàng gửi: ${previewPayload.snapshots.length} bản ghi trong ${distinctDays} ngày (không ghi tệp hay gọi API).`
    );
    for (const s of previewPayload.snapshots.slice(0, 10)) {
      log(
        `  - ${s.date} | ${s.app_name} (${s.package_name}): ${formatMinutesVi(s.foreground_seconds)}, ${s.launch_count} lần chuyển`
      );
    }
    if (previewPayload.snapshots.length > 10) {
      log(`  ... và ${previewPayload.snapshots.length - 10} bản ghi khác.`);
    }

    return { dryRun: true, telemetry, payload: previewPayload };
  }

  let tokenState;
  if (args.pairCode) {
    const pairRes = await pairWithServer({
      apiBase: args.apiUrl,
      pairCode: args.pairCode,
      deviceName,
      platform: 'windows',
      osVersion: telemetry.osVersion ?? null,
      agentVersion: AGENT_VERSION,
      fetchImpl,
      signal,
    });
    tokenState = {
      apiUrl: args.apiUrl,
      deviceId: String(pairRes.device.id),
      childId: String(pairRes.device.child_id),
      deviceName: pairRes.device.name || deviceName,
      platform: 'windows',
      agentToken: pairRes.agent_token,
    };
    saveTokenFile(args.tokenFile, tokenState);
    log(
      `Đã ghép nối thành công "${tokenState.deviceName}" (Thiết bị #${tokenState.deviceId}, Hồ sơ trẻ #${tokenState.childId}). Đã lưu token tại ${args.tokenFile}.`
    );
  } else {
    tokenState = loadTokenFile(args.tokenFile);
  }

  // Persist local accumulator monotonically only after auth/pairing state is confirmed
  saveUsageState(args.stateFile, state, { timeZone: effectiveTz, now });

  const effectiveApiUrl = hasExplicitApi ? args.apiUrl : tokenState.apiUrl || args.apiUrl;

  const totals = await pushUsageBatches({
    apiBase: effectiveApiUrl,
    agentToken: tokenState.agentToken,
    snapshots,
    battery: telemetry.battery,
    osVersion: telemetry.osVersion,
    agentVersion: AGENT_VERSION,
    now,
    batchSize: MAX_SNAPSHOTS_PER_BATCH,
    maxAttempts,
    baseDelayMs,
    fetchImpl,
    sleepImpl,
    signal,
    fallbackAppName: resolveWindowsAppName,
  });

  if (!totals.device_id) totals.device_id = tokenState.deviceId;
  if (!totals.child_id) totals.child_id = tokenState.childId;

  const displayName = tokenState.deviceName || deviceName;
  log(
    `Đồng bộ Windows hoàn tất — Thiết bị: ${displayName} (${telemetry.osVersion || 'Windows'}) | Pin: ${formatBatteryVi(telemetry.battery)}`
  );
  log(
    `Dữ liệu gửi: ${distinctDays} ngày, ${snapshots.length} bản ghi (${totals.batches_sent} gói) | Kết quả: accepted=${totals.accepted}, ignored_stale=${totals.ignored_stale}, alerts_created=${totals.alerts_created}`
  );
  if (totals.source_switched) {
    log('Đã tự động chuyển nguồn dữ liệu chính của trẻ sang "Thiết bị trẻ".');
  }

  return { dryRun: false, telemetry, result: totals };
}

export async function runWatchLoop(
  args,
  {
    hasExplicitApi = false,
    execFileImpl = execFile,
    fetchImpl = fetch,
    sleepImpl = sleepAbortable,
    log = console.log,
    errorLog = console.error,
    signal,
    maxTicks = Infinity,
  } = {}
) {
  const effectiveTz = resolveEffectiveTimeZone(args.timeZone);
  const initialTelemetry = await collectWindowsTelemetry({ execFileImpl });
  const deviceName = args.deviceName || initialTelemetry.hostname || 'Windows PC';

  let tokenState = null;
  if (!args.dryRun) {
    if (args.pairCode) {
      const pairRes = await pairWithServer({
        apiBase: args.apiUrl,
        pairCode: args.pairCode,
        deviceName,
        platform: 'windows',
        osVersion: initialTelemetry.osVersion ?? null,
        agentVersion: AGENT_VERSION,
        fetchImpl,
        signal,
      });
      tokenState = {
        apiUrl: args.apiUrl,
        deviceId: String(pairRes.device.id),
        childId: String(pairRes.device.child_id),
        deviceName: pairRes.device.name || deviceName,
        platform: 'windows',
        agentToken: pairRes.agent_token,
      };
      saveTokenFile(args.tokenFile, tokenState);
      log(
        `Đã ghép nối thành công "${tokenState.deviceName}" (Thiết bị #${tokenState.deviceId}, Hồ sơ trẻ #${tokenState.childId}).`
      );
    } else {
      tokenState = loadTokenFile(args.tokenFile);
    }
  }

  const effectiveApiUrl = hasExplicitApi
    ? args.apiUrl
    : tokenState?.apiUrl || args.apiUrl;

  const state = loadUsageState(args.stateFile);
  let lastSampleMs = Date.now();
  let lastPushMs = 0;
  let ticks = 0;

  log(
    `Bắt đầu theo dõi Windows Bridge (lấy mẫu mỗi ${args.sampleSeconds}s, đồng bộ mỗi ${args.watchSeconds}s, Ctrl+C để dừng)...`
  );

  while (!signal?.aborted && ticks < maxTicks) {
    const now = new Date();
    const nowMs = now.getTime();
    const rawElapsedSec = ticks === 0 ? args.sampleSeconds : (nowMs - lastSampleMs) / 1000;
    // Cap elapsed delta so system sleep/hibernate never inflates usage falsely
    const deltaSeconds = Math.max(
      1,
      Math.min(args.sampleSeconds * 2, Math.round(rawElapsedSec))
    );
    lastSampleMs = nowMs;

    try {
      const fg =
        ticks === 0
          ? initialTelemetry.foreground
          : await collectForegroundSampleOnly({ execFileImpl });

      recordForegroundSample(state, {
        foreground: fg,
        deltaSeconds,
        timeZone: effectiveTz,
        now,
        includeSystem: args.includeSystem,
      });

      if (!args.dryRun) {
        saveUsageState(args.stateFile, state, { timeZone: effectiveTz, now });
      }
    } catch (err) {
      errorLog(`Lỗi lấy mẫu Windows: ${err.message}`);
    }

    const shouldPush =
      ticks === 0 || nowMs - lastPushMs >= args.watchSeconds * 1000;

    if (shouldPush) {
      lastPushMs = nowMs;
      const snapshots = extractSnapshotsFromState(state, {
        days: args.days,
        timeZone: effectiveTz,
        now,
        includeSystem: args.includeSystem,
      });

      if (args.dryRun) {
        log(
          `[Dry-Run Watch] ${now.toISOString()} — ${snapshots.length} bản ghi tích lũy (không gửi API).`
        );
      } else {
        try {
          let freshTelemetry = initialTelemetry;
          if (ticks > 0) {
            try {
              freshTelemetry = await collectWindowsTelemetry({ execFileImpl });
            } catch {
              freshTelemetry = initialTelemetry;
            }
          }

          const totals = await pushUsageBatches({
            apiBase: effectiveApiUrl,
            agentToken: tokenState.agentToken,
            snapshots,
            battery: freshTelemetry.battery,
            osVersion: freshTelemetry.osVersion,
            agentVersion: AGENT_VERSION,
            now,
            batchSize: MAX_SNAPSHOTS_PER_BATCH,
            fetchImpl,
            sleepImpl,
            signal,
            fallbackAppName: resolveWindowsAppName,
          });
          log(
            `Đồng bộ thành công (${snapshots.length} bản ghi, ${totals.batches_sent} gói): accepted=${totals.accepted}, alerts_created=${totals.alerts_created}`
          );
        } catch (err) {
          errorLog(`Lỗi đồng bộ Windows: ${err.message}`);
          if (err?.statusCode === 401 && err?.apiCode === 'INVALID_AGENT_TOKEN') {
            throw err;
          }
        }
      }
    }

    ticks += 1;
    if (signal?.aborted || ticks >= maxTicks) break;
    await sleepImpl(args.sampleSeconds * 1000, signal);
  }
}

async function runCli(argv) {
  const effectiveArgv = resolveCliArgv(argv, {
    booleanFlags: ['dry-run', 'diagnose', 'include-system'],
    valueFlags: [
      'pair-code',
      'api',
      'token-file',
      'state-file',
      'import',
      'device-name',
      'timezone',
      'days',
      'watch',
      'sample',
    ],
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
      console.log('\nĐang dừng chế độ theo dõi Windows Bridge...');
      controller.abort();
    }
  };
  process.on('SIGINT', handleSignal);
  process.on('SIGTERM', handleSignal);

  try {
    await runWatchLoop(args, {
      hasExplicitApi,
      signal: controller.signal,
    });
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
