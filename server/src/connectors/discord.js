import { AppError } from '../lib/errors.js';
import { hasNullByte } from '../lib/validation.js';
import {
  DEFAULT_CONNECTOR_TIMEOUT_MS,
  safeFetch,
  sanitizeErrorMessage,
  validateConnectorUrlSync,
} from './ssrf.js';

const DISCORD_ALLOWED_HOSTS = ['discord.com', 'discordapp.com'];
const DISCORD_WEBHOOK_PATH_RE = /^\/api(?:\/v\d+)?\/webhooks\/([0-9]{5,30})\/([A-Za-z0-9_-]{10,200})\/?$/;

const SEVERITY_COLORS = Object.freeze({
  critical: 0xe11d48,
  warning: 0xf59e0b,
  info: 0x2563eb,
});

const SEVERITY_LABELS = Object.freeze({
  critical: 'Khẩn cấp',
  warning: 'Cảnh báo',
  info: 'Thông báo',
});

const ALERT_TYPE_LABELS = Object.freeze({
  daily_limit_exceeded: 'Vượt giới hạn ngày',
  app_limit_exceeded: 'Vượt giới hạn ứng dụng',
  blocked_app_used: 'Ứng dụng cần cảnh báo',
  device_offline: 'Thiết bị ngừng đồng bộ',
});

const ALERT_SUMMARY_LABELS = Object.freeze({
  daily_limit_exceeded: 'vượt giới hạn ngày',
  app_limit_exceeded: 'vượt giới hạn ứng dụng',
  blocked_app_used: 'mở ứng dụng bị chặn',
  device_offline: 'thiết bị ngoại tuyến',
});

export function validateDiscordWebhookUrl(rawUrl, { baseUrl } = {}) {
  if (typeof rawUrl !== 'string' || !rawUrl.trim() || hasNullByte(rawUrl)) {
    throw new AppError(400, 'VALIDATION_ERROR', 'URL Discord Webhook không hợp lệ.', [
      { field: 'secret', message: 'Vui lòng nhập URL Discord Webhook hợp lệ.' },
    ]);
  }

  const trimmed = rawUrl.trim();
  const parsedBase = baseUrl ? new URL(baseUrl) : null;
  let preParsed;
  try {
    preParsed = new URL(trimmed);
  } catch {
    throw new AppError(400, 'VALIDATION_ERROR', 'URL Discord Webhook không đúng định dạng.', [
      { field: 'secret', message: 'URL Discord Webhook phải đúng chuẩn https://.' },
    ]);
  }
  const matchesInjectedBase =
    parsedBase !== null &&
    preParsed.hostname.toLowerCase() === parsedBase.hostname.toLowerCase();
  const allowedHosts = parsedBase
    ? [...DISCORD_ALLOWED_HOSTS, parsedBase.hostname.toLowerCase()]
    : DISCORD_ALLOWED_HOSTS;

  const parsed = validateConnectorUrlSync(trimmed, {
    requireHttps: !matchesInjectedBase,
    allowPrivateNetwork: matchesInjectedBase,
    allowLoopback: matchesInjectedBase,
    allowedHosts,
    allowedPathPrefix: '/api/',
    field: 'secret',
  });

  const match = DISCORD_WEBHOOK_PATH_RE.exec(parsed.pathname);
  if (!match) {
    throw new AppError(
      400,
      'VALIDATION_ERROR',
      'URL Discord Webhook phải có dạng https://discord.com/api/webhooks/<id>/<token>.',
      [
        {
          field: 'secret',
          message: 'Đường dẫn phải có dạng /api/webhooks/<id>/<token>.',
        },
      ]
    );
  }

  return {
    normalizedUrl: `${parsed.origin}${parsed.pathname.replace(/\/+$/, '')}`,
    webhookId: match[1],
  };
}

export function validateDiscordConfig(
  { config = {}, existingConfig = null, secret, requireSecret = true },
  options = {}
) {
  if (secret !== undefined && secret !== null && secret !== '') {
    const { normalizedUrl, webhookId } = validateDiscordWebhookUrl(secret, options);
    return {
      config: { webhook_id: webhookId },
      secret: normalizedUrl,
    };
  }

  if (requireSecret) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Vui lòng nhập URL Discord Webhook.', [
      { field: 'secret', message: 'URL Discord Webhook là bắt buộc.' },
    ]);
  }

  const safeConfig = {};
  const preservedWebhookId =
    existingConfig && typeof existingConfig === 'object'
      ? existingConfig.webhook_id
      : config?.webhook_id;
  if (typeof preservedWebhookId === 'string' && /^[0-9]{5,30}$/.test(preservedWebhookId)) {
    safeConfig.webhook_id = preservedWebhookId;
  }
  return {
    config: safeConfig,
    secret: null,
  };
}

function resolveDispatchTarget(secretUrl, options = {}) {
  const { normalizedUrl } = validateDiscordWebhookUrl(secretUrl, { baseUrl: options.baseUrl });
  const parsed = new URL(normalizedUrl);

  if (options.baseUrl) {
    const injectedBase = new URL(options.baseUrl);
    const rewritten = `${injectedBase.origin}${parsed.pathname}`;
    return {
      url: rewritten,
      allowPrivateNetwork: true,
      allowLoopback: true,
      requireHttps: false,
      allowedHosts: [injectedBase.hostname.toLowerCase()],
    };
  }

  return {
    url: normalizedUrl,
    allowPrivateNetwork: false,
    allowLoopback: false,
    requireHttps: options.requireHttps ?? true,
    allowedHosts: DISCORD_ALLOWED_HOSTS,
  };
}

export function buildDiscordAlertPayload(alert, context = {}) {
  const severity = alert?.severity || 'info';
  const color = SEVERITY_COLORS[severity] ?? SEVERITY_COLORS.info;
  const severityLabel = SEVERITY_LABELS[severity] || 'Thông báo';
  const typeLabel = ALERT_TYPE_LABELS[alert?.type] || 'Cảnh báo hoạt động';
  const childName = context.childName || alert?.child_name || null;
  const timestamp = alert?.created_at
    ? new Date(alert.created_at).toISOString()
    : new Date().toISOString();

  const fields = [];
  if (childName) {
    fields.push({ name: 'Hồ sơ trẻ', value: String(childName).slice(0, 120), inline: true });
  }
  fields.push({ name: 'Mức độ', value: severityLabel, inline: true });

  return {
    username: 'KidsGuard',
    embeds: [
      {
        title: `KidsGuard — ${typeLabel}`,
        description: String(alert?.message || 'Có cảnh báo mới từ KidsGuard.').slice(0, 2000),
        color,
        fields,
        timestamp,
        footer: { text: 'KidsGuard' },
      },
    ],
  };
}

export async function testDiscordConnection(
  { secret, name },
  {
    baseUrl,
    fetchImpl,
    lookupImpl,
    timeoutMs = DEFAULT_CONNECTOR_TIMEOUT_MS,
    requireHttps,
  } = {}
) {
  if (!secret) {
    return {
      ok: false,
      http_status: null,
      latency_ms: 0,
      message: 'Thiếu URL Discord Webhook.',
    };
  }

  let target;
  try {
    target = resolveDispatchTarget(secret, { baseUrl, requireHttps });
  } catch (err) {
    return {
      ok: false,
      http_status: null,
      latency_ms: 0,
      message: sanitizeErrorMessage(err?.message || 'URL Discord Webhook không hợp lệ.', [secret]),
    };
  }

  const payload = {
    username: 'KidsGuard',
    embeds: [
      {
        title: 'KidsGuard — Kiểm tra kết nối Discord',
        description: `Kết nối "${String(name || 'Discord').slice(0, 100)}" đã hoạt động. Cảnh báo mới sẽ được gửi về kênh này.`,
        color: SEVERITY_COLORS.info,
        timestamp: new Date().toISOString(),
        footer: { text: 'KidsGuard' },
      },
    ],
  };

  let res;
  try {
    res = await safeFetch(
      target.url,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
          Accept: 'application/json',
        },
        body: JSON.stringify(payload),
      },
      {
        requireHttps: target.requireHttps,
        allowPrivateNetwork: target.allowPrivateNetwork,
        allowLoopback: target.allowLoopback,
        allowedHosts: target.allowedHosts,
        allowedPathPrefix: '/api/',
        timeoutMs,
        fetchImpl,
        lookupImpl,
        secretsToRedact: [secret],
      }
    );
  } catch (err) {
    return {
      ok: false,
      http_status: null,
      latency_ms: 0,
      message: sanitizeErrorMessage(
        err?.message || 'Không thể gửi tin nhắn tới Discord Webhook.',
        [secret]
      ),
    };
  }

  if (!res.ok) {
    return {
      ok: false,
      http_status: res.httpStatus,
      latency_ms: res.latencyMs,
      message: sanitizeErrorMessage(
        res.errorMessage || 'Không thể gửi tin nhắn tới Discord Webhook.',
        [secret]
      ),
    };
  }

  return {
    ok: true,
    http_status: res.httpStatus,
    latency_ms: res.latencyMs,
    message: 'Kết nối Discord thành công. Đã gửi tin nhắn kiểm tra tới kênh.',
  };
}

export async function sendDiscordAlert(
  { secret, alert, context = {} },
  {
    baseUrl,
    fetchImpl,
    lookupImpl,
    timeoutMs = DEFAULT_CONNECTOR_TIMEOUT_MS,
    requireHttps,
  } = {}
) {
  if (!secret) {
    return {
      ok: false,
      http_status: null,
      latency_ms: 0,
      summary: null,
      error_message: 'Thiếu URL Discord Webhook.',
    };
  }

  let target;
  try {
    target = resolveDispatchTarget(secret, { baseUrl, requireHttps });
  } catch (err) {
    return {
      ok: false,
      http_status: null,
      latency_ms: 0,
      summary: null,
      error_message: sanitizeErrorMessage(err?.message || 'URL Discord Webhook không hợp lệ.', [
        secret,
      ]),
    };
  }

  const payload = buildDiscordAlertPayload(alert, context);
  let res;
  try {
    res = await safeFetch(
      target.url,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
          Accept: 'application/json',
        },
        body: JSON.stringify(payload),
      },
      {
        requireHttps: target.requireHttps,
        allowPrivateNetwork: target.allowPrivateNetwork,
        allowLoopback: target.allowLoopback,
        allowedHosts: target.allowedHosts,
        allowedPathPrefix: '/api/',
        timeoutMs,
        fetchImpl,
        lookupImpl,
        secretsToRedact: [secret],
      }
    );
  } catch (err) {
    return {
      ok: false,
      http_status: null,
      latency_ms: 0,
      summary: null,
      error_message: sanitizeErrorMessage(
        err?.message || 'Gửi cảnh báo Discord thất bại.',
        [secret]
      ),
    };
  }

  if (!res.ok) {
    return {
      ok: false,
      http_status: res.httpStatus,
      latency_ms: res.latencyMs,
      summary: null,
      error_message: sanitizeErrorMessage(
        res.errorMessage || 'Gửi cảnh báo Discord thất bại.',
        [secret]
      ),
    };
  }

  const summaryLabel =
    typeof alert?.type === 'string' && Object.hasOwn(ALERT_SUMMARY_LABELS, alert.type)
      ? ALERT_SUMMARY_LABELS[alert.type]
      : null;
  const summaryPhrase = summaryLabel ? `cảnh báo ${summaryLabel}` : 'cảnh báo mới';

  return {
    ok: true,
    http_status: res.httpStatus,
    latency_ms: res.latencyMs,
    summary: `Đã gửi ${summaryPhrase} tới Discord`,
    error_message: null,
  };
}
