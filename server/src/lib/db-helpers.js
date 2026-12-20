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
  const columns = CHILD_COLUMN_PRESETS[preset];
  if (!columns) {
    throw new Error(`Unknown child column preset: ${preset}`);
  }
  const lockSql = forUpdate ? ' FOR UPDATE' : '';
  const res = await dbClient.query(
    `SELECT ${columns} FROM children WHERE id = $1 AND parent_id = $2${lockSql}`,
    [childId, parentId]
  );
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
     FROM unnest($1::bigint[], $2::text[], $3::date[]) AS t(child_id, source, target_date)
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
