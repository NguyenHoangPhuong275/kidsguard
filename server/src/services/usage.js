import { requireOwnedChild } from '../lib/db-helpers.js';
import { AppError } from '../lib/errors.js';
import {
  buildDateSeries,
  diffDaysInclusive,
  formatDateInTimeZone,
  isValidDateString,
  shiftDateString,
} from '../lib/timezone.js';

const MAX_RANGE_DAYS = 90;
const MIN_USAGE_DATE = '2000-01-01';
const TOP_APPS_LIMIT = 10;

export function resolveUsageDateRange({ days, from, to, timeZone, now = new Date() }) {
  const today = formatDateInTimeZone(now, timeZone);

  if (days !== undefined && (from !== undefined || to !== undefined)) {
    throw new AppError(
      400,
      'VALIDATION_ERROR',
      'Không thể truyền đồng thời tham số days cùng với from/to.'
    );
  }

  if (from !== undefined || to !== undefined) {
    if (!from || !to) {
      throw new AppError(
        400,
        'VALIDATION_ERROR',
        'Cần truyền đủ cả hai tham số from và to (YYYY-MM-DD).'
      );
    }
    if (!isValidDateString(from) || !isValidDateString(to)) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Ngày from/to không hợp lệ.');
    }
    if (from > to) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Ngày from không được lớn hơn ngày to.');
    }
    const maxDate = shiftDateString(today, 1);
    if (from < MIN_USAGE_DATE || to > maxDate) {
      throw new AppError(
        400,
        'VALIDATION_ERROR',
        `Khoảng ngày phải nằm trong ${MIN_USAGE_DATE} đến ${maxDate}.`
      );
    }
    const span = diffDaysInclusive(from, to);
    if (span > MAX_RANGE_DAYS) {
      throw new AppError(400, 'VALIDATION_ERROR', `Khoảng truy vấn tối đa ${MAX_RANGE_DAYS} ngày.`);
    }
    return { from, to, days: span };
  }

  const effectiveDays = days ?? 14;
  return {
    from: shiftDateString(today, -(effectiveDays - 1)),
    to: today,
    days: effectiveDays,
  };
}

function buildDailySeries(from, to, rows) {
  const byDate = new Map(
    rows.map((r) => [
      r.date,
      { foreground_seconds: Number(r.foreground_seconds), launch_count: Number(r.launch_count) },
    ])
  );

  return buildDateSeries(from, to).map((dateStr) => {
    const entry = byDate.get(dateStr) || { foreground_seconds: 0, launch_count: 0 };
    return {
      date: dateStr,
      foreground_seconds: entry.foreground_seconds,
      launch_count: entry.launch_count,
    };
  });
}

function computeUsageSummary(series) {
  let totalSeconds = 0;
  let activeDays = 0;
  let peak = { date: null, foreground_seconds: 0 };

  for (const item of series) {
    totalSeconds += item.foreground_seconds;
    if (item.foreground_seconds > 0) activeDays += 1;
    if (item.foreground_seconds > peak.foreground_seconds) {
      peak = { date: item.date, foreground_seconds: item.foreground_seconds };
    }
  }

  return {
    total_foreground_seconds: totalSeconds,
    average_foreground_seconds: series.length > 0 ? Math.round(totalSeconds / series.length) : 0,
    active_days: activeDays,
    peak_date: peak.foreground_seconds > 0 ? peak.date : null,
    peak_foreground_seconds: peak.foreground_seconds,
  };
}

export async function getChildUsage(
  pool,
  { parentId, childId, parentTimezone, days, from, to, source }
) {
  const childRes = await pool.query(
    `SELECT c.id, c.parent_id, c.display_name, c.timezone, c.primary_source, c.status,
            r.config AS daily_limit_config
     FROM children c
     LEFT JOIN rules r
       ON r.child_id = c.id AND r.type = 'daily_limit' AND r.enabled = true
     WHERE c.id = $1 AND c.parent_id = $2`,
    [childId, parentId]
  );
  const child = childRes.rows[0];
  if (!child) {
    throw new AppError(404, 'CHILD_NOT_FOUND', 'Không tìm thấy hồ sơ trẻ.');
  }

  const effectiveTimezone = child.timezone || parentTimezone;
  const effectiveSource = source || child.primary_source;
  const range = resolveUsageDateRange({ days, from, to, timeZone: effectiveTimezone });

  const usageRes = await pool.query(
    `WITH scoped AS (
       SELECT date, package_name, app_name, foreground_seconds, launch_count
       FROM app_usage_daily
       WHERE child_id = $1 AND source = $2 AND date >= $3::date AND date <= $4::date
     ),
     daily AS (
       SELECT date::text AS date,
              COALESCE(SUM(foreground_seconds), 0)::bigint AS foreground_seconds,
              COALESCE(SUM(launch_count), 0)::int AS launch_count
       FROM scoped
       GROUP BY date
       ORDER BY date ASC
     ),
     top_apps AS (
       SELECT package_name,
              MAX(app_name) AS app_name,
              COALESCE(SUM(foreground_seconds), 0)::bigint AS foreground_seconds,
              COALESCE(SUM(launch_count), 0)::int AS launch_count
       FROM scoped
       GROUP BY package_name
       ORDER BY foreground_seconds DESC, package_name ASC
       LIMIT $5
     )
     SELECT
       COALESCE((SELECT json_agg(daily ORDER BY date ASC) FROM daily), '[]'::json) AS daily,
       COALESCE(
         (SELECT json_agg(top_apps ORDER BY foreground_seconds DESC, package_name ASC) FROM top_apps),
         '[]'::json
       ) AS top_apps`,
    [child.id, effectiveSource, range.from, range.to, TOP_APPS_LIMIT]
  );

  const dailyRows = usageRes.rows[0]?.daily || [];
  const topAppsRows = usageRes.rows[0]?.top_apps || [];
  const daily = buildDailySeries(range.from, range.to, dailyRows);
  const limitConfig = child.daily_limit_config || null;

  return {
    child_id: String(child.id),
    source: effectiveSource,
    primary_source: child.primary_source,
    timezone: effectiveTimezone,
    from: range.from,
    to: range.to,
    days: range.days,
    daily_limit_minutes: limitConfig?.minutes ?? null,
    daily_limit_days: Array.isArray(limitConfig?.days) ? limitConfig.days : null,
    summary: computeUsageSummary(daily),
    daily,
    top_apps: topAppsRows.map((r) => ({
      package_name: r.package_name,
      app_name: r.app_name,
      foreground_seconds: Number(r.foreground_seconds),
      launch_count: Number(r.launch_count),
    })),
  };
}

export async function getChildAppsByDate(
  pool,
  { parentId, childId, parentTimezone, date, source }
) {
  const child = await requireOwnedChild(pool, { parentId, childId, preset: 'summary' });
  const effectiveTimezone = child.timezone || parentTimezone;
  const targetDate = date || formatDateInTimeZone(new Date(), effectiveTimezone);
  if (!isValidDateString(targetDate)) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Tham số date phải đúng định dạng YYYY-MM-DD.');
  }

  const effectiveSource = source || child.primary_source;

  const appsRes = await pool.query(
    `WITH usage_by_pkg AS (
       SELECT package_name,
              MAX(app_name) AS app_name,
              COALESCE(SUM(foreground_seconds), 0)::bigint AS foreground_seconds,
              COALESCE(SUM(launch_count), 0)::int AS launch_count
       FROM app_usage_daily
       WHERE child_id = $1 AND source = $2 AND date = $3::date
       GROUP BY package_name
     ),
     rules_by_pkg AS (
       SELECT target_package,
              bool_or(type = 'app_block') AS is_watched,
              MAX(CASE WHEN type = 'app_limit' THEN (config->>'minutes')::int END) AS limit_minutes
       FROM rules
       WHERE child_id = $1 AND enabled = true AND type IN ('app_block', 'app_limit')
       GROUP BY target_package
     )
     SELECT u.package_name,
            u.app_name,
            u.foreground_seconds,
            u.launch_count,
            COALESCE(r.is_watched, false) AS is_watched,
            r.limit_minutes
     FROM usage_by_pkg u
     LEFT JOIN rules_by_pkg r ON r.target_package = u.package_name
     ORDER BY u.foreground_seconds DESC, u.package_name ASC`,
    [child.id, effectiveSource, targetDate]
  );

  const totalSeconds = appsRes.rows.reduce((sum, r) => sum + Number(r.foreground_seconds), 0);

  return {
    child_id: String(child.id),
    date: targetDate,
    source: effectiveSource,
    timezone: effectiveTimezone,
    total_foreground_seconds: totalSeconds,
    apps: appsRes.rows.map((r) => {
      const secs = Number(r.foreground_seconds);
      return {
        package_name: r.package_name,
        app_name: r.app_name,
        foreground_seconds: secs,
        launch_count: Number(r.launch_count),
        share_percent: totalSeconds > 0 ? Math.round((secs / totalSeconds) * 1000) / 10 : 0,
        is_watched: Boolean(r.is_watched),
        limit_minutes:
          r.limit_minutes !== null && r.limit_minutes !== undefined
            ? Number(r.limit_minutes)
            : null,
      };
    }),
  };
}
