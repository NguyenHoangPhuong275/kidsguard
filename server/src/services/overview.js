import { fetchUsageForChildDates, normalizeIds } from '../lib/db-helpers.js';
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

  const [childrenRes, unreadByChildRes, recentAlertsRes] = await Promise.all([
    pool.query(
      `SELECT c.id, c.display_name, c.google_email, c.birth_year, c.avatar_url, c.timezone,
              c.primary_source, c.primary_source_locked, c.is_demo, c.status,
              r.config AS daily_limit_config
       FROM children c
       LEFT JOIN rules r
         ON r.child_id = c.id AND r.type = 'daily_limit' AND r.enabled = true
       WHERE c.parent_id = $1 AND c.status <> 'archived'
       ORDER BY c.is_demo ASC, c.created_at ASC, c.id ASC`,
      [parentId]
    ),
    pool.query(
      `SELECT child_id, COUNT(*)::int AS unread_count
       FROM alerts
       WHERE parent_id = $1 AND is_read = false
       GROUP BY child_id`,
      [parentId]
    ),
    pool.query(
      `SELECT a.id, a.child_id, c.display_name AS child_name, c.is_demo AS child_is_demo,
              a.type, a.severity, a.message, a.is_read, a.created_at
       FROM alerts a
       JOIN children c ON c.id = a.child_id
       WHERE a.parent_id = $1
       ORDER BY a.is_read ASC, a.created_at DESC, a.id DESC
       LIMIT $2`,
      [parentId, RECENT_ALERTS_LIMIT]
    ),
  ]);

  const childContext = childrenRes.rows.map((child) => {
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

  const { map: unreadMap, total: totalUnreadAlerts } = indexUnreadCounts(unreadByChildRes.rows);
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
    recent_alerts: recentAlertsRes.rows.map((a) => normalizeIds(a, ['id', 'child_id'])),
  };
}
