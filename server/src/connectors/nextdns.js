import { AppError } from '../lib/errors.js';
import { buildDateSeries, formatDateInTimeZone } from '../lib/timezone.js';
import { hasNullByte } from '../lib/validation.js';
import { DEFAULT_CONNECTOR_TIMEOUT_MS, safeFetch, sanitizeErrorMessage } from './ssrf.js';

const NEXTDNS_DEFAULT_BASE_URL = 'https://api.nextdns.io';
const PROFILE_ID_RE = /^[A-Za-z0-9_-]{2,64}$/;
const MAX_SYNC_DAYS = 14;
const SECONDS_PER_DNS_QUERY = 15;
export const DEFAULT_NEXTDNS_SYNC_CONCURRENCY = 4;
export const DEFAULT_NEXTDNS_MAX_TOTAL_MS = 20_000;
const MAX_SYNC_CONCURRENCY = 6;

const KNOWN_WEB_DOMAINS = Object.freeze([
  ['youtube.com', 'YouTube'],
  ['youtu.be', 'YouTube', 'youtube.com'],
  ['googlevideo.com', 'YouTube', 'youtube.com'],
  ['tiktok.com', 'TikTok'],
  ['tiktokv.com', 'TikTok', 'tiktok.com'],
  ['roblox.com', 'Roblox'],
  ['rbxcdn.com', 'Roblox', 'roblox.com'],
  ['facebook.com', 'Facebook'],
  ['fbcdn.net', 'Facebook', 'facebook.com'],
  ['instagram.com', 'Instagram'],
  ['discord.com', 'Discord'],
  ['discordapp.com', 'Discord', 'discord.com'],
  ['netflix.com', 'Netflix'],
  ['duolingo.com', 'Duolingo'],
  ['minecraft.net', 'Minecraft'],
  ['twitch.tv', 'Twitch'],
  ['zalo.me', 'Zalo'],
  ['zaloapp.com', 'Zalo', 'zalo.me'],
  ['wikipedia.org', 'Wikipedia'],
  ['chatgpt.com', 'ChatGPT'],
  ['openai.com', 'ChatGPT', 'chatgpt.com'],
  ['reddit.com', 'Reddit'],
  ['spotify.com', 'Spotify'],
  ['khanacademy.org', 'Khan Academy'],
  ['poki.com', 'Poki Games'],
  ['google.com', 'Google'],
]);

const NOISE_DOMAIN_SUFFIXES = Object.freeze([
  '.arpa',
  '.local',
  '.lan',
  '.internal',
  '.home.arpa',
]);

const NOISE_EXACT_OR_PREFIX = Object.freeze([
  'connectivitycheck.gstatic.com',
  'captive.apple.com',
  'dns.msftncsi.com',
  'time.apple.com',
  'time.windows.com',
  'ocsp.',
  'crl.',
  'ntp.',
]);

const MULTI_PART_TLDS = new Set([
  'co.uk',
  'com.vn',
  'net.vn',
  'org.vn',
  'edu.vn',
  'gov.vn',
  'com.au',
  'co.jp',
  'co.kr',
  'com.sg',
  'com.br',
]);

const DNS_DOMAIN_CHARS_RE = /^[a-z0-9.-]+$/;
const DNS_LABEL_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

export function normalizeDnsDomain(rawDomain) {
  if (typeof rawDomain !== 'string' || hasNullByte(rawDomain)) return null;
  const cleaned = rawDomain.trim().toLowerCase().replace(/\.+$/, '');
  if (
    !cleaned ||
    cleaned.length > 190 ||
    !cleaned.includes('.') ||
    cleaned.startsWith('.') ||
    cleaned.startsWith('-') ||
    cleaned.endsWith('-') ||
    cleaned.includes('..') ||
    !DNS_DOMAIN_CHARS_RE.test(cleaned)
  ) {
    return null;
  }

  const rawLabels = cleaned.split('.');
  if (rawLabels.length < 2 || rawLabels.some((lbl) => !DNS_LABEL_RE.test(lbl))) {
    return null;
  }

  for (const suffix of NOISE_DOMAIN_SUFFIXES) {
    if (cleaned.endsWith(suffix)) return null;
  }
  for (const noise of NOISE_EXACT_OR_PREFIX) {
    if (noise.endsWith('.') ? cleaned.startsWith(noise) : cleaned === noise) {
      return null;
    }
  }

  for (const [matchDomain, appName, canonical] of KNOWN_WEB_DOMAINS) {
    if (cleaned === matchDomain || cleaned.endsWith(`.${matchDomain}`)) {
      const targetDomain = canonical || matchDomain;
      return {
        domain: targetDomain,
        package_name: `web:${targetDomain}`,
        app_name: appName,
      };
    }
  }

  const stripped = cleaned.replace(/^(?:www|m|mobile)\./, '');
  const labels = stripped.split('.').filter(Boolean);
  if (labels.length < 2 || labels.some((lbl) => !DNS_LABEL_RE.test(lbl))) return null;

  const lastTwo = `${labels[labels.length - 2]}.${labels[labels.length - 1]}`;
  const root =
    labels.length >= 3 && MULTI_PART_TLDS.has(lastTwo)
      ? `${labels[labels.length - 3]}.${lastTwo}`
      : lastTwo;

  if (!DNS_DOMAIN_CHARS_RE.test(root) || root.startsWith('-') || root.endsWith('-')) {
    return null;
  }

  return {
    domain: root,
    package_name: `web:${root}`,
    app_name: root,
  };
}

export function estimateSecondsFromDnsQueries(queries, distinctMinuteBuckets = 0) {
  const safeQueries = Math.max(1, Math.round(Number(queries) || 0));
  const byQueries = safeQueries * SECONDS_PER_DNS_QUERY;
  const byBuckets = Math.max(0, Math.round(Number(distinctMinuteBuckets) || 0)) * 60;
  return Math.max(60, Math.min(86400, Math.max(byQueries, byBuckets)));
}

export function validateNextDnsConfig({ config, secret, requireSecret = true }) {
  const details = [];
  const rawProfileId = config?.profile_id;
  let profileId = '';

  if (typeof rawProfileId !== 'string' || hasNullByte(rawProfileId)) {
    details.push({ field: 'config.profile_id', message: 'Profile ID NextDNS không hợp lệ.' });
  } else {
    profileId = rawProfileId.trim();
    if (!PROFILE_ID_RE.test(profileId)) {
      details.push({
        field: 'config.profile_id',
        message: 'Profile ID chỉ gồm chữ cái, chữ số, gạch ngang hoặc gạch dưới (2–64 ký tự).',
      });
    }
  }

  let apiKey = null;
  if (secret !== undefined && secret !== null && secret !== '') {
    if (typeof secret !== 'string' || hasNullByte(secret)) {
      details.push({ field: 'secret', message: 'API Key NextDNS không hợp lệ.' });
    } else {
      apiKey = secret.trim();
      if (apiKey.length < 8 || apiKey.length > 256) {
        details.push({ field: 'secret', message: 'API Key NextDNS phải từ 8 đến 256 ký tự.' });
      }
    }
  } else if (requireSecret) {
    details.push({ field: 'secret', message: 'Vui lòng nhập API Key NextDNS.' });
  }

  if (details.length > 0) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Cấu hình NextDNS không hợp lệ.', details);
  }

  return {
    config: { profile_id: profileId },
    secret: apiKey,
  };
}

function resolveNextDnsTarget(options = {}) {
  if (options.baseUrl) {
    return {
      baseUrl: String(options.baseUrl).replace(/\/+$/, ''),
      allowPrivateNetwork: true,
      allowLoopback: true,
      requireHttps: false,
      allowedHosts: null,
    };
  }
  return {
    baseUrl: NEXTDNS_DEFAULT_BASE_URL,
    allowPrivateNetwork: Boolean(options.allowPrivateNetwork),
    allowLoopback: Boolean(options.allowLoopback),
    requireHttps: options.requireHttps ?? true,
    allowedHosts: ['api.nextdns.io'],
  };
}

function parseJsonSafe(text) {
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

export async function getStatus(
  account = {},
  {
    baseUrl,
    fetchImpl,
    lookupImpl,
    timeoutMs = DEFAULT_CONNECTOR_TIMEOUT_MS,
    requireHttps,
    allowPrivateNetwork,
    allowLoopback,
  } = {}
) {
  const profileId = account?.config?.profile_id;
  const apiKey = account?.secret;
  if (!profileId || !apiKey) {
    return {
      provider: 'nextdns',
      mode: 'pull',
      ok: false,
      http_status: null,
      latency_ms: 0,
      message: 'Thiếu Profile ID hoặc API Key NextDNS.',
      supported: ['getStatus', 'fetchChildren', 'fetchUsage', 'disconnect'],
    };
  }

  const target = resolveNextDnsTarget({
    baseUrl,
    requireHttps,
    allowPrivateNetwork,
    allowLoopback,
  });
  const url = `${target.baseUrl}/profiles/${encodeURIComponent(profileId)}/analytics/domains?from=-1d&limit=5`;
  let res;
  try {
    res = await safeFetch(
      url,
      {
        method: 'GET',
        headers: {
          'X-Api-Key': apiKey,
          Accept: 'application/json',
        },
      },
      {
        requireHttps: target.requireHttps,
        allowPrivateNetwork: target.allowPrivateNetwork,
        allowLoopback: target.allowLoopback,
        allowedHosts: target.allowedHosts,
        timeoutMs,
        fetchImpl,
        lookupImpl,
        secretsToRedact: [apiKey],
      }
    );
  } catch (err) {
    return {
      provider: 'nextdns',
      mode: 'pull',
      ok: false,
      http_status: null,
      latency_ms: 0,
      message: sanitizeErrorMessage(err?.message || 'Kết nối NextDNS thất bại.', [apiKey]),
      supported: ['getStatus', 'fetchChildren', 'fetchUsage', 'disconnect'],
    };
  }

  const json = parseJsonSafe(res.bodyText);
  if (!res.ok || (json && json.errors)) {
    const apiErr = Array.isArray(json?.errors)
      ? json.errors.map((e) => e.detail || e.code).filter(Boolean).join('; ')
      : '';
    return {
      provider: 'nextdns',
      mode: 'pull',
      ok: false,
      http_status: res.httpStatus,
      latency_ms: res.latencyMs,
      message: sanitizeErrorMessage(
        apiErr ? `NextDNS từ chối: ${apiErr}` : res.errorMessage || 'Kết nối NextDNS thất bại.',
        [apiKey]
      ),
      supported: ['getStatus', 'fetchChildren', 'fetchUsage', 'disconnect'],
    };
  }

  const domainCount = Array.isArray(json?.data) ? json.data.length : 0;
  return {
    provider: 'nextdns',
    mode: 'pull',
    ok: true,
    http_status: res.httpStatus,
    latency_ms: res.latencyMs,
    message: `Kết nối NextDNS thành công (Profile ${profileId}, đọc được ${domainCount} tên miền gần đây).`,
    supported: ['getStatus', 'fetchChildren', 'fetchUsage', 'disconnect'],
  };
}

export async function fetchChildren(account = {}) {
  const profileId = account?.config?.profile_id;
  if (!profileId) return [];
  return [
    {
      external_id: profileId,
      name: account.name || `NextDNS (${profileId})`,
      platform: 'router',
    },
  ];
}

export async function fetchUsage(
  account = {},
  _childRef = null,
  range = {},
  {
    baseUrl,
    fetchImpl,
    lookupImpl,
    timeoutMs = DEFAULT_CONNECTOR_TIMEOUT_MS,
    maxTotalMs = DEFAULT_NEXTDNS_MAX_TOTAL_MS,
    concurrency = DEFAULT_NEXTDNS_SYNC_CONCURRENCY,
    requireHttps,
    allowPrivateNetwork,
    allowLoopback,
    now = new Date(),
  } = {}
) {
  const profileId = account?.config?.profile_id;
  const apiKey = account?.secret;
  if (!profileId || !apiKey) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Thiếu cấu hình Profile ID hoặc API Key NextDNS.');
  }

  const timeZone = range.timeZone || 'Asia/Ho_Chi_Minh';
  const today = formatDateInTimeZone(now, timeZone);
  const from = range.from || today;
  const to = range.to || today;
  const dates = buildDateSeries(from, to).slice(-MAX_SYNC_DAYS);
  if (dates.length === 0) {
    return {
      snapshots: [],
      estimated: true,
      http_status: null,
      latency_ms: 0,
    };
  }

  const target = resolveNextDnsTarget({
    baseUrl,
    requireHttps,
    allowPrivateNetwork,
    allowLoopback,
  });

  const perRequestTimeoutMs =
    Number.isFinite(timeoutMs) && timeoutMs > 0 ? timeoutMs : DEFAULT_CONNECTOR_TIMEOUT_MS;
  const totalBudgetMs =
    Number.isFinite(maxTotalMs) && maxTotalMs > 0 ? maxTotalMs : DEFAULT_NEXTDNS_MAX_TOTAL_MS;
  const workerCount = Math.max(
    1,
    Math.min(
      MAX_SYNC_CONCURRENCY,
      dates.length,
      Number.isInteger(concurrency) && concurrency > 0
        ? concurrency
        : DEFAULT_NEXTDNS_SYNC_CONCURRENCY
    )
  );

  const syncStartedAt = Date.now();
  const deadlineMs = syncStartedAt + totalBudgetMs;
  const syncController = new AbortController();
  let deadlineExceeded = false;
  const deadlineTimer = setTimeout(() => {
    deadlineExceeded = true;
    syncController.abort();
  }, totalBudgetMs);
  deadlineTimer.unref?.();

  const daySnapshots = new Array(dates.length);
  let nextIdx = 0;
  let firstError = null;
  let lastHttpStatus = null;

  const failSync = (err) => {
    if (!firstError) {
      firstError = err;
    }
    if (!syncController.signal.aborted) {
      syncController.abort();
    }
  };

  const buildDeadlineError = () => {
    const budgetSec = Math.max(1, Math.round(totalBudgetMs / 1000));
    const err = new AppError(
      502,
      'CONNECTOR_SYNC_FAILED',
      `Đồng bộ NextDNS vượt quá giới hạn thời gian (${budgetSec} giây). Vui lòng thử lại hoặc giảm số ngày đồng bộ.`
    );
    err.httpStatus = null;
    err.latencyMs = Math.max(0, Date.now() - syncStartedAt);
    return err;
  };

  const runWorker = async () => {
    while (true) {
      if (firstError || syncController.signal.aborted) return;
      const idx = nextIdx;
      if (idx >= dates.length) return;
      nextIdx += 1;

      const remainingMs = deadlineMs - Date.now();
      if (remainingMs <= 0) {
        deadlineExceeded = true;
        failSync(buildDeadlineError());
        return;
      }

      const date = dates[idx];
      const query = new URLSearchParams({
        from: `${date}T00:00:00Z`,
        to: `${date}T23:59:59Z`,
        limit: '50',
      });
      const url = `${target.baseUrl}/profiles/${encodeURIComponent(profileId)}/analytics/domains?${query.toString()}`;

      let res;
      try {
        res = await safeFetch(
          url,
          {
            method: 'GET',
            headers: {
              'X-Api-Key': apiKey,
              Accept: 'application/json',
            },
          },
          {
            requireHttps: target.requireHttps,
            allowPrivateNetwork: target.allowPrivateNetwork,
            allowLoopback: target.allowLoopback,
            allowedHosts: target.allowedHosts,
            timeoutMs: Math.max(1, Math.min(perRequestTimeoutMs, remainingMs)),
            signal: syncController.signal,
            fetchImpl,
            lookupImpl,
            secretsToRedact: [apiKey],
          }
        );
      } catch (err) {
        if (deadlineExceeded) {
          failSync(buildDeadlineError());
        } else {
          if (err && typeof err === 'object' && err.latencyMs === undefined) {
            err.latencyMs = Math.max(0, Date.now() - syncStartedAt);
          }
          failSync(err);
        }
        return;
      }

      if (firstError) return;
      if (deadlineExceeded) {
        failSync(buildDeadlineError());
        return;
      }

      if (res.httpStatus !== null && res.httpStatus !== undefined) {
        lastHttpStatus = res.httpStatus;
      }

      const json = parseJsonSafe(res.bodyText);
      if (!res.ok || !json || !Array.isArray(json.data)) {
        const apiErr = Array.isArray(json?.errors)
          ? json.errors.map((e) => e.detail || e.code).filter(Boolean).join('; ')
          : '';
        const errMsg = sanitizeErrorMessage(
          apiErr
            ? `NextDNS lỗi khi đọc dữ liệu ngày ${date}: ${apiErr}`
            : res.errorMessage || `NextDNS trả về dữ liệu không hợp lệ cho ngày ${date}.`,
          [apiKey]
        );
        const err = new AppError(502, 'CONNECTOR_SYNC_FAILED', errMsg);
        err.httpStatus = res.httpStatus;
        err.latencyMs = Math.max(0, Date.now() - syncStartedAt);
        failSync(err);
        return;
      }

      const byPackage = new Map();
      for (const item of json.data) {
        const rawDomain = item?.domain || item?.root || item?.name;
        const queries = Number(item?.queries ?? item?.count ?? 0);
        if (!Number.isFinite(queries) || queries <= 0) continue;

        const normalized = normalizeDnsDomain(rawDomain);
        if (!normalized) continue;

        const existing = byPackage.get(normalized.package_name);
        if (!existing) {
          byPackage.set(normalized.package_name, {
            date,
            package_name: normalized.package_name,
            app_name: normalized.app_name,
            queries,
          });
        } else {
          existing.queries += queries;
        }
      }

      const items = [];
      for (const agg of byPackage.values()) {
        items.push({
          date: agg.date,
          package_name: agg.package_name,
          app_name: agg.app_name,
          foreground_seconds: estimateSecondsFromDnsQueries(agg.queries),
          launch_count: Math.max(1, Math.min(100000, Math.round(agg.queries))),
        });
      }
      daySnapshots[idx] = items;
    }
  };

  try {
    await Promise.all(Array.from({ length: workerCount }, () => runWorker()));
  } finally {
    clearTimeout(deadlineTimer);
  }

  const totalLatencyMs = Math.max(0, Date.now() - syncStartedAt);
  if (firstError) {
    if (firstError && typeof firstError === 'object') {
      firstError.latencyMs = totalLatencyMs;
    }
    throw firstError;
  }

  const snapshots = [];
  for (let i = 0; i < daySnapshots.length; i += 1) {
    if (Array.isArray(daySnapshots[i])) {
      snapshots.push(...daySnapshots[i]);
    }
  }

  return {
    snapshots,
    estimated: true,
    http_status: lastHttpStatus,
    latency_ms: totalLatencyMs,
  };
}

export async function applyRule(_account, _childRef, _rule) {
  throw new AppError(
    400,
    'UNSUPPORTED_OPERATION',
    'NextDNS chỉ hỗ trợ đọc thống kê tên miền, không hỗ trợ áp dụng quy tắc tự động từ KidsGuard.'
  );
}

export async function disconnect(_account) {
  return { disconnected: true, provider: 'nextdns' };
}
