import { getIsoWeekdayForDateString } from '../lib/timezone.js';

const poolAlertDispatchers = new WeakMap();
const activeAlertDispatchers = [];

export function registerAlertDispatcher(pool, dispatcherFn) {
  if (typeof dispatcherFn !== 'function') {
    return () => {};
  }
  const entry = { pool: pool || null, dispatch: dispatcherFn };
  if (pool && typeof pool === 'object') {
    poolAlertDispatchers.set(pool, dispatcherFn);
  }
  activeAlertDispatchers.push(entry);

  return () => {
    if (pool && typeof pool === 'object' && poolAlertDispatchers.get(pool) === dispatcherFn) {
      poolAlertDispatchers.delete(pool);
    }
    const idx = activeAlertDispatchers.indexOf(entry);
    if (idx !== -1) {
      activeAlertDispatchers.splice(idx, 1);
    }
  };
}

function resolveAlertDispatcher(dbClient) {
  if (dbClient && typeof dbClient === 'object') {
    const direct = poolAlertDispatchers.get(dbClient);
    if (direct) return direct;
  }
  if (activeAlertDispatchers.length > 0) {
    return activeAlertDispatchers[activeAlertDispatchers.length - 1].dispatch;
  }
  return null;
}

function formatDurationLabel(seconds) {
  const safe = Math.max(0, Math.round(Number(seconds) || 0));
  if (safe > 0 && safe < 60) return '< 1 phút';
  const mins = Math.floor(safe / 60);
  if (mins >= 60) {
    const h = Math.floor(mins / 60);
    const m = mins % 60;
    return m > 0 ? `${h} giờ ${m} phút` : `${h} giờ`;
  }
  return `${mins} phút`;
}

function buildRuleDedupeKey(alertType, childId, ruleId, dateStr) {
  return `${alertType}:${childId}:${ruleId}:${dateStr}`;
}

function resolveSingleDeviceId(deviceSet) {
  return deviceSet.size === 1 ? [...deviceSet][0] : null;
}

function aggregateUsageRows(usageRows) {
  let totalSeconds = 0;
  const activeDeviceIds = new Set();
  const byPackage = new Map();

  for (const row of usageRows) {
    const secs = Number(row.foreground_seconds) || 0;
    totalSeconds += secs;
    const devId =
      secs > 0 && row.device_id !== undefined && row.device_id !== null
        ? String(row.device_id)
        : null;
    if (devId) activeDeviceIds.add(devId);

    const existing = byPackage.get(row.package_name);
    if (!existing) {
      const devices = new Set();
      if (devId) devices.add(devId);
      byPackage.set(row.package_name, {
        package_name: row.package_name,
        app_name: row.app_name || row.package_name,
        foreground_seconds: secs,
        devices,
      });
    } else {
      existing.foreground_seconds += secs;
      if (devId) existing.devices.add(devId);
    }
  }

  return {
    totalSeconds,
    attributedDeviceId: resolveSingleDeviceId(activeDeviceIds),
    byPackage,
  };
}

function buildAlertCandidate({ child, rule, deviceId, type, severity, message, metadata, date }) {
  return {
    parent_id: String(child.parent_id),
    child_id: String(child.id),
    device_id: deviceId,
    rule_id: String(rule.id),
    type,
    severity,
    message,
    metadata,
    dedupe_key: buildRuleDedupeKey(type, child.id, rule.id, date),
  };
}

const RULE_EVALUATORS = Object.freeze({
  daily_limit: ({ child, rule, stats, date, isoWeekday }) => {
    const days = Array.isArray(rule.config?.days) ? rule.config.days : [];
    const limitMinutes = Number(rule.config?.minutes);
    if (!days.includes(isoWeekday) || !Number.isFinite(limitMinutes) || limitMinutes <= 0) {
      return null;
    }
    if (stats.totalSeconds <= limitMinutes * 60) return null;

    return buildAlertCandidate({
      child,
      rule,
      deviceId: stats.attributedDeviceId,
      type: 'daily_limit_exceeded',
      severity: 'warning',
      message: `${child.display_name} đã dùng ${formatDurationLabel(stats.totalSeconds)} trong ngày ${date}, vượt giới hạn ${limitMinutes} phút.`,
      metadata: { date, used_seconds: stats.totalSeconds, limit_minutes: limitMinutes },
      date,
    });
  },

  app_limit: ({ child, rule, stats, date }) => {
    const usage = stats.byPackage.get(rule.target_package);
    const limitMinutes = Number(rule.config?.minutes);
    if (!usage || !Number.isFinite(limitMinutes) || limitMinutes <= 0) return null;
    if (usage.foreground_seconds <= limitMinutes * 60) return null;

    return buildAlertCandidate({
      child,
      rule,
      deviceId: resolveSingleDeviceId(usage.devices),
      type: 'app_limit_exceeded',
      severity: 'warning',
      message: `${child.display_name} đã dùng ${usage.app_name} (${formatDurationLabel(usage.foreground_seconds)}), vượt giới hạn ${limitMinutes} phút trong ngày ${date}.`,
      metadata: {
        date,
        package_name: usage.package_name,
        app_name: usage.app_name,
        used_seconds: usage.foreground_seconds,
        limit_minutes: limitMinutes,
      },
      date,
    });
  },

  app_block: ({ child, rule, stats, date }) => {
    const usage = stats.byPackage.get(rule.target_package);
    if (!usage || usage.foreground_seconds <= 0) return null;

    return buildAlertCandidate({
      child,
      rule,
      deviceId: resolveSingleDeviceId(usage.devices),
      type: 'blocked_app_used',
      severity: 'critical',
      message: `${child.display_name} đã mở ứng dụng cần cảnh báo ${usage.app_name} (${formatDurationLabel(usage.foreground_seconds)}) trong ngày ${date}.`,
      metadata: {
        date,
        package_name: usage.package_name,
        app_name: usage.app_name,
        used_seconds: usage.foreground_seconds,
      },
      date,
    });
  },
});

export function isEvaluableRuleType(type) {
  return Object.hasOwn(RULE_EVALUATORS, type);
}

/**
 * Pure rule evaluation for a single child & date.
 * MVP evaluates only daily_limit, app_limit, app_block ("App cần cảnh báo").
 * bedtime and school_time intentionally emit 0 alerts in MVP.
 */
export function evaluateRulesForDate({ child, rules, usageRows, date }) {
  const isoWeekday = getIsoWeekdayForDateString(date);
  const stats = aggregateUsageRows(usageRows);
  const alerts = [];

  for (const rule of rules) {
    if (!rule.enabled) continue;
    const evaluator = RULE_EVALUATORS[rule.type];
    if (!evaluator) continue; // bedtime / school_time skipped in MVP
    const alert = evaluator({ child, rule, stats, date, isoWeekday });
    if (alert) alerts.push(alert);
  }

  return alerts;
}

export async function insertAlertsBatch(dbClient, candidates) {
  if (!candidates.length) return [];

  const res = await dbClient.query(
    `INSERT INTO alerts (
       parent_id, child_id, device_id, rule_id, type,
       severity, message, metadata, dedupe_key
     )
     SELECT parent_id, child_id, device_id, rule_id, type,
            severity, message, metadata, dedupe_key
     FROM unnest(
       $1::bigint[], $2::bigint[], $3::bigint[], $4::bigint[], $5::text[],
       $6::text[], $7::text[], $8::jsonb[], $9::text[]
     ) AS a(parent_id, child_id, device_id, rule_id, type, severity, message, metadata, dedupe_key)
     ON CONFLICT (dedupe_key) WHERE dedupe_key IS NOT NULL DO NOTHING
     RETURNING id, parent_id, child_id, device_id, rule_id, type,
               severity, message, metadata, is_read, dedupe_key, created_at`,
    [
      candidates.map((a) => a.parent_id),
      candidates.map((a) => a.child_id),
      candidates.map((a) => a.device_id),
      candidates.map((a) => a.rule_id),
      candidates.map((a) => a.type),
      candidates.map((a) => a.severity),
      candidates.map((a) => a.message),
      candidates.map((a) => JSON.stringify(a.metadata)),
      candidates.map((a) => a.dedupe_key),
    ]
  );

  if (res.rows.length > 0) {
    const dispatcher = resolveAlertDispatcher(dbClient);
    if (dispatcher) {
      try {
        Promise.resolve(dispatcher(res.rows)).catch(() => {});
      } catch {
        // Never allow connector dispatch to interfere with alert persistence
      }
    }
  }

  return res.rows;
}

export async function evaluateAndPersistAlertsForChildDate(
  dbClient,
  {
    parentId,
    childId,
    date,
    source,
    child: preloadedChild,
    rules: preloadedRules,
    usageRows: preloadedUsageRows,
    targetPackage,
  }
) {
  let child = preloadedChild;
  if (!child) {
    const childRes = await dbClient.query(
      `SELECT id, parent_id, display_name, primary_source, status
       FROM children
       WHERE id = $1 AND parent_id = $2`,
      [childId, parentId]
    );
    child = childRes.rows[0];
  }
  if (!child || child.status !== 'active') return [];

  let rules;
  if (preloadedRules !== undefined) {
    rules = preloadedRules.filter((r) => r.enabled && isEvaluableRuleType(r.type));
  } else {
    const rulesRes = await dbClient.query(
      `SELECT id, child_id, type, target_package, config, enabled
       FROM rules
       WHERE child_id = $1
         AND enabled = true
         AND type IN ('daily_limit', 'app_limit', 'app_block')
       ORDER BY id ASC`,
      [child.id]
    );
    rules = rulesRes.rows;
  }
  if (rules.length === 0) return [];

  let usageRows = preloadedUsageRows;
  if (usageRows === undefined) {
    const effectiveSource = source || child.primary_source;
    const usageParams = [child.id, effectiveSource, date];
    const pkgFilter = targetPackage
      ? (usageParams.push(targetPackage), 'AND package_name = $4')
      : '';
    const usageRes = await dbClient.query(
      `SELECT device_id, package_name, app_name, foreground_seconds
       FROM app_usage_daily
       WHERE child_id = $1 AND source = $2 AND date = $3::date ${pkgFilter}
       ORDER BY foreground_seconds DESC, device_id ASC, id ASC`,
      usageParams
    );
    usageRows = usageRes.rows;
  }

  const candidates = evaluateRulesForDate({ child, rules, usageRows, date });
  return insertAlertsBatch(dbClient, candidates);
}
