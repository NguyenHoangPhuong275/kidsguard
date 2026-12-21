import { AppError } from '../lib/errors.js';
import { formatDateInTimeZone } from '../lib/timezone.js';
import { hasNullByte } from '../lib/validation.js';
import { estimateSecondsFromDnsQueries, normalizeDnsDomain } from './nextdns.js';
import {
  DEFAULT_CONNECTOR_TIMEOUT_MS,
  safeFetch,
  sanitizeErrorMessage,
  validateConnectorUrlSync,
} from './ssrf.js';

const QUERYLOG_LIMIT = 1000;

export function validateAdGuardConfig(
  { config, secret, hasExistingSecret = false },
  { allowLoopback = false } = {}
) {
  const parsed = validateConnectorUrlSync(config?.base_url, {
    requireHttps: false,
    allowPrivateNetwork: true,
    allowLoopback: Boolean(allowLoopback),
    field: 'config.base_url',
  });

  const details = [];
  let username = '';
  if (config?.username !== undefined && config?.username !== null) {
    if (typeof config.username !== 'string' || hasNullByte(config.username)) {
      details.push({ field: 'config.username', message: 'Tên đăng nhập AdGuard Home không hợp lệ.' });
    } else {
      username = config.username.trim();
      if (username.length > 120) {
        details.push({ field: 'config.username', message: 'Tên đăng nhập tối đa 120 ký tự.' });
      }
    }
  }

  let clientFilter = '';
  if (config?.client_filter !== undefined && config?.client_filter !== null) {
    if (typeof config.client_filter !== 'string' || hasNullByte(config.client_filter)) {
      details.push({
        field: 'config.client_filter',
        message: 'Bộ lọc thiết bị AdGuard Home không hợp lệ.',
      });
    } else {
      clientFilter = config.client_filter.trim();
      if (clientFilter.length > 120) {
        details.push({ field: 'config.client_filter', message: 'Bộ lọc thiết bị tối đa 120 ký tự.' });
      }
    }
  }

  let password = null;
  if (secret !== undefined && secret !== null && secret !== '') {
    if (typeof secret !== 'string' || hasNullByte(secret)) {
      details.push({ field: 'secret', message: 'Mật khẩu AdGuard Home không hợp lệ.' });
    } else if (secret.length > 512) {
      details.push({ field: 'secret', message: 'Mật khẩu AdGuard Home tối đa 512 ký tự.' });
    } else {
      password = secret;
    }
  } else if (username && !hasExistingSecret) {
    details.push({
      field: 'secret',
      message: 'Vui lòng nhập mật khẩu khi đã điền tên đăng nhập AdGuard Home.',
    });
  }

  if (details.length > 0) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Cấu hình AdGuard Home không hợp lệ.', details);
  }

  const normalizedBaseUrl = `${parsed.origin}${parsed.pathname.replace(/\/+$/, '')}`;
  const cleanConfig = { base_url: normalizedBaseUrl };
  if (username) cleanConfig.username = username;
  if (clientFilter) cleanConfig.client_filter = clientFilter;

  return {
    config: cleanConfig,
    secret: password,
  };
}

function buildAdGuardHeaders(config, secret) {
  const headers = { Accept: 'application/json' };
  const username = config?.username || '';
  if (username || secret) {
    const token = Buffer.from(`${username}:${secret || ''}`, 'utf8').toString('base64');
    headers.Authorization = `Basic ${token}`;
  }
  return headers;
}

function parseJsonSafe(text) {
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function matchesClientFilter(entry, filterLower) {
  if (!filterLower) return true;
  const clientIp = typeof entry?.client === 'string' ? entry.client.trim().toLowerCase() : '';
  const clientName =
    typeof entry?.client_info?.name === 'string'
      ? entry.client_info.name.trim().toLowerCase()
      : '';
  return clientIp === filterLower || clientName === filterLower;
}

export async function getStatus(
  account = {},
  {
    fetchImpl,
    lookupImpl,
    timeoutMs = DEFAULT_CONNECTOR_TIMEOUT_MS,
    allowLoopback = false,
  } = {}
) {
  const baseUrl = account?.config?.base_url;
  const secret = account?.secret || '';
  if (!baseUrl) {
    return {
      provider: 'adguard_home',
      mode: 'pull',
      ok: false,
      http_status: null,
      latency_ms: 0,
      message: 'Thiếu địa chỉ máy chủ AdGuard Home.',
      supported: ['getStatus', 'fetchChildren', 'fetchUsage', 'disconnect'],
    };
  }

  const url = `${baseUrl.replace(/\/+$/, '')}/control/status`;
  const headers = buildAdGuardHeaders(account.config, secret);
  const secretsToRedact = secret ? [secret] : [];

  try {
    const res = await safeFetch(
      url,
      { method: 'GET', headers },
      {
        requireHttps: false,
        allowPrivateNetwork: true,
        allowLoopback: Boolean(allowLoopback),
        field: 'config.base_url',
        timeoutMs,
        fetchImpl,
        lookupImpl,
        secretsToRedact,
      }
    );

    const json = parseJsonSafe(res.bodyText);
    if (!res.ok || !json || typeof json !== 'object') {
      return {
        provider: 'adguard_home',
        mode: 'pull',
        ok: false,
        http_status: res.httpStatus,
        latency_ms: res.latencyMs,
        message: sanitizeErrorMessage(
          res.httpStatus === 401 || res.httpStatus === 403
            ? 'Sai tên đăng nhập hoặc mật khẩu AdGuard Home.'
            : res.errorMessage || 'Không thể kết nối tới AdGuard Home.',
          secretsToRedact
        ),
        supported: ['getStatus', 'fetchChildren', 'fetchUsage', 'disconnect'],
      };
    }

    const version = json.version ? ` v${json.version}` : '';
    return {
      provider: 'adguard_home',
      mode: 'pull',
      ok: true,
      http_status: res.httpStatus,
      latency_ms: res.latencyMs,
      version: json.version || null,
      running: Boolean(json.running),
      message: `Kết nối AdGuard Home${version} thành công.`,
      supported: ['getStatus', 'fetchChildren', 'fetchUsage', 'disconnect'],
    };
  } catch (err) {
    return {
      provider: 'adguard_home',
      mode: 'pull',
      ok: false,
      http_status: null,
      latency_ms: 0,
      message: sanitizeErrorMessage(err?.message || 'Địa chỉ AdGuard Home bị chặn.', secretsToRedact),
      supported: ['getStatus', 'fetchChildren', 'fetchUsage', 'disconnect'],
    };
  }
}

export async function fetchChildren(
  account = {},
  {
    fetchImpl,
    lookupImpl,
    timeoutMs = DEFAULT_CONNECTOR_TIMEOUT_MS,
    allowLoopback = false,
  } = {}
) {
  const baseUrl = account?.config?.base_url;
  if (!baseUrl) return [];
  const secret = account?.secret || '';
  const url = `${baseUrl.replace(/\/+$/, '')}/control/clients`;
  const headers = buildAdGuardHeaders(account.config, secret);

  try {
    const res = await safeFetch(
      url,
      { method: 'GET', headers },
      {
        requireHttps: false,
        allowPrivateNetwork: true,
        allowLoopback: Boolean(allowLoopback),
        field: 'config.base_url',
        timeoutMs,
        fetchImpl,
        lookupImpl,
        secretsToRedact: secret ? [secret] : [],
      }
    );
    const json = parseJsonSafe(res.bodyText);
    if (!res.ok || !Array.isArray(json?.clients)) return [];
    return json.clients.map((c) => ({
      external_id: (Array.isArray(c.ids) && c.ids[0]) || c.name || 'client',
      name: c.name || (Array.isArray(c.ids) && c.ids[0]) || 'Thiết bị mạng',
      platform: 'router',
    }));
  } catch {
    return [];
  }
}

export async function fetchUsage(
  account = {},
  _childRef = null,
  range = {},
  {
    fetchImpl,
    lookupImpl,
    timeoutMs = DEFAULT_CONNECTOR_TIMEOUT_MS,
    allowLoopback = false,
    now = new Date(),
  } = {}
) {
  const baseUrl = account?.config?.base_url;
  const secret = account?.secret || '';
  if (!baseUrl) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Thiếu địa chỉ máy chủ AdGuard Home.');
  }

  const timeZone = range.timeZone || 'Asia/Ho_Chi_Minh';
  const today = formatDateInTimeZone(now, timeZone);
  const from = range.from || today;
  const to = range.to || today;
  const filterLower = (account?.config?.client_filter || '').trim().toLowerCase();

  const url = `${baseUrl.replace(/\/+$/, '')}/control/querylog?limit=${QUERYLOG_LIMIT}`;
  const headers = buildAdGuardHeaders(account.config, secret);
  const secretsToRedact = secret ? [secret] : [];

  const res = await safeFetch(
    url,
    { method: 'GET', headers },
    {
      requireHttps: false,
      allowPrivateNetwork: true,
      allowLoopback: Boolean(allowLoopback),
      field: 'config.base_url',
      timeoutMs,
      fetchImpl,
      lookupImpl,
      secretsToRedact,
    }
  );

  const json = parseJsonSafe(res.bodyText);
  if (!res.ok || !json || !Array.isArray(json.data)) {
    const errMsg = sanitizeErrorMessage(
      res.httpStatus === 401 || res.httpStatus === 403
        ? 'Sai tên đăng nhập hoặc mật khẩu AdGuard Home.'
        : res.errorMessage || 'AdGuard Home trả về nhật ký DNS không hợp lệ.',
      secretsToRedact
    );
    const err = new AppError(502, 'CONNECTOR_SYNC_FAILED', errMsg);
    err.httpStatus = res.httpStatus;
    err.latencyMs = res.latencyMs;
    throw err;
  }

  const grouped = new Map();
  for (const entry of json.data) {
    if (!matchesClientFilter(entry, filterLower)) continue;
    const rawDomain = entry?.question?.name || entry?.QH;
    const normalized = normalizeDnsDomain(rawDomain);
    if (!normalized) continue;

    const rawTime = entry?.time || entry?.T;
    const tsMs = rawTime ? Date.parse(rawTime) : NaN;
    if (!Number.isFinite(tsMs)) continue;

    const date = formatDateInTimeZone(new Date(tsMs), timeZone);
    if (date < from || date > to) continue;

    const key = `${date}\0${normalized.package_name}`;
    let agg = grouped.get(key);
    if (!agg) {
      agg = {
        date,
        package_name: normalized.package_name,
        app_name: normalized.app_name,
        queries: 0,
        minuteBuckets: new Set(),
      };
      grouped.set(key, agg);
    }
    agg.queries += 1;
    agg.minuteBuckets.add(Math.floor(tsMs / 60_000));
  }

  const snapshots = [];
  for (const agg of grouped.values()) {
    snapshots.push({
      date: agg.date,
      package_name: agg.package_name,
      app_name: agg.app_name,
      foreground_seconds: estimateSecondsFromDnsQueries(agg.queries, agg.minuteBuckets.size),
      launch_count: Math.max(1, Math.min(100000, agg.queries)),
    });
  }

  return {
    snapshots,
    estimated: true,
    http_status: res.httpStatus,
    latency_ms: res.latencyMs,
  };
}

export async function applyRule(_account, _childRef, _rule) {
  throw new AppError(
    400,
    'UNSUPPORTED_OPERATION',
    'AdGuard Home chỉ hỗ trợ đọc nhật ký truy vấn DNS, không hỗ trợ áp dụng quy tắc tự động từ KidsGuard.'
  );
}

export async function disconnect(_account) {
  return { disconnected: true, provider: 'adguard_home' };
}
