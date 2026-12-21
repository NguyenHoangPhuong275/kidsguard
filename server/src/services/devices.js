import crypto from 'node:crypto';
import { withTransaction } from '../db.js';
import { recordAudit } from '../lib/audit.js';
import { generateRandomToken, sha256Hex } from '../lib/crypto.js';
import { normalizeIds, requireOwnedChild } from '../lib/db-helpers.js';
import { AppError } from '../lib/errors.js';
import { hasNullByte } from '../lib/validation.js';
import { REAL_DEVICE_PLATFORMS } from '../schemas/devices.js';

export const PAIRING_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export const PAIRING_CODE_LENGTH = 8;
export const PAIRING_CODE_TTL_SECONDS = 600;
export const ALLOWED_PAIR_PLATFORMS = new Set(REAL_DEVICE_PLATFORMS);

const PAIRING_CODE_CLEAN_RE = /^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{8}$/;
const BEARER_HEADER_RE = /^Bearer\s+([^\s]+)$/i;

const DEVICE_PUBLIC_COLUMNS = `id, child_id, name, platform, os_version, agent_version,
         battery_level, is_charging, is_demo, status, last_seen_at, revoked_at,
         created_at, updated_at`;

const DEVICE_ID_FIELDS = ['id', 'child_id'];

function formatDeviceRow(row) {
  return normalizeIds(row, DEVICE_ID_FIELDS);
}

function toDeviceAuditSnapshot(row) {
  return {
    id: String(row.id),
    child_id: String(row.child_id),
    name: row.name,
    platform: row.platform,
    os_version: row.os_version ?? null,
    agent_version: row.agent_version ?? null,
    status: row.status,
    revoked_at: row.revoked_at ?? null,
  };
}

function normalizeOptionalMetadataString(val, field, maxLen, details) {
  if (val === undefined || val === null) return null;
  if (typeof val !== 'string' || hasNullByte(val)) {
    details.push({ field, message: 'Giá trị chuỗi không hợp lệ.' });
    return null;
  }
  const trimmed = val.trim();
  if (trimmed.length > maxLen) {
    details.push({ field, message: `Độ dài tối đa ${maxLen} ký tự.` });
    return null;
  }
  return trimmed === '' ? null : trimmed;
}

export function generatePairingCode() {
  let raw = '';
  for (let i = 0; i < PAIRING_CODE_LENGTH; i += 1) {
    raw += PAIRING_CODE_ALPHABET[crypto.randomInt(0, PAIRING_CODE_ALPHABET.length)];
  }
  return {
    raw,
    formatted: `${raw.slice(0, 4)}-${raw.slice(4)}`,
  };
}

export function normalizePairingCode(rawInput) {
  if (typeof rawInput !== 'string') return '';
  return rawInput.trim().toUpperCase().replace(/[\s-]+/g, '');
}

export function extractBearerToken(authorizationHeader) {
  if (typeof authorizationHeader !== 'string') return null;
  const trimmed = authorizationHeader.trim();
  const match = BEARER_HEADER_RE.exec(trimmed);
  if (!match) return null;
  const token = match[1];
  if (!token || token.length > 512 || hasNullByte(token)) return null;
  return token;
}

export async function createPairingCode(pool, { parentId, childId }) {
  return withTransaction(pool, async (client) => {
    const child = await requireOwnedChild(client, {
      parentId,
      childId,
      preset: 'full',
      forUpdate: true,
    });

    if (child.is_demo) {
      throw new AppError(
        400,
        'DEMO_CHILD_PAIRING_FORBIDDEN',
        'Không thể tạo mã ghép nối cho hồ sơ mẫu.'
      );
    }

    if (child.status === 'archived') {
      throw new AppError(
        400,
        'ARCHIVED_CHILD_FORBIDDEN',
        'Không thể tạo mã ghép nối cho hồ sơ trẻ đã lưu trữ.'
      );
    }

    await client.query(
      `UPDATE device_pairing_codes
       SET expires_at = now()
       WHERE child_id = $1 AND used_at IS NULL AND expires_at > now()`,
      [child.id]
    );

    const { raw, formatted } = generatePairingCode();
    const codeHash = sha256Hex(raw);

    const insertRes = await client.query(
      `INSERT INTO device_pairing_codes (parent_id, child_id, code_hash, expires_at)
       VALUES ($1, $2, $3, now() + make_interval(secs => $4::int))
       RETURNING id, expires_at`,
      [parentId, child.id, codeHash, PAIRING_CODE_TTL_SECONDS]
    );
    const created = insertRes.rows[0];

    await recordAudit(client, {
      parentId,
      childId: child.id,
      targetType: 'device',
      targetId: created.id,
      action: 'device.pairing_code_created',
      before: null,
      after: {
        pairing_code_id: String(created.id),
        child_id: String(child.id),
        expires_at: created.expires_at,
        ttl_seconds: PAIRING_CODE_TTL_SECONDS,
      },
    });

    return {
      code: formatted,
      child_id: String(child.id),
      expires_at:
        created.expires_at instanceof Date ? created.expires_at.toISOString() : created.expires_at,
      ttl_seconds: PAIRING_CODE_TTL_SECONDS,
    };
  });
}

function validatePairDeviceInput(input) {
  const details = [];

  if (typeof input?.code !== 'string' || hasNullByte(input.code)) {
    details.push({ field: 'code', message: 'Mã ghép nối không hợp lệ.' });
  }

  let deviceName = '';
  if (typeof input?.device_name !== 'string' || hasNullByte(input.device_name)) {
    details.push({ field: 'device_name', message: 'Tên thiết bị không hợp lệ.' });
  } else {
    deviceName = input.device_name.trim();
    if (!deviceName || deviceName.length > 100) {
      details.push({ field: 'device_name', message: 'Tên thiết bị phải từ 1 đến 100 ký tự.' });
    }
  }

  const platform = input?.platform === undefined ? 'android' : input.platform;
  if (typeof platform !== 'string' || hasNullByte(platform) || !ALLOWED_PAIR_PLATFORMS.has(platform)) {
    details.push({ field: 'platform', message: 'Nền tảng thiết bị không hợp lệ.' });
  }

  const osVersion = normalizeOptionalMetadataString(input?.os_version, 'os_version', 60, details);
  const agentVersion = normalizeOptionalMetadataString(
    input?.agent_version,
    'agent_version',
    40,
    details
  );

  if (details.length > 0) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Dữ liệu ghép nối thiết bị không hợp lệ.', details);
  }

  const normalizedCode = normalizePairingCode(input.code);
  if (!PAIRING_CODE_CLEAN_RE.test(normalizedCode)) {
    throw new AppError(400, 'INVALID_PAIRING_CODE', 'Mã ghép nối không hợp lệ hoặc đã hết hạn.', [
      { field: 'code', message: 'Mã ghép nối phải gồm đúng 8 ký tự hợp lệ.' },
    ]);
  }

  return {
    normalizedCode,
    deviceName,
    platform,
    osVersion,
    agentVersion,
  };
}

export async function pairDevice(pool, { input }) {
  const { normalizedCode, deviceName, platform, osVersion, agentVersion } =
    validatePairDeviceInput(input);
  const codeHash = sha256Hex(normalizedCode);

  return withTransaction(pool, async (client) => {
    const codeRes = await client.query(
      `SELECT p.id,
              p.parent_id,
              p.child_id,
              p.expires_at,
              p.used_at,
              (p.expires_at <= now()) AS is_expired,
              c.is_demo AS child_is_demo,
              c.status AS child_status
       FROM device_pairing_codes p
       JOIN children c ON c.id = p.child_id AND c.parent_id = p.parent_id
       WHERE p.code_hash = $1
       FOR UPDATE OF p
       FOR SHARE OF c`,
      [codeHash]
    );

    const pairing = codeRes.rows[0];
    if (!pairing) {
      throw new AppError(400, 'INVALID_PAIRING_CODE', 'Mã ghép nối không hợp lệ hoặc đã hết hạn.');
    }
    if (pairing.used_at !== null) {
      throw new AppError(400, 'PAIRING_CODE_USED', 'Mã ghép nối này đã được sử dụng.');
    }
    if (pairing.is_expired) {
      throw new AppError(400, 'PAIRING_CODE_EXPIRED', 'Mã ghép nối đã hết hạn, vui lòng tạo mã mới.');
    }
    if (pairing.child_is_demo) {
      throw new AppError(
        400,
        'DEMO_CHILD_PAIRING_FORBIDDEN',
        'Không thể ghép nối thiết bị cho hồ sơ mẫu.'
      );
    }
    if (pairing.child_status === 'archived') {
      throw new AppError(
        400,
        'ARCHIVED_CHILD_FORBIDDEN',
        'Không thể ghép nối thiết bị cho hồ sơ trẻ đã lưu trữ.'
      );
    }

    await client.query('UPDATE device_pairing_codes SET used_at = now() WHERE id = $1', [
      pairing.id,
    ]);

    const rawToken = generateRandomToken(32);
    const tokenHash = sha256Hex(rawToken);

    const deviceRes = await client.query(
      `INSERT INTO devices (
         child_id, name, platform, os_version, agent_version,
         agent_token_hash, is_demo, status, last_seen_at
       )
       VALUES ($1, $2, $3, $4, $5, $6, false, 'active', now())
       RETURNING ${DEVICE_PUBLIC_COLUMNS}`,
      [pairing.child_id, deviceName, platform, osVersion, agentVersion, tokenHash]
    );

    const device = deviceRes.rows[0];
    await recordAudit(client, {
      parentId: pairing.parent_id,
      childId: pairing.child_id,
      targetType: 'device',
      targetId: device.id,
      action: 'device.paired',
      before: null,
      after: toDeviceAuditSnapshot(device),
    });

    return {
      device: formatDeviceRow(device),
      agent_token: rawToken,
    };
  });
}

export async function listChildDevices(pool, { parentId, childId }) {
  const res = await pool.query(
    `SELECT c.id AS _child_exists,
            d.id, d.child_id, d.name, d.platform, d.os_version, d.agent_version,
            d.battery_level, d.is_charging, d.is_demo, d.status,
            d.last_seen_at, d.revoked_at, d.created_at, d.updated_at
     FROM children c
     LEFT JOIN devices d ON d.child_id = c.id
     WHERE c.parent_id = $1 AND c.id = $2
     ORDER BY CASE WHEN d.status = 'active' THEN 0 ELSE 1 END ASC,
              d.created_at DESC,
              d.id DESC`,
    [parentId, childId]
  );

  if (res.rows.length === 0) {
    throw new AppError(404, 'CHILD_NOT_FOUND', 'Không tìm thấy hồ sơ trẻ.');
  }

  if (res.rows[0].id === null) {
    return [];
  }

  return res.rows.map(({ _child_exists: _ce, ...row }) => formatDeviceRow(row));
}

export async function revokeDevice(pool, { parentId, deviceId }) {
  return withTransaction(pool, async (client) => {
    const existingRes = await client.query(
      `SELECT d.id, d.child_id, d.name, d.platform, d.os_version, d.agent_version,
              d.battery_level, d.is_charging, d.is_demo, d.status,
              d.last_seen_at, d.revoked_at, d.created_at, d.updated_at
       FROM devices d
       JOIN children c ON c.id = d.child_id
       WHERE d.id = $1 AND c.parent_id = $2
       FOR UPDATE OF d`,
      [deviceId, parentId]
    );

    const existing = existingRes.rows[0];
    if (!existing) {
      throw new AppError(404, 'DEVICE_NOT_FOUND', 'Không tìm thấy thiết bị.');
    }

    if (existing.status === 'revoked') {
      return formatDeviceRow(existing);
    }

    const updatedRes = await client.query(
      `UPDATE devices
       SET status = 'revoked',
           revoked_at = now(),
           agent_token_hash = NULL,
           updated_at = now()
       WHERE id = $1
       RETURNING ${DEVICE_PUBLIC_COLUMNS}`,
      [existing.id]
    );

    const updated = updatedRes.rows[0];
    await recordAudit(client, {
      parentId,
      childId: updated.child_id,
      targetType: 'device',
      targetId: updated.id,
      action: 'device.revoked',
      before: toDeviceAuditSnapshot(existing),
      after: toDeviceAuditSnapshot(updated),
    });

    return formatDeviceRow(updated);
  });
}

export function createAgentAuthGuard({ db }) {
  return async function requireAgentAuth(request) {
    const rawToken = extractBearerToken(request.headers?.authorization);
    if (!rawToken) {
      throw new AppError(
        401,
        'INVALID_AGENT_TOKEN',
        'Token thiết bị không hợp lệ hoặc đã bị thu hồi.'
      );
    }

    const tokenHash = sha256Hex(rawToken);
    const res = await db.query(
      `SELECT d.id AS device_id,
              d.child_id,
              d.name AS device_name,
              d.platform,
              d.os_version,
              d.agent_version,
              c.parent_id,
              c.display_name AS child_display_name,
              c.timezone AS child_timezone,
              c.primary_source,
              c.primary_source_locked,
              c.status AS child_status,
              p.timezone AS parent_timezone
       FROM devices d
       JOIN children c ON c.id = d.child_id
       JOIN parents p ON p.id = c.parent_id
       WHERE d.agent_token_hash = $1
         AND d.status = 'active'
         AND d.is_demo = false
         AND d.platform <> 'mock'
         AND c.is_demo = false
         AND c.status IN ('active', 'paused')`,
      [tokenHash]
    );

    const row = res.rows[0];
    if (!row) {
      throw new AppError(
        401,
        'INVALID_AGENT_TOKEN',
        'Token thiết bị không hợp lệ hoặc đã bị thu hồi.'
      );
    }

    if (row.child_status === 'paused') {
      throw new AppError(403, 'CHILD_PAUSED', 'Hồ sơ trẻ đang tạm dừng theo dõi.');
    }

    request.agentDevice = {
      deviceId: String(row.device_id),
      childId: String(row.child_id),
      parentId: String(row.parent_id),
      deviceName: row.device_name,
      platform: row.platform,
      osVersion: row.os_version,
      agentVersion: row.agent_version,
      childDisplayName: row.child_display_name,
      childTimezone: row.child_timezone,
      parentTimezone: row.parent_timezone,
      effectiveTimezone: row.child_timezone || row.parent_timezone,
      primarySource: row.primary_source,
      primarySourceLocked: Boolean(row.primary_source_locked),
      childStatus: row.child_status,
    };
  };
}
