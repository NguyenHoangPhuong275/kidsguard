import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { isValidDateString } from '../../lib/timezone.js';
import { hasNullByte, isValidHttpUrl } from '../../lib/validation.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export const REPO_ROOT = path.resolve(__dirname, '../../../..');
export const DEFAULT_API_URL = 'http://127.0.0.1:3000';
export const DEFAULT_TOKEN_FILE = path.join(REPO_ROOT, '.local-agent-token.json');
export const DEFAULT_TIMEZONE = 'Asia/Ho_Chi_Minh';

export const MAX_SNAPSHOTS_PER_BATCH = 500;
export const MAX_PAYLOAD_BYTES = 48 * 1024;
export const MAX_FOREGROUND_SECONDS = 86_400;
export const MAX_LAUNCH_COUNT = 100_000;
export const MAX_PACKAGE_NAME_LEN = 200;
export const MAX_APP_NAME_LEN = 200;
export const MAX_OS_VERSION_LEN = 60;
export const MAX_AGENT_VERSION_LEN = 40;
export const MAX_DEVICE_NAME_LEN = 100;

export const HTTP_TIMEOUT_MS = 15_000;
export const DEFAULT_MAX_ATTEMPTS = 3;
export const DEFAULT_RETRY_BASE_MS = 400;

export const ALLOWED_PLATFORMS = Object.freeze([
  'android',
  'ios',
  'windows',
  'macos',
  'linux',
  'web',
  'router',
]);

const ALLOWED_PLATFORMS_SET = new Set(ALLOWED_PLATFORMS);
const PAIR_CODE_CLEAN_RE = /^[A-Z0-9]{8}$/;

export function sanitizeText(raw, maxLen) {
  if (typeof raw !== 'string') return '';
  const cleaned = raw.replace(/\0/g, '').trim();
  if (!cleaned) return '';
  return typeof maxLen === 'number' ? cleaned.slice(0, maxLen) : cleaned;
}

export function normalizePairCode(raw) {
  if (typeof raw !== 'string' || hasNullByte(raw)) {
    throw new Error('--pair-code phải gồm 8 ký tự chữ và số (ví dụ: ABCD-EFGH).');
  }
  const cleaned = raw.trim().toUpperCase().replace(/[-\s]/g, '');
  if (!PAIR_CODE_CLEAN_RE.test(cleaned)) {
    throw new Error('--pair-code phải gồm 8 ký tự chữ và số (ví dụ: ABCD-EFGH).');
  }
  return `${cleaned.slice(0, 4)}-${cleaned.slice(4)}`;
}

export function normalizeApiBase(raw) {
  if (typeof raw !== 'string' || hasNullByte(raw)) {
    throw new Error('--api phải là URL http:// hoặc https:// hợp lệ.');
  }
  const trimmed = raw.trim();
  if (!isValidHttpUrl(trimmed)) {
    throw new Error('--api phải là URL http:// hoặc https:// hợp lệ.');
  }
  return trimmed.replace(/\/+$/, '');
}

export function compareSnapshots(a, b) {
  if (a.date !== b.date) return a.date < b.date ? -1 : 1;
  if (a.foreground_seconds !== b.foreground_seconds) {
    return b.foreground_seconds - a.foreground_seconds;
  }
  return a.package_name < b.package_name ? -1 : a.package_name > b.package_name ? 1 : 0;
}

export function normalizeSnapshots(
  snapshots,
  { fallbackAppName = (pkg) => pkg, dropZero = false } = {}
) {
  const deduped = new Map();
  if (!Array.isArray(snapshots)) return [];

  for (const item of snapshots) {
    if (!item || typeof item !== 'object') continue;
    if (!isValidDateString(item.date)) continue;

    const pkg = sanitizeText(item.package_name, MAX_PACKAGE_NAME_LEN);
    if (!pkg) continue;

    const fgRaw = Number(item.foreground_seconds);
    if (!Number.isFinite(fgRaw) || fgRaw < 0) continue;
    const fg = Math.max(0, Math.min(MAX_FOREGROUND_SECONDS, Math.round(fgRaw)));
    if (dropZero && fg <= 0) continue;

    const lcRaw = Number(item.launch_count ?? 0);
    const lc = Number.isFinite(lcRaw)
      ? Math.max(0, Math.min(MAX_LAUNCH_COUNT, Math.round(lcRaw)))
      : 0;

    const appName =
      sanitizeText(item.app_name, MAX_APP_NAME_LEN) ||
      sanitizeText(typeof fallbackAppName === 'function' ? fallbackAppName(pkg) : pkg, MAX_APP_NAME_LEN) ||
      pkg;

    const key = `${item.date}\u0001${pkg}`;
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
        date: item.date,
        package_name: pkg,
        app_name: appName,
        foreground_seconds: fg,
        launch_count: lc,
      });
    }
  }

  return Array.from(deduped.values()).sort(compareSnapshots);
}

export function chunkSnapshots(snapshots, batchSizeOrOptions = MAX_SNAPSHOTS_PER_BATCH) {
  let maxItems = MAX_SNAPSHOTS_PER_BATCH;
  let maxBytes = MAX_PAYLOAD_BYTES;
  let envelopeBytes = 512;

  if (typeof batchSizeOrOptions === 'number') {
    if (
      Number.isInteger(batchSizeOrOptions) &&
      batchSizeOrOptions >= 1 &&
      batchSizeOrOptions <= MAX_SNAPSHOTS_PER_BATCH
    ) {
      maxItems = batchSizeOrOptions;
    }
  } else if (batchSizeOrOptions && typeof batchSizeOrOptions === 'object') {
    if (
      Number.isInteger(batchSizeOrOptions.maxItems) &&
      batchSizeOrOptions.maxItems >= 1 &&
      batchSizeOrOptions.maxItems <= MAX_SNAPSHOTS_PER_BATCH
    ) {
      maxItems = batchSizeOrOptions.maxItems;
    }
    if (
      Number.isInteger(batchSizeOrOptions.maxBytes) &&
      batchSizeOrOptions.maxBytes >= 1024
    ) {
      maxBytes = batchSizeOrOptions.maxBytes;
    }
    if (
      Number.isInteger(batchSizeOrOptions.envelopeBytes) &&
      batchSizeOrOptions.envelopeBytes >= 0
    ) {
      envelopeBytes = batchSizeOrOptions.envelopeBytes;
    }
  }

  if (!Array.isArray(snapshots) || snapshots.length === 0) {
    return [[]];
  }

  const budget = Math.max(1024, maxBytes - envelopeBytes);
  const chunks = [];
  let current = [];
  let currentBytes = 2; // []

  for (const snap of snapshots) {
    const itemBytes = Buffer.byteLength(JSON.stringify(snap), 'utf8') + (current.length > 0 ? 1 : 0);
    if (
      current.length > 0 &&
      (current.length >= maxItems || currentBytes + itemBytes > budget)
    ) {
      chunks.push(current);
      current = [snap];
      currentBytes = 2 + Buffer.byteLength(JSON.stringify(snap), 'utf8');
    } else {
      current.push(snap);
      currentBytes += itemBytes;
    }
  }

  if (current.length > 0) {
    chunks.push(current);
  }
  return chunks;
}

export function buildUsagePayload({
  snapshots = [],
  battery = null,
  batteryLevel,
  isCharging,
  osVersion = null,
  agentVersion = null,
  now = new Date(),
  capToBatchLimit = false,
  fallbackAppName,
} = {}) {
  const nowDate = now instanceof Date ? now : new Date(now);
  if (Number.isNaN(nowDate.getTime())) {
    throw new Error('Giá trị thời gian now không hợp lệ.');
  }

  const rawBatteryLevel = batteryLevel !== undefined ? batteryLevel : battery?.battery_level;
  const normalizedBatteryLevel =
    typeof rawBatteryLevel === 'number' && Number.isFinite(rawBatteryLevel)
      ? Math.max(0, Math.min(100, Math.round(rawBatteryLevel)))
      : null;

  const rawIsCharging = isCharging !== undefined ? isCharging : battery?.is_charging;
  const normalizedIsCharging = typeof rawIsCharging === 'boolean' ? rawIsCharging : null;

  const cleanOsVersion = sanitizeText(osVersion, MAX_OS_VERSION_LEN) || null;
  const cleanAgentVersion = sanitizeText(agentVersion, MAX_AGENT_VERSION_LEN) || null;

  let normalizedSnapshots = normalizeSnapshots(snapshots, { fallbackAppName });
  if (capToBatchLimit && normalizedSnapshots.length > MAX_SNAPSHOTS_PER_BATCH) {
    normalizedSnapshots.sort((a, b) => {
      if (a.date !== b.date) return a.date > b.date ? -1 : 1;
      if (a.foreground_seconds !== b.foreground_seconds) {
        return b.foreground_seconds - a.foreground_seconds;
      }
      return a.package_name < b.package_name ? -1 : a.package_name > b.package_name ? 1 : 0;
    });
    normalizedSnapshots = normalizedSnapshots.slice(0, MAX_SNAPSHOTS_PER_BATCH);
    normalizedSnapshots.sort(compareSnapshots);
  }

  return {
    reported_at: nowDate.toISOString(),
    battery_level: normalizedBatteryLevel,
    is_charging: normalizedIsCharging,
    os_version: cleanOsVersion,
    agent_version: cleanAgentVersion,
    snapshots: normalizedSnapshots,
  };
}

export function sleepAbortable(ms, signal) {
  const waitMs = Number.isFinite(ms) && ms > 0 ? Math.round(ms) : 0;
  return new Promise((resolve) => {
    if (signal?.aborted || waitMs === 0) {
      resolve();
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, waitMs);
    const onAbort = () => {
      clearTimeout(timer);
      resolve();
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

export function formatBatteryVi(battery) {
  if (!battery || battery.battery_level === null || battery.battery_level === undefined) {
    return 'Không rõ';
  }
  const chargeLabel =
    battery.is_charging === true
      ? 'Đang sạc'
      : battery.is_charging === false
        ? 'Không sạc'
        : 'Pin';
  return `${chargeLabel} · ${battery.battery_level}%`;
}

export function formatMinutesVi(seconds) {
  const secs = Math.round(Math.max(0, Number(seconds) || 0));
  if (secs > 0 && secs < 60) return `${secs} giây`;
  const mins = Math.round(secs / 60);
  if (mins < 60) return `${mins} phút`;
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return m > 0 ? `${h}g ${m}p` : `${h} giờ`;
}

// Recover flags swallowed by Windows PowerShell 5.1 `npm run <script> -- --flag`
// (PowerShell 5.1 consumes `--` before npm.ps1, turning `--flag` into `npm_config_<flag>`).
export function resolveCliArgv(
  rawArgv = [],
  { booleanFlags = [], valueFlags = [], env = process.env } = {}
) {
  const argv = Array.isArray(rawArgv) ? [...rawArgv] : [];
  if (!env || !env.npm_lifecycle_event) {
    return argv;
  }

  const presentFlags = new Set();
  const positionalIndices = [];
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (typeof token !== 'string') continue;
    if (token.startsWith('--')) {
      const eq = token.indexOf('=');
      presentFlags.add(eq >= 0 ? token.slice(0, eq) : token);
    } else if (!token.startsWith('-')) {
      positionalIndices.push(i);
    }
  }

  const recovered = [...argv];
  for (const name of booleanFlags) {
    const flag = `--${name}`;
    if (presentFlags.has(flag)) continue;
    const envKey = `npm_config_${name.replace(/-/g, '_')}`;
    if (env[envKey] === 'true') {
      recovered.push(flag);
      presentFlags.add(flag);
    }
  }

  const booleanTrueValueFlags = [];
  for (const name of valueFlags) {
    const flag = `--${name}`;
    if (presentFlags.has(flag)) continue;
    const envKey = `npm_config_${name.replace(/-/g, '_')}`;
    const rawVal = env[envKey];
    if (typeof rawVal !== 'string' || rawVal === '' || rawVal === 'false') continue;
    if (rawVal === 'true') {
      booleanTrueValueFlags.push(flag);
    } else {
      recovered.push(flag, rawVal);
      presentFlags.add(flag);
    }
  }

  // If PowerShell+npm turned `--pair-code ABCD-EFGH` into npm_config_pair_code=true + 1 positional arg
  if (
    booleanTrueValueFlags.length === 1 &&
    positionalIndices.length === 1 &&
    argv.every((t) => !t.startsWith('--'))
  ) {
    const posVal = recovered.splice(positionalIndices[0], 1)[0];
    recovered.push(booleanTrueValueFlags[0], posVal);
  }

  return recovered;
}

function writeFileAtomic(filePath, content, { mode = 0o600 } = {}) {
  const resolved = path.resolve(filePath);
  const dir = path.dirname(resolved);
  fs.mkdirSync(dir, { recursive: true });

  const suffix = `${process.pid}.${crypto.randomBytes(6).toString('hex')}.tmp`;
  const tmpPath = `${resolved}.${suffix}`;

  try {
    fs.writeFileSync(tmpPath, content, {
      encoding: 'utf8',
      mode,
      flag: 'wx',
    });
    try {
      fs.chmodSync(tmpPath, mode);
    } catch {
      // Windows ACLs do not support POSIX chmod bits cleanly; ignore safely
    }

    try {
      fs.renameSync(tmpPath, resolved);
    } catch (renameErr) {
      if (
        renameErr &&
        (renameErr.code === 'EPERM' ||
          renameErr.code === 'EACCES' ||
          renameErr.code === 'EBUSY' ||
          renameErr.code === 'EEXIST')
      ) {
        fs.copyFileSync(tmpPath, resolved);
        try {
          fs.unlinkSync(tmpPath);
        } catch {
          // Best-effort cleanup
        }
      } else {
        throw renameErr;
      }
    }

    try {
      fs.chmodSync(resolved, mode);
    } catch {
      // Graceful fallback on Windows
    }
  } catch (err) {
    try {
      if (fs.existsSync(tmpPath)) {
        fs.unlinkSync(tmpPath);
      }
    } catch {
      // Never leave temp token file behind
    }
    throw err;
  }
}

export function saveTokenFile(filePath, data) {
  if (!filePath || typeof filePath !== 'string' || hasNullByte(filePath)) {
    throw new Error('Đường dẫn tệp token không hợp lệ.');
  }
  const token =
    typeof data?.agentToken === 'string' && !hasNullByte(data.agentToken)
      ? data.agentToken.trim()
      : '';
  if (!token) {
    throw new Error('Không thể lưu tệp token vì thiếu agentToken hợp lệ.');
  }

  const payload = {
    apiUrl: isValidHttpUrl(data.apiUrl) ? data.apiUrl.replace(/\/+$/, '') : DEFAULT_API_URL,
    deviceId: data.deviceId !== undefined && data.deviceId !== null ? String(data.deviceId) : null,
    childId: data.childId !== undefined && data.childId !== null ? String(data.childId) : null,
    deviceName: typeof data.deviceName === 'string' ? sanitizeText(data.deviceName, MAX_DEVICE_NAME_LEN) : null,
    agentToken: token,
  };
  if (typeof data.platform === 'string' && ALLOWED_PLATFORMS_SET.has(data.platform.trim())) {
    payload.platform = data.platform.trim();
  }

  writeFileAtomic(filePath, `${JSON.stringify(payload, null, 2)}\n`, { mode: 0o600 });
}

export function loadTokenFile(filePath) {
  if (!filePath || typeof filePath !== 'string' || hasNullByte(filePath)) {
    throw new Error('Đường dẫn tệp token không hợp lệ.');
  }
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
  if (
    !parsed ||
    typeof parsed.agentToken !== 'string' ||
    hasNullByte(parsed.agentToken) ||
    !parsed.agentToken.trim()
  ) {
    throw new Error(
      `Tệp token "${filePath}" thiếu agentToken hợp lệ. Hãy ghép nối lại bằng --pair-code.`
    );
  }

  const result = {
    apiUrl: isValidHttpUrl(parsed.apiUrl) ? parsed.apiUrl.replace(/\/+$/, '') : DEFAULT_API_URL,
    deviceId: parsed.deviceId ? String(parsed.deviceId) : null,
    childId: parsed.childId ? String(parsed.childId) : null,
    deviceName: typeof parsed.deviceName === 'string' ? parsed.deviceName : null,
    agentToken: parsed.agentToken.trim(),
  };
  if (typeof parsed.platform === 'string' && ALLOWED_PLATFORMS_SET.has(parsed.platform.trim())) {
    result.platform = parsed.platform.trim();
  }
  return result;
}

export function readTokenFileOptional(filePath) {
  if (!filePath || typeof filePath !== 'string' || hasNullByte(filePath)) {
    return { exists: false, data: null, error: 'Đường dẫn tệp token không hợp lệ.' };
  }
  if (!fs.existsSync(filePath)) {
    return { exists: false, data: null, error: null };
  }
  try {
    return { exists: true, data: loadTokenFile(filePath), error: null };
  } catch (err) {
    return { exists: true, data: null, error: err?.message || 'Tệp token không hợp lệ.' };
  }
}

export function isTransientStatus(status) {
  return status === 429 || (status >= 500 && status <= 599);
}

function buildRequestSignal(timeoutMs, externalSignal) {
  const timeoutSignal = AbortSignal.timeout(timeoutMs);
  if (!externalSignal) return timeoutSignal;
  if (typeof AbortSignal.any === 'function') {
    return AbortSignal.any([timeoutSignal, externalSignal]);
  }
  return timeoutSignal;
}

function buildApiError(status, statusText, json) {
  const code = json?.error?.code || `HTTP_${status}`;
  const msg = json?.error?.message || statusText || 'Yêu cầu thất bại';
  const isRevokedToken = status === 401 && code === 'INVALID_AGENT_TOKEN';
  const isChildPaused = status === 403 && code === 'CHILD_PAUSED';
  let formattedMsg;
  if (isRevokedToken) {
    formattedMsg =
      'Token thiết bị không hợp lệ hoặc đã bị thu hồi (401 INVALID_AGENT_TOKEN). Hãy tạo mã ghép nối mới trong Cài đặt và chạy lại với --pair-code XXXX-XXXX.';
  } else if (isChildPaused) {
    formattedMsg =
      'Hồ sơ trẻ đang tạm dừng theo dõi (403 CHILD_PAUSED). Token thiết bị vẫn được giữ nguyên và sẽ tiếp tục đồng bộ khi phụ huynh bật lại theo dõi.';
  } else {
    formattedMsg = `Máy chủ trả về lỗi ${status} (${code}): ${msg}`;
  }
  const error = new Error(formattedMsg);
  error.statusCode = status;
  error.apiCode = code;
  return error;
}

async function fetchJsonWithRetry(
  url,
  {
    method = 'POST',
    body,
    bearerToken = null,
    fetchImpl = fetch,
    timeoutMs = HTTP_TIMEOUT_MS,
    maxAttempts = 1,
    baseDelayMs = DEFAULT_RETRY_BASE_MS,
    sleepImpl = sleepAbortable,
    signal,
  } = {}
) {
  const attempts = Number.isInteger(maxAttempts) && maxAttempts >= 1 ? maxAttempts : 1;
  const headers = {
    Accept: 'application/json',
  };
  if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }
  if (bearerToken) {
    if (typeof bearerToken !== 'string' || hasNullByte(bearerToken) || !bearerToken.trim()) {
      const err = new Error(
        'Token thiết bị không hợp lệ. Hãy tạo mã ghép nối mới trong Cài đặt và chạy lại với --pair-code XXXX-XXXX.'
      );
      err.statusCode = 401;
      err.apiCode = 'INVALID_AGENT_TOKEN';
      throw err;
    }
    headers.Authorization = `Bearer ${bearerToken.trim()}`;
  }

  let lastError = null;

  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    if (signal?.aborted) {
      throw new Error('Yêu cầu đã bị hủy.');
    }

    let res;
    try {
      res = await fetchImpl(url, {
        method,
        headers,
        body: body !== undefined ? JSON.stringify(body) : undefined,
        signal: buildRequestSignal(timeoutMs, signal),
      });
    } catch (err) {
      const netErr = new Error(
        `Không thể kết nối tới máy chủ ${url}: ${sanitizeText(err?.message || 'Lỗi mạng', 240)}`
      );
      netErr.isNetworkError = true;
      lastError = netErr;
      if (attempt < attempts && !signal?.aborted) {
        const delayMs = baseDelayMs * 2 ** (attempt - 1);
        await sleepImpl(delayMs, signal);
        continue;
      }
      throw netErr;
    }

    let json = null;
    try {
      json = await res.json();
    } catch {
      json = null;
    }

    if (res.ok) {
      return json;
    }

    const apiErr = buildApiError(res.status, res.statusText, json);
    lastError = apiErr;

    if (attempt < attempts && isTransientStatus(res.status) && !signal?.aborted) {
      const delayMs = baseDelayMs * 2 ** (attempt - 1);
      await sleepImpl(delayMs, signal);
      continue;
    }

    throw apiErr;
  }

  throw lastError || new Error(`Yêu cầu tới ${url} thất bại.`);
}

export async function pairWithServer({
  apiBase,
  pairCode,
  deviceName,
  platform = 'android',
  osVersion = null,
  agentVersion = null,
  fetchImpl = fetch,
  timeoutMs = HTTP_TIMEOUT_MS,
  signal,
} = {}) {
  const base = normalizeApiBase(apiBase || DEFAULT_API_URL);
  const code = normalizePairCode(pairCode);
  const cleanDeviceName = sanitizeText(deviceName, MAX_DEVICE_NAME_LEN);
  if (!cleanDeviceName) {
    throw new Error('Tên thiết bị không được để trống khi ghép nối.');
  }
  const cleanPlatform = sanitizeText(platform, 20).toLowerCase();
  if (!ALLOWED_PLATFORMS_SET.has(cleanPlatform)) {
    throw new Error(`Nền tảng thiết bị không hợp lệ: "${platform}".`);
  }

  const pairBody = {
    code,
    device_name: cleanDeviceName,
    platform: cleanPlatform,
    os_version: sanitizeText(osVersion, MAX_OS_VERSION_LEN) || null,
    agent_version: sanitizeText(agentVersion, MAX_AGENT_VERSION_LEN) || null,
  };

  const pairRes = await fetchJsonWithRetry(`${base}/api/devices/pair`, {
    method: 'POST',
    body: pairBody,
    fetchImpl,
    timeoutMs,
    maxAttempts: 1,
    signal,
  });

  if (!pairRes?.agent_token || !pairRes?.device?.id) {
    throw new Error('Phản hồi ghép nối từ máy chủ không hợp lệ (thiếu agent_token hoặc device).');
  }

  return {
    device: pairRes.device,
    agent_token: pairRes.agent_token,
  };
}

export async function pushUsageBatches({
  apiBase,
  agentToken,
  snapshots = [],
  battery = null,
  batteryLevel,
  isCharging,
  osVersion = null,
  agentVersion = null,
  now = new Date(),
  batchSize = MAX_SNAPSHOTS_PER_BATCH,
  maxPayloadBytes = MAX_PAYLOAD_BYTES,
  maxAttempts = DEFAULT_MAX_ATTEMPTS,
  baseDelayMs = DEFAULT_RETRY_BASE_MS,
  fetchImpl = fetch,
  sleepImpl = sleepAbortable,
  timeoutMs = HTTP_TIMEOUT_MS,
  signal,
  fallbackAppName,
} = {}) {
  const base = normalizeApiBase(apiBase || DEFAULT_API_URL);
  const normalized = normalizeSnapshots(snapshots, { fallbackAppName });
  const envelopeSample = buildUsagePayload({
    snapshots: [],
    battery,
    batteryLevel,
    isCharging,
    osVersion,
    agentVersion,
    now,
    capToBatchLimit: false,
    fallbackAppName,
  });
  const envelopeBytes = Buffer.byteLength(JSON.stringify(envelopeSample), 'utf8');
  const chunks = chunkSnapshots(normalized, {
    maxItems: batchSize,
    maxBytes: maxPayloadBytes,
    envelopeBytes,
  });

  const totals = {
    batches_sent: 0,
    snapshots_sent: normalized.length,
    accepted: 0,
    ignored_stale: 0,
    alerts_created: 0,
    source_switched: false,
    device_id: null,
    child_id: null,
  };

  for (const chunk of chunks) {
    const payload = buildUsagePayload({
      snapshots: chunk,
      battery,
      batteryLevel,
      isCharging,
      osVersion,
      agentVersion,
      now,
      capToBatchLimit: false,
      fallbackAppName,
    });

    const res = await fetchJsonWithRetry(`${base}/api/usage`, {
      method: 'POST',
      body: payload,
      bearerToken: agentToken,
      fetchImpl,
      timeoutMs,
      maxAttempts,
      baseDelayMs,
      sleepImpl,
      signal,
    });

    totals.batches_sent += 1;
    totals.accepted += Number(res?.accepted || 0);
    totals.ignored_stale += Number(res?.ignored_stale || 0);
    totals.alerts_created += Number(res?.alerts_created || 0);
    if (res?.source_switched) totals.source_switched = true;
    if (res?.device_id) totals.device_id = String(res.device_id);
    if (res?.child_id) totals.child_id = String(res.child_id);
  }

  return totals;
}

export async function checkServerHealth({
  apiBase = DEFAULT_API_URL,
  fetchImpl = fetch,
  timeoutMs = HTTP_TIMEOUT_MS,
  signal,
} = {}) {
  let base;
  try {
    base = normalizeApiBase(apiBase);
  } catch (err) {
    return {
      ok: false,
      status: 0,
      db: null,
      latencyMs: 0,
      error: err.message,
    };
  }

  const startMs = Date.now();
  try {
    const res = await fetchImpl(`${base}/api/health`, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      signal: buildRequestSignal(timeoutMs, signal),
    });
    const latencyMs = Math.max(0, Date.now() - startMs);
    let json = null;
    try {
      json = await res.json();
    } catch {
      json = null;
    }
    const ok = Boolean(res.ok && (json?.status === 'ok' || json === null));
    return {
      ok,
      status: res.status,
      db: typeof json?.db === 'string' ? json.db : null,
      latencyMs,
      error: ok ? null : `HTTP ${res.status}${json?.status ? ` (${json.status})` : ''}`,
    };
  } catch (err) {
    return {
      ok: false,
      status: 0,
      db: null,
      latencyMs: Math.max(0, Date.now() - startMs),
      error: sanitizeText(err?.message || 'Không thể kết nối tới máy chủ.', 240),
    };
  }
}

export async function checkAgentToken({
  apiBase = DEFAULT_API_URL,
  agentToken,
  fetchImpl = fetch,
  timeoutMs = HTTP_TIMEOUT_MS,
  signal,
} = {}) {
  let base;
  try {
    base = normalizeApiBase(apiBase);
  } catch (err) {
    return { valid: null, status: 0, code: 'INVALID_API_URL', message: err.message };
  }

  if (typeof agentToken !== 'string' || hasNullByte(agentToken) || !agentToken.trim()) {
    return {
      valid: false,
      status: 0,
      code: 'MISSING_TOKEN',
      message: 'Thiếu token thiết bị hợp lệ.',
    };
  }

  // POST /api/usage runs agent auth in Fastify onRequest BEFORE JSON schema validation:
  // - Invalid/revoked token -> 401 INVALID_AGENT_TOKEN
  // - Valid token with empty {} body -> 400 VALIDATION_ERROR (zero DB mutation!)
  try {
    const res = await fetchImpl(`${base}/api/usage`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        Authorization: `Bearer ${agentToken.trim()}`,
      },
      body: '{}',
      signal: buildRequestSignal(timeoutMs, signal),
    });

    let json = null;
    try {
      json = await res.json();
    } catch {
      json = null;
    }

    const code = json?.error?.code || `HTTP_${res.status}`;
    if (res.status === 401) {
      return {
        valid: false,
        paused: false,
        status: 401,
        code,
        message:
          'Token không hợp lệ hoặc đã bị thu hồi. Hãy tạo mã ghép nối mới trong Cài đặt và chạy lại với --pair-code XXXX-XXXX.',
      };
    }
    if (res.status === 403 && code === 'CHILD_PAUSED') {
      return {
        valid: true,
        paused: true,
        status: 403,
        code,
        message:
          'Token hợp lệ, nhưng hồ sơ trẻ hiện đang tạm dừng theo dõi (CHILD_PAUSED). Token vẫn được giữ nguyên.',
      };
    }
    if (res.status === 400 || res.ok) {
      return {
        valid: true,
        paused: false,
        status: res.status,
        code: res.ok ? 'OK' : code,
        message: 'Token hợp lệ và đang được máy chủ chấp nhận.',
      };
    }
    return {
      valid: null,
      paused: false,
      status: res.status,
      code,
      message: `Không thể xác minh token (HTTP ${res.status} ${code}).`,
    };
  } catch (err) {
    return {
      valid: null,
      paused: false,
      status: 0,
      code: 'NETWORK_ERROR',
      message: `Không thể kiểm tra token tới ${base}: ${sanitizeText(err?.message || 'Lỗi mạng', 200)}`,
    };
  }
}

export function writeJsonAtomic(filePath, data, { mode = 0o600 } = {}) {
  writeFileAtomic(filePath, `${JSON.stringify(data, null, 2)}\n`, { mode });
}
