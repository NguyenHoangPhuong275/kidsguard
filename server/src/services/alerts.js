import { normalizeIds, queryPaginatedList } from '../lib/db-helpers.js';
import { AppError } from '../lib/errors.js';

const ALERT_ID_FIELDS = ['id', 'parent_id', 'child_id', 'device_id', 'rule_id'];

export async function listAlerts(pool, { parentId, childId, isRead, page = 1, limit = 20 }) {
  const extraConditions = [];
  const extraParams = [];

  if (isRead === 'true' || isRead === 'false') {
    extraConditions.push((idx) => `a.is_read = $${idx}`);
    extraParams.push(isRead === 'true');
  }

  return queryPaginatedList(pool, {
    table: 'alerts',
    alias: 'a',
    parentId,
    childId,
    extraConditions,
    extraParams,
    pageColumns: `a.id, a.parent_id, a.child_id, a.device_id, a.rule_id,
                  a.type, a.severity, a.message, a.metadata,
                  a.is_read, a.read_at, a.created_at`,
    outerColumns: `p.id, p.parent_id, p.child_id, c.display_name AS child_name,
                   c.is_demo AS child_is_demo, p.device_id, p.rule_id, p.type,
                   p.severity, p.message, p.metadata, p.is_read, p.read_at, p.created_at`,
    outerJoinSql: 'LEFT JOIN children c ON c.id = p.child_id',
    orderBySql: 'a.is_read ASC, a.created_at DESC, a.id DESC',
    outerOrderBySql: 'p.is_read ASC, p.created_at DESC, p.id DESC',
    page,
    limit,
    idFields: ALERT_ID_FIELDS,
  });
}

export async function markAlertRead(pool, { parentId, alertId }) {
  const res = await pool.query(
    `UPDATE alerts
     SET is_read = true,
         read_at = COALESCE(read_at, now())
     WHERE id = $1 AND parent_id = $2
     RETURNING id, parent_id, child_id, device_id, rule_id, type, severity,
               message, metadata, is_read, read_at, created_at`,
    [alertId, parentId]
  );

  const row = res.rows[0];
  if (!row) {
    throw new AppError(404, 'ALERT_NOT_FOUND', 'Không tìm thấy cảnh báo.');
  }

  return normalizeIds(row, ALERT_ID_FIELDS);
}

export async function markAllAlertsRead(pool, { parentId, childId }) {
  if (childId) {
    const res = await pool.query(
      `WITH owned AS (
         SELECT id FROM children WHERE id = $2 AND parent_id = $1
       ),
       upd AS (
         UPDATE alerts
         SET is_read = true, read_at = now()
         WHERE parent_id = $1 AND child_id IN (SELECT id FROM owned) AND is_read = false
         RETURNING id
       )
       SELECT (SELECT COUNT(*)::int FROM owned) AS owned_count,
              (SELECT COUNT(*)::int FROM upd) AS updated_count`,
      [parentId, childId]
    );
    if (res.rows[0]?.owned_count === 0) {
      throw new AppError(404, 'CHILD_NOT_FOUND', 'Không tìm thấy hồ sơ trẻ.');
    }
    return { updated: res.rows[0]?.updated_count ?? 0 };
  }

  const res = await pool.query(
    `UPDATE alerts
     SET is_read = true, read_at = now()
     WHERE parent_id = $1 AND is_read = false`,
    [parentId]
  );
  return { updated: res.rowCount ?? 0 };
}
