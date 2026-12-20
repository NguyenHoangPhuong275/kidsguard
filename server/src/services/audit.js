import { queryPaginatedList } from '../lib/db-helpers.js';

const AUDIT_ID_FIELDS = ['id', 'parent_id', 'child_id'];

export async function listAuditLogs(
  pool,
  { parentId, childId, targetType, page = 1, limit = 20 }
) {
  const extraConditions = [];
  const extraParams = [];

  if (targetType) {
    extraConditions.push((idx) => `a.target_type = $${idx}`);
    extraParams.push(targetType);
  }

  return queryPaginatedList(pool, {
    table: 'audit_logs',
    alias: 'a',
    parentId,
    childId,
    extraConditions,
    extraParams,
    pageColumns: `a.id, a.parent_id, a.child_id, a.target_type, a.target_id,
                  a.action, a.before, a.after, a.created_at`,
    outerColumns: `p.id, p.parent_id, p.child_id, p.target_type, p.target_id,
                   p.action, p.before, p.after, p.created_at`,
    orderBySql: 'a.created_at DESC, a.id DESC',
    outerOrderBySql: 'p.created_at DESC, p.id DESC',
    page,
    limit,
    idFields: AUDIT_ID_FIELDS,
  });
}
