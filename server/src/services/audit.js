import {
  buildPagination,
  getPaginationOffset,
  normalizeIds,
  requireOwnedChild,
} from '../lib/db-helpers.js';

const AUDIT_ID_FIELDS = ['id', 'parent_id', 'child_id'];

export async function listAuditLogs(
  pool,
  { parentId, childId, targetType, page = 1, limit = 20 }
) {
  const conditions = ['parent_id = $1'];
  const params = [parentId];

  if (childId) {
    await requireOwnedChild(pool, { parentId, childId, preset: 'id' });
    params.push(childId);
    conditions.push(`child_id = $${params.length}`);
  }

  if (targetType) {
    params.push(targetType);
    conditions.push(`target_type = $${params.length}`);
  }

  const whereSql = conditions.join(' AND ');
  const offset = getPaginationOffset(page, limit);

  const rowsRes = await pool.query(
    `SELECT id, parent_id, child_id, target_type, target_id, action, before, after, created_at,
            COUNT(*) OVER()::int AS total_count
     FROM audit_logs
     WHERE ${whereSql}
     ORDER BY created_at DESC, id DESC
     LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
    [...params, limit, offset]
  );

  let total;
  if (rowsRes.rows.length > 0) {
    total = rowsRes.rows[0].total_count;
  } else if (page > 1) {
    const countRes = await pool.query(
      `SELECT COUNT(*)::int AS total FROM audit_logs WHERE ${whereSql}`,
      params
    );
    total = countRes.rows[0]?.total ?? 0;
  } else {
    total = 0;
  }

  return {
    data: rowsRes.rows.map(({ total_count: _totalCount, ...row }) =>
      normalizeIds(row, AUDIT_ID_FIELDS)
    ),
    pagination: buildPagination({ page, limit, total }),
  };
}
