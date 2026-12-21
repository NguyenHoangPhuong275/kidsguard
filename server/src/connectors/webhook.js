import crypto from 'node:crypto';
import { AppError } from '../lib/errors.js';
import { hasNullByte } from '../lib/validation.js';
import {
  DEFAULT_CONNECTOR_TIMEOUT_MS,
  safeFetch,
  sanitizeErrorMessage,
  validateConnectorUrlSync,
} from './ssrf.js';

const ALERT_SUMMARY_LABELS = Object.freeze({
  daily_limit_exceeded: 'vượt giới hạn ngày',
  app_limit_exceeded: 'vượt giới hạn ứng dụng',
  blocked_app_used: 'mở ứng dụng bị chặn',
  device_offline: 'thiết bị ngoại tuyến',
});

export function computeWebhookSignature(rawBody, timestamp, secret) {
  const hex = crypto
    .createHmac('sha256', String(secret))
    .update(`${timestamp}.${rawBody}`, 'utf8')
    .digest('hex');
  return `sha256=${hex}`;
}

export function validateWebhookConfig(
  { config, secret },
  { requireHttps = false, allowPrivateNetwork = false, allowLoopback = false } = {}
) {
  const parsed = validateConnectorUrlSync(config?.url, {
    requireHttps,
    allowPrivateNetwork,
    allowLoopback,
    field: 'config.url',
  });

  let signingSecret = null;
  if (secret !== undefined && secret !== null && secret !== '') {
    if (typeof secret !== 'string' || hasNullByte(secret)) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Khóa ký xác thực Webhook không hợp lệ.', [
        { field: 'secret', message: 'Khóa ký xác thực không hợp lệ.' },
      ]);
    }
    const trimmed = secret.trim();
    if (trimmed.length > 512) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Khóa ký xác thực tối đa 512 ký tự.', [
        { field: 'secret', message: 'Khóa ký xác thực tối đa 512 ký tự.' },
      ]);
    }
    signingSecret = trimmed || null;
  }

  return {
    config: { url: parsed.toString() },
    secret: signingSecret,
  };
}

function buildWebhookHeaders({ eventName, timestamp, rawBody, secret }) {
  const headers = {
    'Content-Type': 'application/json; charset=utf-8',
    'User-Agent': 'KidsGuard-Webhook/1.0',
    'X-KidsGuard-Event': eventName,
    'X-KidsGuard-Timestamp': timestamp,
  };
  if (secret) {
    headers['X-KidsGuard-Signature'] = computeWebhookSignature(rawBody, timestamp, secret);
  }
  return headers;
}

export async function testWebhookConnection(
  { config, secret, name },
  {
    fetchImpl,
    lookupImpl,
    timeoutMs = DEFAULT_CONNECTOR_TIMEOUT_MS,
    requireHttps = false,
    allowPrivateNetwork = false,
    allowLoopback = false,
    now = new Date(),
  } = {}
) {
  if (!config?.url) {
    return {
      ok: false,
      http_status: null,
      latency_ms: 0,
      message: 'Thiếu địa chỉ URL Webhook.',
    };
  }

  const nowDate = now instanceof Date ? now : new Date(now);
  const timestamp = String(Math.floor(nowDate.getTime() / 1000));
  const payload = {
    event: 'connector.test',
    timestamp: nowDate.toISOString(),
    source: 'kidsguard',
    text: `KidsGuard: Kiểm tra kết nối webhook "${String(name || 'Webhook').slice(0, 100)}" thành công.`,
    connector: {
      name: String(name || 'Webhook').slice(0, 100),
      type: 'webhook',
    },
  };
  const rawBody = JSON.stringify(payload);
  const headers = buildWebhookHeaders({
    eventName: 'connector.test',
    timestamp,
    rawBody,
    secret,
  });

  try {
    const res = await safeFetch(
      config.url,
      { method: 'POST', headers, body: rawBody },
      {
        requireHttps,
        allowPrivateNetwork,
        allowLoopback,
        field: 'config.url',
        timeoutMs,
        fetchImpl,
        lookupImpl,
        secretsToRedact: secret ? [secret] : [],
      }
    );

    if (!res.ok) {
      return {
        ok: false,
        http_status: res.httpStatus,
        latency_ms: res.latencyMs,
        message: sanitizeErrorMessage(
          res.errorMessage || 'Endpoint Webhook từ chối yêu cầu kiểm tra.',
          secret ? [secret] : []
        ),
      };
    }

    return {
      ok: true,
      http_status: res.httpStatus,
      latency_ms: res.latencyMs,
      message: `Kết nối Webhook thành công (HTTP ${res.httpStatus}).`,
    };
  } catch (err) {
    return {
      ok: false,
      http_status: null,
      latency_ms: 0,
      message: sanitizeErrorMessage(err?.message || 'Địa chỉ Webhook bị chặn.', secret ? [secret] : []),
    };
  }
}

export async function sendWebhookAlert(
  { config, secret, alert, context = {} },
  {
    fetchImpl,
    lookupImpl,
    timeoutMs = DEFAULT_CONNECTOR_TIMEOUT_MS,
    requireHttps = false,
    allowPrivateNetwork = false,
    allowLoopback = false,
    now = new Date(),
  } = {}
) {
  if (!config?.url) {
    return {
      ok: false,
      http_status: null,
      latency_ms: 0,
      summary: null,
      error_message: 'Thiếu địa chỉ URL Webhook.',
    };
  }

  const nowDate = now instanceof Date ? now : new Date(now);
  const timestamp = String(Math.floor(nowDate.getTime() / 1000));
  const payload = {
    event: 'alert.created',
    timestamp: nowDate.toISOString(),
    source: 'kidsguard',
    text: `[KidsGuard] ${alert?.message || 'Có cảnh báo mới.'}`,
    alert: {
      id: alert?.id !== undefined && alert?.id !== null ? String(alert.id) : null,
      child_id:
        alert?.child_id !== undefined && alert?.child_id !== null ? String(alert.child_id) : null,
      child_name: context.childName || alert?.child_name || null,
      device_id:
        alert?.device_id !== undefined && alert?.device_id !== null
          ? String(alert.device_id)
          : null,
      rule_id:
        alert?.rule_id !== undefined && alert?.rule_id !== null ? String(alert.rule_id) : null,
      type: alert?.type || 'alert',
      severity: alert?.severity || 'info',
      message: alert?.message || '',
      metadata: alert?.metadata || {},
      created_at: alert?.created_at
        ? new Date(alert.created_at).toISOString()
        : nowDate.toISOString(),
    },
  };

  const rawBody = JSON.stringify(payload);
  const headers = buildWebhookHeaders({
    eventName: 'alert.created',
    timestamp,
    rawBody,
    secret,
  });

  try {
    const res = await safeFetch(
      config.url,
      { method: 'POST', headers, body: rawBody },
      {
        requireHttps,
        allowPrivateNetwork,
        allowLoopback,
        field: 'config.url',
        timeoutMs,
        fetchImpl,
        lookupImpl,
        secretsToRedact: secret ? [secret] : [],
      }
    );

    if (!res.ok) {
      return {
        ok: false,
        http_status: res.httpStatus,
        latency_ms: res.latencyMs,
        summary: null,
        error_message: sanitizeErrorMessage(
          res.errorMessage || 'Gửi cảnh báo Webhook thất bại.',
          secret ? [secret] : []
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
      summary: `Đã gửi ${summaryPhrase} tới Webhook (HTTP ${res.httpStatus})`,
      error_message: null,
    };
  } catch (err) {
    return {
      ok: false,
      http_status: null,
      latency_ms: 0,
      summary: null,
      error_message: sanitizeErrorMessage(
        err?.message || 'Địa chỉ Webhook bị chặn.',
        secret ? [secret] : []
      ),
    };
  }
}
