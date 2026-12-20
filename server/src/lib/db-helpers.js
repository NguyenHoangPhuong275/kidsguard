import { AppError } from './errors.js';

export const CHILD_FULL_COLUMNS = `id, parent_id, display_name, google_email, birth_year, avatar_url,
         timezone, primary_source, primary_source_locked, is_demo, status,
         created_at, updated_at`;

const CHILD_COLUMN_PRESETS = Object.freeze({
  id: 'id',
  summary: 'id, parent_id, display_name, timezone, primary_source, status',
  full: CHILD_FULL_COLUMNS,
});

/**
 * Verifies that `childId` belongs to `parentId`; throws 404 (anti-IDOR) otherwise.
 */
export async function requireOwnedChild(
  dbClient,
  { parentId, childId, preset = 'id', forUpdate = false }
) {
  let res;
  if (preset === 'usage') {
    const lockSql = forUpdate ? ' FOR UPDATE OF c' : '';
    res = await dbClient.query(
      `SELECT c.id, c.parent_id, c.display_name, c.timezone, c.primary_source, c.status,
              r.config AS daily_limit_config
       FROM children c
       LEFT JOIN rules r
         ON r.child_id = c.id AND r.type = 'daily_limit' AND r.enabled = true
       WHERE c.id = $1 AND c.parent_id = $2${lockSql}`,
      [childId, parentId]
    );
  } else {
    const columns = CHILD_COLUMN_PRESETS[preset];
    if (!columns) {
      throw new Error(`Unknown child column preset: ${preset}`);
    }
    const lockSql = forUpdate ? ' FOR UPDATE' : '';
    res = await dbClient.query(
      `SELECT ${columns} FROM children WHERE id = $1 AND parent_id = $2${lockSql}`,
      [childId, parentId]
    );
  }
  const child = res.rows[0];
  if (!child) {
    throw new AppError(404, 'CHILD_NOT_FOUND', 'Không tìm thấy hồ sơ trẻ.');
  }
  return child;
}

export function normalizeIds(row, idFields) {
  if (!row) return row;
  const copy = { ...row };
  for (const field of idFields) {
    if (copy[field] !== undefined && copy[field] !== null) {
      copy[field] = String(copy[field]);
    }
  }
  return copy;
}

export function getPaginationOffset(page, limit) {
  return (page - 1) * limit;
}

export function buildPagination({ page, limit, total }) {
  const safeTotal = Number(total) || 0;
  return {
    page,
    limit,
    total: safeTotal,
    pages: safeTotal === 0 ? 0 : Math.ceil(safeTotal / limit),
  };
}

/**
 * Single-query paginated list with optional anti-IDOR child ownership check,
 * Index-Only count CTE, and late join on at most `limit` rows (zero extra
 * round-trip on empty pages where page > 1).
 */
export async function queryPaginatedList(
  pool,
  {
    table,
    alias = 'a',
    parentId,
    childId,
    extraConditions = [],
    extraParams = [],
    pageColumns,
    outerColumns,
    outerJoinSql = '',
    orderBySql,
    outerOrderBySql,
    page = 1,
    limit = 20,
    idFields = ['id'],
  }
) {
  const params = [parentId];
  const conditions = [`${alias}.parent_id = $1`];
  let ownedCteSql = 'SELECT true AS ok';

  if (childId) {
    params.push(childId);
    const childParamIdx = params.length;
    ownedCteSql = `SELECT EXISTS(SELECT 1 FROM children WHERE id = $${childParamIdx} AND parent_id = $1) AS ok`;
    conditions.push(`${alias}.child_id = $${childParamIdx}`);
  }

  for (let i = 0; i < extraConditions.length; i += 1) {
    params.push(extraParams[i]);
    conditions.push(extraConditions[i](params.length));
  }

  const whereSql = conditions.join(' AND ');
  const offset = getPaginationOffset(page, limit);
  const limitParamIdx = params.length + 1;
  const offsetParamIdx = params.length + 2;

  const res = await pool.query(
    `WITH owned AS (
       ${ownedCteSql}
     ),
     total AS (
       SELECT COUNT(*)::int AS total_count
       FROM ${table} ${alias}
       WHERE ${whereSql}
     ),
     page_rows AS (
       SELECT ${pageColumns}
       FROM ${table} ${alias}
       WHERE ${whereSql}
       ORDER BY ${orderBySql}
       LIMIT $${limitParamIdx} OFFSET $${offsetParamIdx}
     )
     SELECT o.ok AS _child_owned,
            t.total_count AS _total_count,
            ${outerColumns}
     FROM owned o
     CROSS JOIN total t
     LEFT JOIN page_rows p ON true
     ${outerJoinSql}
     ORDER BY ${outerOrderBySql}`,
    [...params, limit, offset]
  );

  const firstRow = res.rows[0];
  if (childId && !firstRow?._child_owned) {
    throw new AppError(404, 'CHILD_NOT_FOUND', 'Không tìm thấy hồ sơ trẻ.');
  }

  const total = firstRow?._total_count ?? 0;
  const data = [];
  for (const row of res.rows) {
    if (row.id === null || row.id === undefined) continue;
    const { _child_owned: _co, _total_count: _tc, ...record } = row;
    data.push(normalizeIds(record, idFields));
  }

  return {
    data,
    pagination: buildPagination({ page, limit, total }),
  };
}

/**
 * Queries app_usage_daily strictly for the exact paired per-child
 * (childId, source, date) tuples (never mixing sources or over-fetching across timezones).
 */
export async function fetchUsageForChildDates(pool, { entries = [], includePackage = false }) {
  if (entries.length === 0) return [];

  const childIds = new Array(entries.length);
  const sources = new Array(entries.length);
  const dates = new Array(entries.length);
  for (let i = 0; i < entries.length; i += 1) {
    childIds[i] = entries[i].childId;
    sources[i] = entries[i].source;
    dates[i] = entries[i].date;
  }

  const metricSelect = includePackage
    ? `u.package_name,
       MAX(u.app_name) AS app_name,
       COALESCE(SUM(u.foreground_seconds), 0)::bigint AS foreground_seconds,
       COALESCE(SUM(u.launch_count), 0)::int AS launch_count`
    : `COALESCE(SUM(u.foreground_seconds), 0)::bigint AS total_seconds,
       COALESCE(SUM(u.launch_count), 0)::int AS total_launches`;
  const groupBy = includePackage
    ? 'u.child_id, u.source, u.date, u.package_name'
    : 'u.child_id, u.source, u.date';
  const orderBy = includePackage
    ? 'ORDER BY u.child_id, foreground_seconds DESC, u.package_name ASC'
    : '';

  const res = await pool.query(
    `SELECT u.child_id,
            u.source,
            u.date::text AS date,
            ${metricSelect}
     FROM (
       SELECT DISTINCT child_id, source, target_date
       FROM unnest($1::bigint[], $2::text[], $3::date[]) AS raw(child_id, source, target_date)
     ) AS t
     JOIN app_usage_daily u
       ON u.child_id = t.child_id
      AND u.source = t.source
      AND u.date = t.target_date
     GROUP BY ${groupBy}
     ${orderBy}`,
    [childIds, sources, dates]
  );
  return res.rows;
}
