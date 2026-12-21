import {
  CONNECTOR_TYPES,
  fetchUsageViaDriver,
  isOutboundConnectorType,
  isPullConnectorType,
  sendAlertViaDriver,
  testConnectorDriver,
  validateConnectorConfigByType,
} from '../connectors/index.js';
import { sanitizeErrorMessage } from '../connectors/ssrf.js';
import { withTransaction } from '../db.js';
import { recordAudit } from '../lib/audit.js';
import { decryptSecret, encryptSecret, maskSecret } from '../lib/crypto.js';
import { normalizeIds, requireOwnedChild } from '../lib/db-helpers.js';
import { AppError } from '../lib/errors.js';
import { formatDateInTimeZone, shiftDateString } from '../lib/timezone.js';
import { hasNullByte } from '../lib/validation.js';
import { ingestAgentUsage } from './usage.js';

const MAX_DELIVERIES_LIST = 20;
const MAX_INGEST_BATCH = 500;

export const ALERT_TYPE_SUMMARY_LABELS = Object.freeze({
  daily_limit_exceeded: 'vượt giới hạn ngày',
  app_limit_exceeded: 'vượt giới hạn ứng dụng',
  blocked_app_used: 'mở ứng dụng bị chặn',
  device_offline: 'thiết bị ngoại tuyến',
});

const OUTBOUND_CHANNEL_LABELS = Object.freeze({
  telegram: 'Telegram',
  discord: 'Discord',
  webhook: 'Webhook',
});

export function formatAlertTypeSummaryLabel(alertType) {
  if (typeof alertType === 'string' && Object.hasOwn(ALERT_TYPE_SUMMARY_LABELS, alertType)) {
    return ALERT_TYPE_SUMMARY_LABELS[alertType];
  }
  return 'cảnh báo mới';
}

export function buildOutboundDeliverySummary({ alertType, connectorType, httpStatus = null }) {
  const channel =
    (typeof connectorType === 'string' && Object.hasOwn(OUTBOUND_CHANNEL_LABELS, connectorType)
      ? OUTBOUND_CHANNEL_LABELS[connectorType]
      : null) || 'kênh cảnh báo';
  const statusSuffix =
    connectorType === 'webhook' &&
    httpStatus !== null &&
    httpStatus !== undefined &&
    Number.isInteger(Number(httpStatus))
      ? ` (HTTP ${Number(httpStatus)})`
      : '';
  const knownLabel =
    typeof alertType === 'string' && Object.hasOwn(ALERT_TYPE_SUMMARY_LABELS, alertType)
      ? ALERT_TYPE_SUMMARY_LABELS[alertType]
      : null;
  const phrase = knownLabel ? `cảnh báo ${knownLabel}` : 'cảnh báo mới';
  return `Đã gửi ${phrase} tới ${channel}${statusSuffix}`;
}

const CONNECTOR_SELECT_COLUMNS = `
  pc.id,
  pc.parent_id,
  pc.child_id,
  c.display_name AS child_name,
  pc.type,
  pc.name,
  pc.enabled,
  pc.config,
  pc.secret_encrypted,
  pc.status,
  pc.last_tested_at,
  pc.last_synced_at,
  pc.last_error,
  pc.created_at,
  pc.updated_at
`;

function toIsoOrNull(val) {
  if (val === null || val === undefined) return null;
  if (val instanceof Date) return val.toISOString();
  return val;
}

function managedRouterTag(connectorId) {
  return `connector:${String(connectorId)}`;
}

function buildRouterDeviceName(connector) {
  const prefix = connector.type === 'nextdns' ? 'NextDNS' : 'AdGuard Home';
  const rawName = typeof connector.name === 'string' ? connector.name.trim() : '';
  if (!rawName) return prefix;
  if (rawName.toLowerCase().includes(prefix.toLowerCase())) {
    return rawName.slice(0, 100);
  }
  return `${prefix} — ${rawName}`.slice(0, 100);
}

function buildRouterOsVersion(type) {
  return type === 'nextdns' ? 'NextDNS' : 'AdGuard Home';
}

function computeSecretPreview(secretEncrypted, encryptionKey) {
  if (!secretEncrypted) return null;
  try {
    const plaintext = decryptSecret(secretEncrypted, encryptionKey);
    const masked = maskSecret(plaintext);
    return masked || '••••••••';
  } catch {
    return '••••••••';
  }
}

export function formatConnectorRow(row, encryptionKey) {
  const hasSecret = Boolean(row.secret_encrypted);
  return {
    id: String(row.id),
    parent_id: String(row.parent_id),
    child_id: row.child_id !== null && row.child_id !== undefined ? String(row.child_id) : null,
    child_name: row.child_name ?? null,
    type: row.type,
    name: row.name,
    enabled: Boolean(row.enabled),
    config: row.config && typeof row.config === 'object' ? row.config : {},
    has_secret: hasSecret,
    secret_preview: computeSecretPreview(row.secret_encrypted, encryptionKey),
    status: row.status,
    last_tested_at: toIsoOrNull(row.last_tested_at),
    last_synced_at: toIsoOrNull(row.last_synced_at),
    last_error: row.last_error ?? null,
    created_at: toIsoOrNull(row.created_at),
    updated_at: toIsoOrNull(row.updated_at),
  };
}

function toConnectorAuditSnapshot(row) {
  return {
    id: String(row.id),
    child_id: row.child_id !== null && row.child_id !== undefined ? String(row.child_id) : null,
    type: row.type,
    name: row.name,
    enabled: Boolean(row.enabled),
    config: row.config && typeof row.config === 'object' ? row.config : {},
    has_secret: Boolean(row.secret_encrypted),
    status: row.status,
  };
}

function validateConnectorName(rawName) {
  if (typeof rawName !== 'string' || hasNullByte(rawName)) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Tên kết nối không hợp lệ.', [
      { field: 'name', message: 'Tên kết nối không hợp lệ.' },
    ]);
  }
  const trimmed = rawName.trim();
  if (!trimmed || trimmed.length > 100) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Tên kết nối phải từ 1 đến 100 ký tự.', [
      { field: 'name', message: 'Tên kết nối phải từ 1 đến 100 ký tự.' },
    ]);
  }
  return trimmed;
}

async function validateBoundChild(client, { parentId, childId, type }) {
  const required = isPullConnectorType(type);
  if (childId === null || childId === undefined) {
    if (required) {
      throw new AppError(
        400,
        'CONNECTOR_CHILD_REQUIRED',
        'Kết nối đồng bộ DNS bắt buộc phải gắn với một hồ sơ trẻ thật đang hoạt động.',
        [{ field: 'child_id', message: 'Vui lòng chọn hồ sơ trẻ thật.' }]
      );
    }
    return null;
  }

  const child = await requireOwnedChild(client, {
    parentId,
    childId,
    preset: 'full',
  });

  if (child.is_demo) {
    throw new AppError(
      400,
      'DEMO_CHILD_CONNECTOR_FORBIDDEN',
      'Không thể gắn kết nối nền tảng ngoài vào hồ sơ mẫu.',
      [{ field: 'child_id', message: 'Không hỗ trợ gắn kết nối với hồ sơ mẫu.' }]
    );
  }

  if (child.status === 'archived') {
    throw new AppError(
      400,
      'ARCHIVED_CHILD_FORBIDDEN',
      'Không thể gắn kết nối vào hồ sơ trẻ đã lưu trữ.',
      [{ field: 'child_id', message: 'Hồ sơ trẻ này đã được lưu trữ.' }]
    );
  }

  return child;
}

async function revokeManagedRouterDevice(client, { parentId, connectorId, childId = null }) {
  const tag = managedRouterTag(connectorId);
  if (childId !== null && childId !== undefined) {
    await client.query(
      `UPDATE devices d
       SET status = 'revoked',
           revoked_at = now(),
           updated_at = now()
       FROM children c
       WHERE d.child_id = c.id
         AND c.parent_id = $1
         AND d.child_id = $2
         AND d.platform = 'router'
         AND d.agent_version = $3
         AND d.agent_token_hash IS NULL
         AND d.is_demo = false
         AND d.status = 'active'`,
      [parentId, childId, tag]
    );
    return;
  }

  await client.query(
    `UPDATE devices d
     SET status = 'revoked',
         revoked_at = now(),
         updated_at = now()
     FROM children c
     WHERE d.child_id = c.id
       AND c.parent_id = $1
       AND d.platform = 'router'
       AND d.agent_version = $2
       AND d.agent_token_hash IS NULL
       AND d.is_demo = false
       AND d.status = 'active'`,
    [parentId, tag]
  );
}

async function ensureManagedRouterDevice(client, { connector, childId }) {
  const tag = managedRouterTag(connector.id);
  const deviceName = buildRouterDeviceName(connector);
  const osVersion = buildRouterOsVersion(connector.type);

  const existingRes = await client.query(
    `SELECT id, name
     FROM devices
     WHERE child_id = $1
       AND platform = 'router'
       AND agent_version = $2
       AND agent_token_hash IS NULL
       AND is_demo = false
       AND status = 'active'
     ORDER BY id ASC
     LIMIT 1
     FOR UPDATE`,
    [childId, tag]
  );

  if (existingRes.rows[0]) {
    const existing = existingRes.rows[0];
    await client.query(
      `UPDATE devices
       SET name = $2,
           os_version = $3,
           last_seen_at = now(),
           updated_at = now()
       WHERE id = $1`,
      [existing.id, deviceName, osVersion]
    );
    return String(existing.id);
  }

  const insertRes = await client.query(
    `INSERT INTO devices (
       child_id, name, platform, os_version, agent_version,
       is_demo, status, last_seen_at
     )
     VALUES ($1, $2, 'router', $3, $4, false, 'active', now())
     RETURNING id`,
    [childId, deviceName, osVersion, tag]
  );

  return String(insertRes.rows[0].id);
}

export async function recordConnectorDelivery(
  db,
  {
    connectorId,
    parentId,
    direction,
    status,
    httpStatus = null,
    latencyMs = null,
    summary = null,
    errorMessage = null,
    secretsToRedact = [],
  }
) {
  const safeLatency =
    latencyMs !== null && latencyMs !== undefined && Number.isFinite(Number(latencyMs))
      ? Math.max(0, Math.round(Number(latencyMs)))
      : null;
  const safeHttpStatus =
    httpStatus !== null && httpStatus !== undefined && Number.isInteger(Number(httpStatus))
      ? Number(httpStatus)
      : null;
  const safeSummary =
    typeof summary === 'string' && summary.trim() ? summary.trim().slice(0, 300) : null;
  const safeError =
    typeof errorMessage === 'string' && errorMessage.trim()
      ? sanitizeErrorMessage(errorMessage, secretsToRedact).slice(0, 500)
      : null;

  await db.query(
    `INSERT INTO connector_deliveries (
       connector_id, parent_id, direction, status,
       http_status, latency_ms, summary, error_message
     )
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
    [
      connectorId,
      parentId,
      direction,
      status,
      safeHttpStatus,
      safeLatency,
      safeSummary,
      safeError,
    ]
  );
}

export async function listConnectors(pool, { parentId, encryptionKey, type, childId } = {}) {
  const params = [parentId];
  const conditions = ['pc.parent_id = $1'];

  if (childId) {
    await requireOwnedChild(pool, { parentId, childId, preset: 'id' });
    params.push(childId);
    conditions.push(`pc.child_id = $${params.length}`);
  }

  if (type) {
    params.push(type);
    conditions.push(`pc.type = $${params.length}`);
  }

  const res = await pool.query(
    `SELECT ${CONNECTOR_SELECT_COLUMNS}
     FROM platform_connectors pc
     LEFT JOIN children c ON c.id = pc.child_id AND c.parent_id = pc.parent_id
     WHERE ${conditions.join(' AND ')}
     ORDER BY pc.created_at DESC, pc.id DESC`,
    params
  );

  return res.rows.map((row) => formatConnectorRow(row, encryptionKey));
}

export async function createConnector(
  pool,
  { parentId, encryptionKey, input, runtimeOptions = {} }
) {
  if (!CONNECTOR_TYPES.includes(input?.type)) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Loại kết nối không hợp lệ.', [
      { field: 'type', message: 'Loại kết nối không được hỗ trợ.' },
    ]);
  }

  const name = validateConnectorName(input.name);
  const validated = validateConnectorConfigByType(
    input.type,
    {
      config: input.config || {},
      secret: input.secret,
      requireSecret: true,
      hasExistingSecret: false,
    },
    runtimeOptions
  );

  const enabled = input.enabled !== undefined ? Boolean(input.enabled) : true;
  const status = enabled ? 'active' : 'disabled';
  const secretEncrypted =
    validated.secret !== null && validated.secret !== undefined && validated.secret !== ''
      ? encryptSecret(validated.secret, encryptionKey)
      : null;

  return withTransaction(pool, async (client) => {
    const child = await validateBoundChild(client, {
      parentId,
      childId: input.child_id ?? null,
      type: input.type,
    });

    const insertRes = await client.query(
      `INSERT INTO platform_connectors (
         parent_id, child_id, type, name, enabled, config, secret_encrypted, status
       )
       VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7, $8)
       RETURNING id, parent_id, child_id, type, name, enabled, config, secret_encrypted,
                 status, last_tested_at, last_synced_at, last_error, created_at, updated_at`,
      [
        parentId,
        child ? child.id : null,
        input.type,
        name,
        enabled,
        JSON.stringify(validated.config),
        secretEncrypted,
        status,
      ]
    );

    const created = insertRes.rows[0];
    await recordAudit(client, {
      parentId,
      childId: child ? child.id : null,
      targetType: 'connector',
      targetId: created.id,
      action: 'connector.created',
      before: null,
      after: toConnectorAuditSnapshot(created),
    });

    return formatConnectorRow(
      { ...created, child_name: child ? child.display_name : null },
      encryptionKey
    );
  });
}

export async function updateConnector(
  pool,
  { parentId, connectorId, encryptionKey, input, runtimeOptions = {} }
) {
  return withTransaction(pool, async (client) => {
    const existingRes = await client.query(
      `SELECT id, parent_id, child_id, type, name, enabled, config, secret_encrypted,
              status, last_tested_at, last_synced_at, last_error, created_at, updated_at
       FROM platform_connectors
       WHERE id = $1 AND parent_id = $2
       FOR UPDATE`,
      [connectorId, parentId]
    );

    const existing = existingRes.rows[0];
    if (!existing) {
      throw new AppError(404, 'CONNECTOR_NOT_FOUND', 'Không tìm thấy kết nối nền tảng.');
    }

    const nextName =
      input.name !== undefined ? validateConnectorName(input.name) : existing.name;

    let nextChild = null;
    let nextChildId = existing.child_id;
    if (Object.hasOwn(input, 'child_id')) {
      nextChild = await validateBoundChild(client, {
        parentId,
        childId: input.child_id,
        type: existing.type,
      });
      nextChildId = nextChild ? nextChild.id : null;
    } else if (existing.child_id !== null) {
      const childRes = await client.query(
        'SELECT id, display_name FROM children WHERE id = $1 AND parent_id = $2',
        [existing.child_id, parentId]
      );
      nextChild = childRes.rows[0] || null;
    }

    const hasSecretInput = Object.hasOwn(input, 'secret');
    if (hasSecretInput && typeof input.secret === 'string' && hasNullByte(input.secret)) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Khóa bảo mật không hợp lệ.', [
        { field: 'secret', message: 'Khóa bảo mật không được chứa ký tự không hợp lệ.' },
      ]);
    }
    const isClearingSecret = hasSecretInput && input.secret === null;
    const isRotatingSecret =
      hasSecretInput && typeof input.secret === 'string' && input.secret.trim() !== '';

    let nextConfig = existing.config || {};
    let nextSecretEncrypted = existing.secret_encrypted;

    if (input.config !== undefined || isClearingSecret || isRotatingSecret) {
      const mergedConfig =
        input.config !== undefined ? { ...(existing.config || {}), ...input.config } : existing.config || {};
      const existingSecretAvailable = Boolean(existing.secret_encrypted) && !isClearingSecret;
      const validated = validateConnectorConfigByType(
        existing.type,
        {
          config: mergedConfig,
          existingConfig: existing.config || {},
          secret: isRotatingSecret ? input.secret : null,
          requireSecret: !existingSecretAvailable,
          hasExistingSecret: existingSecretAvailable,
        },
        runtimeOptions
      );

      nextConfig = validated.config;
      if (isClearingSecret) {
        nextSecretEncrypted = null;
      } else if (isRotatingSecret) {
        nextSecretEncrypted = validated.secret
          ? encryptSecret(validated.secret, encryptionKey)
          : null;
      }
    }

    const nextEnabled =
      input.enabled !== undefined ? Boolean(input.enabled) : Boolean(existing.enabled);
    let nextStatus = existing.status;
    let nextLastError = existing.last_error;
    if (!nextEnabled) {
      nextStatus = 'disabled';
    } else if (!existing.enabled && nextEnabled) {
      nextStatus = 'active';
      nextLastError = null;
    } else if (nextStatus === 'disabled') {
      nextStatus = 'active';
    }

    const updatedRes = await client.query(
      `UPDATE platform_connectors
       SET child_id = $2,
           name = $3,
           enabled = $4,
           config = $5::jsonb,
           secret_encrypted = $6,
           status = $7,
           last_error = $8,
           updated_at = now()
       WHERE id = $1
       RETURNING id, parent_id, child_id, type, name, enabled, config, secret_encrypted,
                 status, last_tested_at, last_synced_at, last_error, created_at, updated_at`,
      [
        existing.id,
        nextChildId,
        nextName,
        nextEnabled,
        JSON.stringify(nextConfig),
        nextSecretEncrypted,
        nextStatus,
        nextLastError,
      ]
    );
    const updated = updatedRes.rows[0];

    if (isPullConnectorType(existing.type)) {
      if (!nextEnabled) {
        await revokeManagedRouterDevice(client, { parentId, connectorId: existing.id });
      } else if (
        existing.child_id !== null &&
        String(existing.child_id) !== String(nextChildId || '')
      ) {
        await revokeManagedRouterDevice(client, {
          parentId,
          connectorId: existing.id,
          childId: existing.child_id,
        });
      }
    }

    await recordAudit(client, {
      parentId,
      childId: updated.child_id,
      targetType: 'connector',
      targetId: updated.id,
      action: 'connector.updated',
      before: toConnectorAuditSnapshot(existing),
      after: toConnectorAuditSnapshot(updated),
    });

    return formatConnectorRow(
      { ...updated, child_name: nextChild ? nextChild.display_name : null },
      encryptionKey
    );
  });
}

export async function deleteConnector(pool, { parentId, connectorId }) {
  return withTransaction(pool, async (client) => {
    const existingRes = await client.query(
      `SELECT id, parent_id, child_id, type, name, enabled, config, secret_encrypted, status
       FROM platform_connectors
       WHERE id = $1 AND parent_id = $2
       FOR UPDATE`,
      [connectorId, parentId]
    );

    const existing = existingRes.rows[0];
    if (!existing) {
      throw new AppError(404, 'CONNECTOR_NOT_FOUND', 'Không tìm thấy kết nối nền tảng.');
    }

    if (isPullConnectorType(existing.type)) {
      await revokeManagedRouterDevice(client, { parentId, connectorId: existing.id });
    }

    await client.query('DELETE FROM platform_connectors WHERE id = $1 AND parent_id = $2', [
      existing.id,
      parentId,
    ]);

    await recordAudit(client, {
      parentId,
      childId: existing.child_id,
      targetType: 'connector',
      targetId: existing.id,
      action: 'connector.deleted',
      before: toConnectorAuditSnapshot(existing),
      after: null,
    });

    return {
      deleted: true,
      id: String(existing.id),
    };
  });
}

export async function listConnectorDeliveries(
  pool,
  { parentId, connectorId, limit = MAX_DELIVERIES_LIST }
) {
  const ownedRes = await pool.query(
    'SELECT id FROM platform_connectors WHERE id = $1 AND parent_id = $2',
    [connectorId, parentId]
  );
  if (!ownedRes.rows[0]) {
    throw new AppError(404, 'CONNECTOR_NOT_FOUND', 'Không tìm thấy kết nối nền tảng.');
  }

  const res = await pool.query(
    `SELECT id, connector_id, direction, status, http_status, latency_ms,
            summary, error_message, created_at
     FROM connector_deliveries
     WHERE connector_id = $1 AND parent_id = $2
     ORDER BY created_at DESC, id DESC
     LIMIT $3`,
    [connectorId, parentId, Math.max(1, Math.min(100, Number(limit) || MAX_DELIVERIES_LIST))]
  );

  return res.rows.map((row) => ({
    ...normalizeIds(row, ['id', 'connector_id']),
    created_at: toIsoOrNull(row.created_at),
  }));
}

export async function testConnector(
  pool,
  { parentId, connectorId, encryptionKey, runtimeOptions = {} }
) {
  const res = await pool.query(
    `SELECT ${CONNECTOR_SELECT_COLUMNS}
     FROM platform_connectors pc
     LEFT JOIN children c ON c.id = pc.child_id AND c.parent_id = pc.parent_id
     WHERE pc.id = $1 AND pc.parent_id = $2`,
    [connectorId, parentId]
  );

  const connector = res.rows[0];
  if (!connector) {
    throw new AppError(404, 'CONNECTOR_NOT_FOUND', 'Không tìm thấy kết nối nền tảng.');
  }

  let secret = null;
  let result;
  if (connector.secret_encrypted) {
    try {
      secret = decryptSecret(connector.secret_encrypted, encryptionKey);
    } catch {
      result = {
        ok: false,
        http_status: null,
        latency_ms: 0,
        message: 'Không thể giải mã khóa bảo mật đã lưu. Vui lòng nhập lại khóa mới.',
      };
    }
  }

  if (!result) {
    result = await testConnectorDriver(connector, secret, runtimeOptions);
  }

  const ok = Boolean(result?.ok);
  const httpStatus = result?.http_status ?? null;
  const latencyMs = Math.max(0, Math.round(Number(result?.latency_ms) || 0));
  const message = sanitizeErrorMessage(
    result?.message || (ok ? 'Kiểm tra kết nối thành công.' : 'Kiểm tra kết nối thất bại.'),
    secret ? [secret] : []
  );

  const activeNextStatus = ok ? 'active' : 'error';
  const activeNextError = ok ? null : message;
  const secretsToRedact = secret ? [secret] : [];

  const updated = await withTransaction(pool, async (client) => {
    const updRes = await client.query(
      `UPDATE platform_connectors
       SET last_tested_at = now(),
           status = CASE WHEN enabled THEN $3 ELSE 'disabled' END,
           last_error = CASE WHEN enabled THEN $4 ELSE NULL END,
           updated_at = now()
       WHERE id = $1 AND parent_id = $2
       RETURNING id, parent_id, child_id, type, name, enabled, config, secret_encrypted,
                 status, last_tested_at, last_synced_at, last_error, created_at, updated_at`,
      [connector.id, parentId, activeNextStatus, activeNextError]
    );

    if (updRes.rows[0]) {
      await recordConnectorDelivery(client, {
        connectorId: connector.id,
        parentId,
        direction: 'test',
        status: ok ? 'success' : 'failed',
        httpStatus,
        latencyMs,
        summary: ok ? message : null,
        errorMessage: ok ? null : message,
        secretsToRedact,
      });
    }

    return updRes.rows[0];
  });

  if (!updated) {
    throw new AppError(404, 'CONNECTOR_NOT_FOUND', 'Không tìm thấy kết nối nền tảng.');
  }

  return {
    ok,
    http_status: httpStatus,
    latency_ms: latencyMs,
    message,
    connector: formatConnectorRow({ ...updated, child_name: connector.child_name }, encryptionKey),
  };
}

export async function syncConnector(
  pool,
  { parentId, connectorId, encryptionKey, days = 1, runtimeOptions = {}, now = new Date() }
) {
  const res = await pool.query(
    `SELECT ${CONNECTOR_SELECT_COLUMNS},
            c.id AS _child_exists,
            c.is_demo AS _child_is_demo,
            c.status AS _child_status,
            c.timezone AS _child_timezone,
            p.timezone AS _parent_timezone
     FROM platform_connectors pc
     JOIN parents p ON p.id = pc.parent_id
     LEFT JOIN children c ON c.id = pc.child_id AND c.parent_id = pc.parent_id
     WHERE pc.id = $1 AND pc.parent_id = $2`,
    [connectorId, parentId]
  );

  const connector = res.rows[0];
  if (!connector) {
    throw new AppError(404, 'CONNECTOR_NOT_FOUND', 'Không tìm thấy kết nối nền tảng.');
  }

  if (!isPullConnectorType(connector.type)) {
    throw new AppError(
      400,
      'UNSUPPORTED_OPERATION',
      'Kết nối này chỉ hỗ trợ gửi cảnh báo, không hỗ trợ đồng bộ dữ liệu sử dụng.'
    );
  }

  if (!connector.enabled) {
    throw new AppError(
      400,
      'CONNECTOR_DISABLED',
      'Kết nối đang tạm tắt. Vui lòng bật lại kết nối trước khi đồng bộ dữ liệu.'
    );
  }

  if (!connector.child_id || !connector._child_exists) {
    throw new AppError(
      400,
      'CONNECTOR_CHILD_REQUIRED',
      'Kết nối chưa gắn với hồ sơ trẻ thật hợp lệ. Vui lòng chọn hồ sơ trẻ trong phần chỉnh sửa.'
    );
  }
  if (connector._child_is_demo) {
    throw new AppError(
      400,
      'DEMO_CHILD_CONNECTOR_FORBIDDEN',
      'Không thể đồng bộ dữ liệu nền tảng ngoài vào hồ sơ mẫu.'
    );
  }
  if (connector._child_status === 'archived') {
    throw new AppError(
      400,
      'ARCHIVED_CHILD_FORBIDDEN',
      'Không thể đồng bộ dữ liệu vào hồ sơ trẻ đã lưu trữ.'
    );
  }
  if (connector._child_status === 'paused') {
    throw new AppError(
      403,
      'CHILD_PAUSED',
      'Hồ sơ trẻ đang tạm dừng theo dõi nên tạm không đồng bộ dữ liệu.'
    );
  }

  let secret = null;
  if (connector.secret_encrypted) {
    try {
      secret = decryptSecret(connector.secret_encrypted, encryptionKey);
    } catch {
      const msg = 'Không thể giải mã khóa bảo mật của kết nối. Vui lòng cập nhật lại khóa.';
      await recordSyncFailure(pool, {
        connector,
        parentId,
        httpStatus: null,
        latencyMs: 0,
        errorMessage: msg,
      });
      throw new AppError(502, 'CONNECTOR_SYNC_FAILED', msg);
    }
  }

  const nowDate = now instanceof Date ? now : new Date(now);
  const effectiveTimezone = connector._child_timezone || connector._parent_timezone;
  const today = formatDateInTimeZone(nowDate, effectiveTimezone);
  const safeDays = Math.max(1, Math.min(14, Number(days) || 1));
  const from = shiftDateString(today, -(safeDays - 1));
  const to = today;

  let fetched;
  try {
    fetched = await fetchUsageViaDriver(
      connector,
      secret,
      { childId: String(connector.child_id) },
      { from, to, timeZone: effectiveTimezone },
      { ...runtimeOptions, now: nowDate }
    );
  } catch (err) {
    const errMsg = sanitizeErrorMessage(
      err?.message || 'Đồng bộ dữ liệu từ dịch vụ DNS thất bại.',
      secret ? [secret] : []
    );
    await recordSyncFailure(pool, {
      connector,
      parentId,
      httpStatus: err?.httpStatus ?? null,
      latencyMs: err?.latencyMs ?? 0,
      errorMessage: errMsg,
      secretsToRedact: secret ? [secret] : [],
    });
    if (err instanceof AppError) {
      throw err;
    }
    throw new AppError(502, 'CONNECTOR_SYNC_FAILED', errMsg);
  }

  // Ensure active managed router device for this bound real child
  const deviceId = await withTransaction(pool, async (client) => {
    const lockRes = await client.query(
      'SELECT id, child_id, type, name, enabled FROM platform_connectors WHERE id = $1 AND parent_id = $2 FOR UPDATE',
      [connector.id, parentId]
    );
    const locked = lockRes.rows[0];
    if (!locked || String(locked.child_id) !== String(connector.child_id)) {
      throw new AppError(404, 'CONNECTOR_NOT_FOUND', 'Kết nối nền tảng đã thay đổi hoặc bị xóa.');
    }
    if (!locked.enabled) {
      throw new AppError(
        400,
        'CONNECTOR_DISABLED',
        'Kết nối đã bị tắt trong lúc đang đồng bộ dữ liệu.'
      );
    }
    const childRes = await client.query(
      'SELECT id, is_demo, status FROM children WHERE id = $1 AND parent_id = $2 FOR SHARE',
      [locked.child_id, parentId]
    );
    const lockedChild = childRes.rows[0];
    if (!lockedChild) {
      throw new AppError(
        400,
        'CONNECTOR_CHILD_REQUIRED',
        'Hồ sơ trẻ gắn với kết nối không còn tồn tại.'
      );
    }
    if (lockedChild.is_demo) {
      throw new AppError(
        400,
        'DEMO_CHILD_CONNECTOR_FORBIDDEN',
        'Không thể đồng bộ dữ liệu nền tảng ngoài vào hồ sơ mẫu.'
      );
    }
    if (lockedChild.status === 'archived') {
      throw new AppError(
        400,
        'ARCHIVED_CHILD_FORBIDDEN',
        'Không thể đồng bộ dữ liệu vào hồ sơ trẻ đã lưu trữ.'
      );
    }
    if (lockedChild.status === 'paused') {
      throw new AppError(
        403,
        'CHILD_PAUSED',
        'Hồ sơ trẻ đang tạm dừng theo dõi nên tạm không đồng bộ dữ liệu.'
      );
    }
    return ensureManagedRouterDevice(client, {
      connector: locked,
      childId: locked.child_id,
    });
  });

  const snapshots = Array.isArray(fetched?.snapshots) ? fetched.snapshots : [];
  let totalAccepted = 0;
  let totalIgnoredStale = 0;
  let totalAlertsCreated = 0;
  let anySourceSwitched = false;

  const chunks = [];
  if (snapshots.length === 0) {
    chunks.push([]);
  } else {
    for (let i = 0; i < snapshots.length; i += MAX_INGEST_BATCH) {
      chunks.push(snapshots.slice(i, i + MAX_INGEST_BATCH));
    }
  }

  for (const chunk of chunks) {
    const ingestRes = await ingestAgentUsage(pool, {
      agentDevice: {
        deviceId,
        childId: String(connector.child_id),
        parentId: String(parentId),
        effectiveTimezone,
      },
      input: {
        reported_at: nowDate.toISOString(),
        os_version: buildRouterOsVersion(connector.type),
        agent_version: managedRouterTag(connector.id),
        snapshots: chunk,
      },
      now: nowDate,
    });

    totalAccepted += ingestRes.accepted;
    totalIgnoredStale += ingestRes.ignored_stale;
    totalAlertsCreated += ingestRes.alerts_created;
    if (ingestRes.source_switched) anySourceSwitched = true;
  }

  const summary = `Đồng bộ ${totalAccepted} bản ghi tên miền (${totalAlertsCreated} cảnh báo mới)`;

  const updated = await withTransaction(pool, async (client) => {
    const updRes = await client.query(
      `UPDATE platform_connectors
       SET last_synced_at = now(),
           status = CASE WHEN enabled THEN 'active' ELSE 'disabled' END,
           last_error = NULL,
           updated_at = now()
       WHERE id = $1 AND parent_id = $2
       RETURNING id, parent_id, child_id, type, name, enabled, config, secret_encrypted,
                 status, last_tested_at, last_synced_at, last_error, created_at, updated_at`,
      [connector.id, parentId]
    );
    if (updRes.rows[0]) {
      await recordConnectorDelivery(client, {
        connectorId: connector.id,
        parentId,
        direction: 'inbound_sync',
        status: 'success',
        httpStatus: fetched?.http_status ?? 200,
        latencyMs: fetched?.latency_ms ?? 0,
        summary,
        errorMessage: null,
      });
    }
    return updRes.rows[0];
  });

  return {
    accepted: totalAccepted,
    ignored_stale: totalIgnoredStale,
    alerts_created: totalAlertsCreated,
    device_id: deviceId,
    source_switched: anySourceSwitched,
    connector: updated
      ? formatConnectorRow({ ...updated, child_name: connector.child_name }, encryptionKey)
      : null,
  };
}

async function recordSyncFailure(
  pool,
  { connector, parentId, httpStatus, latencyMs, errorMessage, secretsToRedact = [] }
) {
  try {
    await withTransaction(pool, async (client) => {
      const safeErr = sanitizeErrorMessage(errorMessage, secretsToRedact);
      const updRes = await client.query(
        `UPDATE platform_connectors
         SET status = CASE WHEN enabled THEN 'error' ELSE 'disabled' END,
             last_error = CASE WHEN enabled THEN $3 ELSE NULL END,
             updated_at = now()
         WHERE id = $1 AND parent_id = $2
         RETURNING id`,
        [connector.id, parentId, safeErr]
      );
      if (updRes.rows[0]) {
        await recordConnectorDelivery(client, {
          connectorId: connector.id,
          parentId,
          direction: 'inbound_sync',
          status: 'failed',
          httpStatus,
          latencyMs,
          summary: null,
          errorMessage: safeErr,
          secretsToRedact,
        });
      }
    });
  } catch {
    // Best-effort delivery logging on sync failure
  }
}

async function loadCommittedAlertsForDispatch(db, parentId, alerts) {
  const uniqueAlertIds = [
    ...new Set(
      alerts
        .map((a) => a?.id)
        .filter((id) => id !== null && id !== undefined && /^[1-9]\d*$/.test(String(id)))
        .map(String)
    ),
  ];
  if (uniqueAlertIds.length === 0) return [];

  const fetchCommitted = async () => {
    const res = await db.query(
      `SELECT a.id,
              a.parent_id,
              a.child_id,
              a.device_id,
              a.rule_id,
              a.type,
              a.severity,
              a.message,
              a.metadata,
              a.created_at,
              c.display_name AS child_name,
              c.is_demo AS child_is_demo,
              c.timezone AS child_timezone
       FROM alerts a
       JOIN children c ON c.id = a.child_id AND c.parent_id = a.parent_id
       WHERE a.parent_id = $1
         AND a.id = ANY($2::bigint[])
       ORDER BY a.id ASC`,
      [parentId, uniqueAlertIds]
    );
    return res.rows;
  };

  let rows = await fetchCommitted();
  // Brief visibility retry for in-flight COMMIT right after insertAlertsBatch returns;
  // rolled-back transactions remain absent and are never dispatched.
  for (const delayMs of [25, 50]) {
    if (rows.length >= uniqueAlertIds.length) break;
    await new Promise((resolve) => {
      const t = setTimeout(resolve, delayMs);
      t.unref?.();
    });
    rows = await fetchCommitted();
  }

  return rows.filter((row) => row.child_is_demo === false);
}

export async function dispatchAlertsToConnectors(
  db,
  { parentId, alerts, encryptionKey, runtimeOptions = {}, logger = null } = {}
) {
  if (!db || !parentId || !Array.isArray(alerts) || alerts.length === 0 || !encryptionKey) {
    return { dispatched: 0, succeeded: 0, failed: 0 };
  }

  let dispatched = 0;
  let succeeded = 0;
  let failed = 0;

  try {
    const connectorsRes = await db.query(
      `SELECT id, parent_id, child_id, type, name, enabled, config, secret_encrypted, status
       FROM platform_connectors
       WHERE parent_id = $1
         AND enabled = true
         AND type IN ('telegram', 'discord', 'webhook')
       ORDER BY id ASC`,
      [parentId]
    );

    const connectors = connectorsRes.rows.filter((c) => isOutboundConnectorType(c.type));
    if (connectors.length === 0) {
      return { dispatched: 0, succeeded: 0, failed: 0 };
    }

    const parentRes = await db.query('SELECT timezone FROM parents WHERE id = $1', [parentId]);
    const parentTimezone = parentRes.rows[0]?.timezone || 'Asia/Ho_Chi_Minh';

    const committedRows = await loadCommittedAlertsForDispatch(db, parentId, alerts);
    if (committedRows.length === 0) {
      return { dispatched: 0, succeeded: 0, failed: 0 };
    }

    const eligibleAlerts = committedRows.map((row) => ({
      alert: {
        id: String(row.id),
        parent_id: String(row.parent_id),
        child_id: String(row.child_id),
        device_id: row.device_id !== null && row.device_id !== undefined ? String(row.device_id) : null,
        rule_id: row.rule_id !== null && row.rule_id !== undefined ? String(row.rule_id) : null,
        type: row.type,
        severity: row.severity,
        message: row.message,
        metadata: row.metadata || {},
        created_at: row.created_at,
      },
      childName: row.child_name,
      timeZone: row.child_timezone || parentTimezone,
    }));

    for (const connector of connectors) {
      let secret = null;
      let decryptFailed = false;
      if (connector.secret_encrypted) {
        try {
          secret = decryptSecret(connector.secret_encrypted, encryptionKey);
        } catch {
          decryptFailed = true;
        }
      }

      for (const item of eligibleAlerts) {
        const alertChildId =
          item.alert.child_id !== null && item.alert.child_id !== undefined
            ? String(item.alert.child_id)
            : null;
        if (
          connector.child_id !== null &&
          connector.child_id !== undefined &&
          String(connector.child_id) !== alertChildId
        ) {
          continue;
        }

        dispatched += 1;
        let deliveryResult;
        if (decryptFailed) {
          deliveryResult = {
            ok: false,
            http_status: null,
            latency_ms: 0,
            summary: null,
            error_message: 'Không thể giải mã khóa bảo mật của kết nối.',
          };
        } else {
          try {
            deliveryResult = await sendAlertViaDriver(
              connector,
              secret,
              item.alert,
              { childName: item.childName, timeZone: item.timeZone },
              runtimeOptions
            );
          } catch (err) {
            deliveryResult = {
              ok: false,
              http_status: null,
              latency_ms: 0,
              summary: null,
              error_message: sanitizeErrorMessage(
                err?.message || 'Gửi cảnh báo thất bại.',
                secret ? [secret] : []
              ),
            };
          }
        }

        const ok = Boolean(deliveryResult?.ok);
        if (ok) succeeded += 1;
        else failed += 1;

        const secretsToRedact = secret ? [secret] : [];
        const friendlySummary = ok
          ? buildOutboundDeliverySummary({
              alertType: item.alert.type,
              connectorType: connector.type,
              httpStatus: deliveryResult?.http_status ?? null,
            })
          : null;
        const safeErrMsg = ok
          ? null
          : sanitizeErrorMessage(
              deliveryResult?.error_message || 'Gửi cảnh báo thất bại.',
              secretsToRedact
            );

        try {
          await recordConnectorDelivery(db, {
            connectorId: connector.id,
            parentId,
            direction: 'outbound_alert',
            status: ok ? 'success' : 'failed',
            httpStatus: deliveryResult?.http_status ?? null,
            latencyMs: deliveryResult?.latency_ms ?? 0,
            summary: friendlySummary,
            errorMessage: safeErrMsg,
            secretsToRedact,
          });

          await db.query(
            `UPDATE platform_connectors
             SET status = CASE WHEN enabled THEN $3 ELSE 'disabled' END,
                 last_error = CASE WHEN enabled THEN $4 ELSE NULL END,
                 updated_at = now()
             WHERE id = $1 AND parent_id = $2`,
            [connector.id, parentId, ok ? 'active' : 'error', safeErrMsg]
          );
        } catch (dbErr) {
          logger?.error?.({ err: dbErr, connectorId: String(connector.id) }, 'Failed to persist connector delivery');
        }
      }
    }
  } catch (err) {
    logger?.error?.({ err }, 'Alert connector dispatch failed');
  }

  return { dispatched, succeeded, failed };
}
