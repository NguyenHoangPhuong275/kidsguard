import { withTransaction } from '../db.js';
import { REDACTED_MARKER, recordAudit, redactChildAuditLogs } from '../lib/audit.js';
import {
  CHILD_FULL_COLUMNS,
  fetchUsageForChildDates,
  normalizeIds,
  requireOwnedChild,
} from '../lib/db-helpers.js';
import { AppError } from '../lib/errors.js';
import { formatDateInTimeZone, isValidTimeZone } from '../lib/timezone.js';
import { hasNullByte, isValidHttpUrl } from '../lib/validation.js';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function normalizeNullableString(val) {
  if (val === undefined) return undefined;
  if (val === null) return null;
  const trimmed = String(val).trim();
  return trimmed === '' ? null : trimmed;
}

function formatChildRow(row) {
  return normalizeIds(row, ['id', 'parent_id']);
}

export function validateChildInput(input, { isUpdate = false } = {}) {
  const details = [];
  const currentYear = new Date().getUTCFullYear();

  if (!isUpdate || input.display_name !== undefined) {
    const name = typeof input.display_name === 'string' ? input.display_name.trim() : '';
    if (!name || name.length > 80 || hasNullByte(input.display_name)) {
      details.push({ field: 'display_name', message: 'Tên trẻ phải từ 1 đến 80 ký tự hợp lệ.' });
    }
  }

  if (input.google_email !== undefined && input.google_email !== null && input.google_email !== '') {
    if (
      typeof input.google_email !== 'string' ||
      hasNullByte(input.google_email) ||
      !EMAIL_RE.test(input.google_email.trim())
    ) {
      details.push({ field: 'google_email', message: 'Email Google nhận diện không hợp lệ.' });
    }
  }

  if (input.birth_year !== undefined && input.birth_year !== null) {
    if (
      !Number.isInteger(input.birth_year) ||
      input.birth_year < 1990 ||
      input.birth_year > currentYear
    ) {
      details.push({
        field: 'birth_year',
        message: `Năm sinh phải nằm trong khoảng 1990 đến ${currentYear}.`,
      });
    }
  }

  if (input.timezone !== undefined && input.timezone !== null && input.timezone !== '') {
    if (
      typeof input.timezone !== 'string' ||
      hasNullByte(input.timezone) ||
      !isValidTimeZone(input.timezone.trim())
    ) {
      details.push({ field: 'timezone', message: 'Múi giờ IANA không hợp lệ.' });
    }
  }

  if (input.avatar_url !== undefined && input.avatar_url !== null && input.avatar_url !== '') {
    if (
      typeof input.avatar_url !== 'string' ||
      hasNullByte(input.avatar_url) ||
      !isValidHttpUrl(input.avatar_url.trim())
    ) {
      details.push({ field: 'avatar_url', message: 'avatar_url phải là URL http/https hợp lệ.' });
    }
  }

  if (input.primary_source_locked !== undefined && typeof input.primary_source_locked !== 'boolean') {
    details.push({
      field: 'primary_source_locked',
      message: 'Trạng thái khóa nguồn dữ liệu phải là giá trị boolean.',
    });
  }

  if (details.length > 0) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Dữ liệu hồ sơ trẻ không hợp lệ.', details);
  }
}

function mergeChildUpdates(before, input) {
  // Explicit primary_source_locked (e.g., false to unlock auto-switching) takes precedence;
  // otherwise manual primary_source override locks against automatic mock -> agent switching.
  const primarySourceLocked =
    input.primary_source_locked !== undefined
      ? input.primary_source_locked
      : input.primary_source !== undefined
        ? true
        : before.primary_source_locked;

  return {
    display_name:
      input.display_name !== undefined ? input.display_name.trim() : before.display_name,
    google_email:
      input.google_email !== undefined
        ? normalizeNullableString(input.google_email)
        : before.google_email,
    birth_year: input.birth_year !== undefined ? input.birth_year : before.birth_year,
    avatar_url:
      input.avatar_url !== undefined
        ? normalizeNullableString(input.avatar_url)
        : before.avatar_url,
    timezone:
      input.timezone !== undefined
        ? normalizeNullableString(input.timezone)
        : before.timezone,
    primary_source:
      input.primary_source !== undefined ? input.primary_source : before.primary_source,
    primary_source_locked: primarySourceLocked,
    status: input.status !== undefined ? input.status : before.status,
  };
}

export async function listChildren(pool, { parentId, parentTimezone, now = new Date() }) {
  const childrenRes = await pool.query(
    `SELECT c.id, c.parent_id, c.display_name, c.google_email, c.birth_year, c.avatar_url,
            c.timezone, c.primary_source, c.primary_source_locked, c.is_demo, c.status,
            c.created_at, c.updated_at,
            (SELECT COUNT(*)::int FROM devices d WHERE d.child_id = c.id AND d.status = 'active') AS devices_count,
            (SELECT COUNT(*)::int FROM rules r WHERE r.child_id = c.id AND r.enabled = true) AS active_rules_count
     FROM children c
     WHERE c.parent_id = $1
     ORDER BY c.is_demo ASC, c.created_at ASC, c.id ASC`,
    [parentId]
  );
  if (childrenRes.rows.length === 0) return [];

  const todayByChild = childrenRes.rows.map((c) =>
    formatDateInTimeZone(now, c.timezone || parentTimezone)
  );
  const usageRows = await fetchUsageForChildDates(pool, {
    entries: childrenRes.rows.map((child, idx) => ({
      childId: child.id,
      source: child.primary_source,
      date: todayByChild[idx],
    })),
    includePackage: false,
  });

  const usageMap = new Map(
    usageRows.map((row) => [
      `${row.child_id}:${row.source}:${row.date}`,
      { total_seconds: Number(row.total_seconds), total_launches: Number(row.total_launches) },
    ])
  );

  return childrenRes.rows.map((child, idx) => {
    const today = todayByChild[idx];
    const stats = usageMap.get(`${child.id}:${child.primary_source}:${today}`) || {
      total_seconds: 0,
      total_launches: 0,
    };
    return {
      ...formatChildRow(child),
      effective_timezone: child.timezone || parentTimezone,
      today_date: today,
      today_foreground_seconds: stats.total_seconds,
      today_launches: stats.total_launches,
    };
  });
}

export async function getChildDetail(pool, { parentId, childId, parentTimezone, now = new Date() }) {
  const child = await requireOwnedChild(pool, { parentId, childId, preset: 'full' });
  const effectiveTimezone = child.timezone || parentTimezone;
  const today = formatDateInTimeZone(now, effectiveTimezone);

  const detailRes = await pool.query(
    `SELECT
       COALESCE(u.total_seconds, 0)::bigint AS total_seconds,
       COALESCE(u.total_launches, 0)::int AS total_launches,
       (
         SELECT COUNT(*)::int
         FROM alerts
         WHERE parent_id = $4 AND child_id = $1 AND is_read = false
       ) AS unread_count,
       COALESCE(
         (
           SELECT json_agg(
             json_build_object(
               'id', d.id::text,
               'child_id', d.child_id::text,
               'name', d.name,
               'platform', d.platform,
               'os_version', d.os_version,
               'agent_version', d.agent_version,
               'battery_level', d.battery_level,
               'is_charging', d.is_charging,
               'is_demo', d.is_demo,
               'status', d.status,
               'last_seen_at', to_char(d.last_seen_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
               'revoked_at', to_char(d.revoked_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
               'created_at', to_char(d.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
             )
             ORDER BY CASE WHEN d.status = 'active' THEN 0 ELSE 1 END ASC,
                      d.last_seen_at DESC NULLS LAST,
                      d.created_at DESC,
                      d.id DESC
           )
           FROM devices d
           WHERE d.child_id = $1
         ),
         '[]'::json
       ) AS devices,
       COALESCE(
         (
           SELECT json_agg(
             json_build_object(
               'id', r.id::text,
               'child_id', r.child_id::text,
               'type', r.type,
               'target_package', r.target_package,
               'config', r.config,
               'enabled', r.enabled,
               'created_at', to_char(r.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
               'updated_at', to_char(r.updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
             )
             ORDER BY r.created_at ASC, r.id ASC
           )
           FROM rules r
           WHERE r.child_id = $1
         ),
         '[]'::json
       ) AS rules
     FROM (
       SELECT SUM(foreground_seconds) AS total_seconds,
              SUM(launch_count) AS total_launches
       FROM app_usage_daily
       WHERE child_id = $1 AND source = $2 AND date = $3::date
     ) u`,
    [child.id, child.primary_source, today, parentId]
  );

  const detail = detailRes.rows[0];
  return {
    ...formatChildRow(child),
    effective_timezone: effectiveTimezone,
    today_date: today,
    today_foreground_seconds: Number(detail?.total_seconds || 0),
    today_launches: Number(detail?.total_launches || 0),
    unread_alerts_count: Number(detail?.unread_count || 0),
    devices: Array.isArray(detail?.devices) ? detail.devices : [],
    rules: Array.isArray(detail?.rules) ? detail.rules : [],
  };
}

export async function createChild(pool, { parentId, input }) {
  validateChildInput(input, { isUpdate: false });

  const primarySource = input.primary_source || 'mock';

  return withTransaction(pool, async (client) => {
    // New children always start unlocked; only manual PATCH locks primary_source per MVP.md
    const res = await client.query(
      `INSERT INTO children (
         parent_id, display_name, google_email, birth_year, avatar_url,
         timezone, primary_source, primary_source_locked, is_demo, status
       )
       VALUES ($1, $2, $3, $4, $5, $6, $7, false, false, $8)
       RETURNING ${CHILD_FULL_COLUMNS}`,
      [
        parentId,
        input.display_name.trim(),
        normalizeNullableString(input.google_email) ?? null,
        input.birth_year ?? null,
        normalizeNullableString(input.avatar_url) ?? null,
        normalizeNullableString(input.timezone) ?? null,
        primarySource,
        input.status || 'active',
      ]
    );

    const created = res.rows[0];
    await recordAudit(client, {
      parentId,
      childId: created.id,
      targetType: 'child',
      targetId: created.id,
      action: 'child.created',
      before: null,
      after: created,
    });

    return formatChildRow(created);
  });
}

export async function updateChild(pool, { parentId, childId, input }) {
  validateChildInput(input, { isUpdate: true });

  return withTransaction(pool, async (client) => {
    const before = await requireOwnedChild(client, {
      parentId,
      childId,
      preset: 'full',
      forUpdate: true,
    });
    const next = mergeChildUpdates(before, input);

    const updatedRes = await client.query(
      `UPDATE children
       SET display_name = $3,
           google_email = $4,
           birth_year = $5,
           avatar_url = $6,
           timezone = $7,
           primary_source = $8,
           primary_source_locked = $9,
           status = $10,
           updated_at = now()
       WHERE id = $1 AND parent_id = $2
       RETURNING ${CHILD_FULL_COLUMNS}`,
      [
        childId,
        parentId,
        next.display_name,
        next.google_email,
        next.birth_year,
        next.avatar_url,
        next.timezone,
        next.primary_source,
        next.primary_source_locked,
        next.status,
      ]
    );

    const after = updatedRes.rows[0];
    await recordAudit(client, {
      parentId,
      childId: after.id,
      targetType: 'child',
      targetId: after.id,
      action: 'child.updated',
      before,
      after,
    });

    return formatChildRow(after);
  });
}

export async function deleteChild(pool, { parentId, childId }) {
  return withTransaction(pool, async (client) => {
    await requireOwnedChild(client, { parentId, childId, preset: 'id', forUpdate: true });

    await redactChildAuditLogs(client, parentId, childId);
    await recordAudit(client, {
      parentId,
      childId: null,
      targetType: 'child',
      targetId: childId,
      action: 'child.deleted',
      before: REDACTED_MARKER,
      after: null,
    });

    await client.query('DELETE FROM children WHERE id = $1 AND parent_id = $2', [
      childId,
      parentId,
    ]);
  });
}
