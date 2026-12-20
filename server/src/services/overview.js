import { fetchUsageForChildDates } from '../lib/db-helpers.js';
import { formatDateInTimeZone, getIsoWeekdayForDateString } from '../lib/timezone.js';

const RECENT_ALERTS_LIMIT = 10;

function aggregateGroupSummary(items) {
  let totalForegroundSeconds = 0;
  let totalLaunches = 0;
  let overLimitCount = 0;

  for (const item of items) {
    totalForegroundSeconds += item.today_foreground_seconds;
    totalLaunches += item.today_launches;
    if (
      item.daily_limit_minutes !== null &&
      item.today_foreground_seconds > item.daily_limit_minutes * 60
    ) {
      overLimitCount += 1;
    }
  }

  return {
    children_count: items.length,
    total_foreground_seconds: totalForegroundSeconds,
    total_launches: totalLaunches,
    over_limit_count: overLimitCount,
  };
}

function indexUnreadCounts(rows) {
  const map = new Map();
  let total = 0;
  for (const row of rows) {
    const count = Number(row.unread_count || 0);
    map.set(String(row.child_id), count);
    total += count;
  }
  return { map, total };
}

function indexUsageByChildDate(rows) {
  const map = new Map();
  for (const row of rows) {
    const key = `${row.child_id}:${row.source}:${row.date}`;
    const list = map.get(key) || [];
    list.push({
      package_name: row.package_name,
      app_name: row.app_name,
      foreground_seconds: Number(row.foreground_seconds),
      launch_count: Number(row.launch_count),
    });
    map.set(key, list);
  }
  return map;
}

function resolveDailyLimitForDate(limitConfig, dateStr) {
  const minutes = limitConfig?.minutes ?? null;
  if (minutes === null) return null;
  const days = Array.isArray(limitConfig.days) ? limitConfig.days : [];
  const isoWeekday = getIsoWeekdayForDateString(dateStr);
  return days.includes(isoWeekday) ? minutes : null;
}

function buildChildOverviewEntry({ child, childToday, effectiveTz, usageRows, unreadCount }) {
  let totalSeconds = 0;
  let totalLaunches = 0;
  let topApp = null;

  for (const row of usageRows) {
    totalSeconds += row.foreground_seconds;
    totalLaunches += row.launch_count;
    if (
      !topApp ||
      row.foreground_seconds > topApp.foreground_seconds ||
      (row.foreground_seconds === topApp.foreground_seconds &&
        row.package_name < topApp.package_name)
    ) {
      topApp = row;
    }
  }

  return {
    id: String(child.id),
    display_name: child.display_name,
    google_email: child.google_email,
    birth_year: child.birth_year,
    avatar_url: child.avatar_url,
    timezone: effectiveTz,
    primary_source: child.primary_source,
    primary_source_locked: child.primary_source_locked,
    is_demo: Boolean(child.is_demo),
    status: child.status,
    today_date: childToday,
    today_foreground_seconds: totalSeconds,
    today_launches: totalLaunches,
    daily_limit_minutes: resolveDailyLimitForDate(child.daily_limit_config, childToday),
    top_app: topApp,
    unread_alerts_count: unreadCount,
  };
}

export async function getOverview(pool, { parentId, parentTimezone, now = new Date() }) {
  const parentToday = formatDateInTimeZone(now, parentTimezone);

  const wave1Res = await pool.query(
    `WITH child_rows AS (
       SELECT c.id::text AS id,
              c.display_name,
              c.google_email,
              c.birth_year,
              c.avatar_url,
              c.timezone,
              c.primary_source,
              c.primary_source_locked,
              c.is_demo,
              c.status,
              r.config AS daily_limit_config,
              c.created_at AS _created_at,
              c.id AS _id
       FROM children c
       LEFT JOIN rules r
         ON r.child_id = c.id AND r.type = 'daily_limit' AND r.enabled = true
       WHERE c.parent_id = $1 AND c.status <> 'archived'
     ),
     unread_rows AS (
       SELECT child_id::text AS child_id,
              COUNT(*)::int AS unread_count
       FROM alerts
       WHERE parent_id = $1 AND is_read = false
       GROUP BY child_id
     ),
     recent_alert_ids AS (
       SELECT a.id, a.child_id, a.type, a.severity, a.message, a.is_read, a.created_at
       FROM alerts a
       WHERE a.parent_id = $1
       ORDER BY a.is_read ASC, a.created_at DESC, a.id DESC
       LIMIT $2
     ),
     recent_rows AS (
       SELECT a.id::text AS id,
              a.child_id::text AS child_id,
              c.display_name AS child_name,
              c.is_demo AS child_is_demo,
              a.type,
              a.severity,
              a.message,
              a.is_read,
              to_char(a.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS created_at,
              a.created_at AS _created_at,
              a.id AS _id
       FROM recent_alert_ids a
       JOIN children c ON c.id = a.child_id
     )
     SELECT
       COALESCE(
         (SELECT json_agg(
            json_build_object(
              'id', id,
              'display_name', display_name,
              'google_email', google_email,
              'birth_year', birth_year,
              'avatar_url', avatar_url,
              'timezone', timezone,
              'primary_source', primary_source,
              'primary_source_locked', primary_source_locked,
              'is_demo', is_demo,
              'status', status,
              'daily_limit_config', daily_limit_config
            )
            ORDER BY is_demo ASC, _created_at ASC, _id ASC
          ) FROM child_rows),
         '[]'::json
       ) AS children,
       COALESCE(
         (SELECT json_agg(
            json_build_object('child_id', child_id, 'unread_count', unread_count)
          ) FROM unread_rows),
         '[]'::json
       ) AS unread_by_child,
       COALESCE(
         (SELECT json_agg(
            json_build_object(
              'id', id,
              'child_id', child_id,
              'child_name', child_name,
              'child_is_demo', child_is_demo,
              'type', type,
              'severity', severity,
              'message', message,
              'is_read', is_read,
              'created_at', created_at
            )
            ORDER BY is_read ASC, _created_at DESC, _id DESC
          ) FROM recent_rows),
         '[]'::json
       ) AS recent_alerts`,
    [parentId, RECENT_ALERTS_LIMIT]
  );

  const wave1 = wave1Res.rows[0] || {};
  const childRows = Array.isArray(wave1.children) ? wave1.children : [];
  const unreadRows = Array.isArray(wave1.unread_by_child) ? wave1.unread_by_child : [];
  const recentAlerts = Array.isArray(wave1.recent_alerts) ? wave1.recent_alerts : [];

  const childContext = childRows.map((child) => {
    const effectiveTz = child.timezone || parentTimezone;
    return { child, effectiveTz, childToday: formatDateInTimeZone(now, effectiveTz) };
  });

  const usageRows = await fetchUsageForChildDates(pool, {
    entries: childContext.map(({ child, childToday }) => ({
      childId: child.id,
      source: child.primary_source,
      date: childToday,
    })),
    includePackage: true,
  });

  const { map: unreadMap, total: totalUnreadAlerts } = indexUnreadCounts(unreadRows);
  const usageMap = indexUsageByChildDate(usageRows);

  const realChildren = [];
  const demoChildren = [];

  for (const { child, effectiveTz, childToday } of childContext) {
    const childId = String(child.id);
    const entry = buildChildOverviewEntry({
      child,
      childToday,
      effectiveTz,
      usageRows: usageMap.get(`${childId}:${child.primary_source}:${childToday}`) || [],
      unreadCount: unreadMap.get(childId) ?? 0,
    });
    if (entry.is_demo) demoChildren.push(entry);
    else realChildren.push(entry);
  }

  // Strictly separate real vs demo totals — never sum demo data into real children's overview
  return {
    date: parentToday,
    timezone: parentTimezone,
    real_summary: aggregateGroupSummary(realChildren),
    demo_summary: aggregateGroupSummary(demoChildren),
    real_children: realChildren,
    demo_children: demoChildren,
    unread_alerts_count: totalUnreadAlerts,
    recent_alerts: recentAlerts,
  };
}
