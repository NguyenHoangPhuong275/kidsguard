import { AppError } from '../lib/errors.js';
import { hasNullByte } from '../lib/validation.js';
import { DEFAULT_CONNECTOR_TIMEOUT_MS, safeFetch, sanitizeErrorMessage } from './ssrf.js';

const TELEGRAM_DEFAULT_BASE_URL = 'https://api.telegram.org';
const TELEGRAM_BOT_TOKEN_RE = /^\d{4,20}:[A-Za-z0-9_-]{10,128}$/;
const TELEGRAM_CHAT_ID_RE = /^(-?\d{1,32}|@[A-Za-z0-9_]{5,64})$/;

const SEVERITY_LABELS = Object.freeze({
  critical: 'KHẨN CẤP',
  warning: 'CẢNH BÁO',
  info: 'THÔNG BÁO',
});

const ALERT_TYPE_LABELS = Object.freeze({
  daily_limit_exceeded: 'Vượt giới hạn thời gian ngày',
  app_limit_exceeded: 'Vượt giới hạn ứng dụng',
  blocked_app_used: 'Mở ứng dụng cần cảnh báo',
  device_offline: 'Thiết bị ngừng đồng bộ',
});

const ALERT_SUMMARY_LABELS = Object.freeze({
  daily_limit_exceeded: 'vượt giới hạn ngày',
  app_limit_exceeded: 'vượt giới hạn ứng dụng',
  blocked_app_used: 'mở ứng dụng bị chặn',
  device_offline: 'thiết bị ngoại tuyến',
});

function escapeHtml(text) {
  return String(text ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

export function validateTelegramConfig({ config, secret, requireSecret = true }) {
  const details = [];
  const rawChatId = config?.chat_id;
  let chatId = '';

  if (typeof rawChatId !== 'string' || hasNullByte(rawChatId)) {
    details.push({ field: 'config.chat_id', message: 'Chat ID Telegram không hợp lệ.' });
  } else {
    chatId = rawChatId.trim();
    if (!TELEGRAM_CHAT_ID_RE.test(chatId)) {
      details.push({
        field: 'config.chat_id',
        message: 'Chat ID phải là mã số (ví dụ -1001234567890) hoặc @ten_kenh.',
      });
    }
  }

  let botToken = null;
  if (secret !== undefined && secret !== null && secret !== '') {
    if (typeof secret !== 'string' || hasNullByte(secret)) {
      details.push({ field: 'secret', message: 'Bot Token Telegram không hợp lệ.' });
    } else {
      botToken = secret.trim();
      if (!TELEGRAM_BOT_TOKEN_RE.test(botToken)) {
        details.push({
          field: 'secret',
          message: 'Bot Token phải đúng định dạng từ @BotFather (ví dụ 123456:ABC-DEF...).',
        });
      }
    }
  } else if (requireSecret) {
    details.push({ field: 'secret', message: 'Vui lòng nhập Bot Token Telegram.' });
  }

  if (details.length > 0) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Cấu hình Telegram không hợp lệ.', details);
  }

  return {
    config: { chat_id: chatId },
    secret: botToken,
  };
}

export function formatTelegramAlertHtml(alert, context = {}) {
  const severity = SEVERITY_LABELS[alert?.severity] || 'THÔNG BÁO';
  const typeLabel = ALERT_TYPE_LABELS[alert?.type] || 'Cảnh báo hoạt động';
  const childName = context.childName || alert?.child_name || null;
  const createdAt = alert?.created_at ? new Date(alert.created_at) : new Date();
  const timeZone = context.timeZone || 'Asia/Ho_Chi_Minh';

  let timeText = createdAt.toISOString();
  try {
    timeText = new Intl.DateTimeFormat('vi-VN', {
      timeZone,
      hour: '2-digit',
      minute: '2-digit',
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
    }).format(createdAt);
  } catch {}

  const lines = [
    `<b>[${escapeHtml(severity)}] KidsGuard — ${escapeHtml(typeLabel)}</b>`,
    escapeHtml(alert?.message || 'Có cảnh báo mới từ KidsGuard.'),
  ];
  if (childName) {
    lines.push(`Hồ sơ: <b>${escapeHtml(childName)}</b>`);
  }
  lines.push(`Thời gian: ${escapeHtml(timeText)}`);
  return lines.join('\n');
}

function resolveTelegramBaseUrl(options = {}) {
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
    baseUrl: TELEGRAM_DEFAULT_BASE_URL,
    allowPrivateNetwork: Boolean(options.allowPrivateNetwork),
    allowLoopback: Boolean(options.allowLoopback),
    requireHttps: options.requireHttps ?? true,
    allowedHosts: ['api.telegram.org'],
  };
}

function parseTelegramJson(bodyText) {
  if (!bodyText) return null;
  try {
    return JSON.parse(bodyText);
  } catch {
    return null;
  }
}

export async function testTelegramConnection(
  { config, secret },
  {
    baseUrl,
    fetchImpl,
    lookupImpl,
    timeoutMs = DEFAULT_CONNECTOR_TIMEOUT_MS,
    requireHttps,
    allowPrivateNetwork,
    allowLoopback,
    sendTestMessage = true,
  } = {}
) {
  if (!secret || !TELEGRAM_BOT_TOKEN_RE.test(secret)) {
    return {
      ok: false,
      http_status: null,
      latency_ms: 0,
      message: 'Thiếu hoặc sai định dạng Bot Token Telegram.',
    };
  }

  const target = resolveTelegramBaseUrl({
    baseUrl,
    requireHttps,
    allowPrivateNetwork,
    allowLoopback,
  });
  const getMeUrl = `${target.baseUrl}/bot${secret}/getMe`;
  let getMeRes;
  try {
    getMeRes = await safeFetch(
      getMeUrl,
      { method: 'GET', headers: { Accept: 'application/json' } },
      {
        requireHttps: target.requireHttps,
        allowPrivateNetwork: target.allowPrivateNetwork,
        allowLoopback: target.allowLoopback,
        allowedHosts: target.allowedHosts,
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
      message: sanitizeErrorMessage(err?.message || 'Không thể kết nối tới Telegram.', [secret]),
    };
  }

  const getMeJson = parseTelegramJson(getMeRes.bodyText);
  if (!getMeRes.ok || !getMeJson?.ok) {
    const desc = getMeJson?.description
      ? sanitizeErrorMessage(`Telegram từ chối kết nối: ${getMeJson.description}`, [secret])
      : getMeRes.errorMessage || 'Không thể xác thực Bot Token với Telegram.';
    return {
      ok: false,
      http_status: getMeRes.httpStatus,
      latency_ms: getMeRes.latencyMs,
      message: desc,
    };
  }

  const botUsername = getMeJson.result?.username ? `@${getMeJson.result.username}` : 'Bot Telegram';

  if (sendTestMessage && config?.chat_id) {
    const sendUrl = `${target.baseUrl}/bot${secret}/sendMessage`;
    let sendRes;
    try {
      sendRes = await safeFetch(
        sendUrl,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json; charset=utf-8',
            Accept: 'application/json',
          },
          body: JSON.stringify({
            chat_id: config.chat_id,
            text: '<b>KidsGuard</b>: Kết nối Telegram thành công. Các cảnh báo giới hạn thời gian và ứng dụng sẽ được gửi về đây.',
            parse_mode: 'HTML',
            disable_web_page_preview: true,
          }),
        },
        {
          requireHttps: target.requireHttps,
          allowPrivateNetwork: target.allowPrivateNetwork,
          allowLoopback: target.allowLoopback,
          allowedHosts: target.allowedHosts,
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
        latency_ms: getMeRes.latencyMs,
        message: sanitizeErrorMessage(
          err?.message || 'Không thể gửi tin nhắn thử tới Chat ID Telegram.',
          [secret]
        ),
      };
    }

    const totalLatency = getMeRes.latencyMs + sendRes.latencyMs;
    const sendJson = parseTelegramJson(sendRes.bodyText);
    if (!sendRes.ok || !sendJson?.ok) {
      const desc = sendJson?.description
        ? sanitizeErrorMessage(
            `Bot ${botUsername} hợp lệ nhưng gửi tới Chat ID thất bại: ${sendJson.description}`,
            [secret]
          )
        : sendRes.errorMessage || 'Không thể gửi tin nhắn thử tới Chat ID Telegram.';
      return {
        ok: false,
        http_status: sendRes.httpStatus,
        latency_ms: totalLatency,
        message: desc,
      };
    }

    return {
      ok: true,
      http_status: sendRes.httpStatus,
      latency_ms: totalLatency,
      message: `Kết nối Telegram thành công (${botUsername}). Đã gửi tin nhắn kiểm tra.`,
    };
  }

  return {
    ok: true,
    http_status: getMeRes.httpStatus,
    latency_ms: getMeRes.latencyMs,
    message: `Kết nối Telegram thành công (${botUsername}).`,
  };
}

export async function sendTelegramAlert(
  { config, secret, alert, context = {} },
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
  if (!secret || !TELEGRAM_BOT_TOKEN_RE.test(secret) || !config?.chat_id) {
    return {
      ok: false,
      http_status: null,
      latency_ms: 0,
      summary: null,
      error_message: 'Thiếu hoặc sai định dạng Bot Token / Chat ID Telegram.',
    };
  }

  const target = resolveTelegramBaseUrl({
    baseUrl,
    requireHttps,
    allowPrivateNetwork,
    allowLoopback,
  });
  const sendUrl = `${target.baseUrl}/bot${secret}/sendMessage`;
  const text = formatTelegramAlertHtml(alert, context);

  let res;
  try {
    res = await safeFetch(
      sendUrl,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
          Accept: 'application/json',
        },
        body: JSON.stringify({
          chat_id: config.chat_id,
          text,
          parse_mode: 'HTML',
          disable_web_page_preview: true,
        }),
      },
      {
        requireHttps: target.requireHttps,
        allowPrivateNetwork: target.allowPrivateNetwork,
        allowLoopback: target.allowLoopback,
        allowedHosts: target.allowedHosts,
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
        err?.message || 'Gửi cảnh báo Telegram thất bại.',
        [secret]
      ),
    };
  }

  const json = parseTelegramJson(res.bodyText);
  if (!res.ok || !json?.ok) {
    const errMsg = json?.description
      ? sanitizeErrorMessage(`Telegram báo lỗi: ${json.description}`, [secret])
      : res.errorMessage || 'Gửi cảnh báo Telegram thất bại.';
    return {
      ok: false,
      http_status: res.httpStatus,
      latency_ms: res.latencyMs,
      summary: null,
      error_message: errMsg,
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
    summary: `Đã gửi ${summaryPhrase} tới Telegram`,
    error_message: null,
  };
}
