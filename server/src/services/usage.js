import { withTransaction } from '../db.js';
import { requireOwnedChild } from '../lib/db-helpers.js';
import { AppError } from '../lib/errors.js';
import {
  buildDateSeries,
  diffDaysInclusive,
  formatDateInTimeZone,
  isValidDateString,
  shiftDateString,
} from '../lib/timezone.js';
import { hasNullByte } from '../lib/validation.js';
import { evaluateRulesForDate, insertAlertsBatch } from './rule-evaluator.js';

const MAX_RANGE_DAYS = 90;
const MIN_USAGE_DATE = '2000-01-01';
const TOP_APPS_LIMIT = 10;
const MAX_REPORTED_PAST_MS = 30 * 24 * 60 * 60 * 1000;
const MAX_REPORTED_FUTURE_MS = 5 * 60 * 1000;
const ISO_TIMESTAMP_RE =
  /^(\d{4}-\d{2}-\d{2})T([01]\d|2[0-3]):([0-5]\d):([0-5]\d)(?:\.\d{1,9})?(Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/;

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
  const child = await requireOwnedChild(pool, { parentId, childId, preset: 'usage' });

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
       COALESCE((SELECT json_agg(daily) FROM daily), '[]'::json) AS daily,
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
  { parentId, childId, parentTimezone, date, source, now = new Date() }
) {
  if (date !== undefined && !isValidDateString(date)) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Tham số date phải đúng định dạng YYYY-MM-DD.');
  }
  const child = await requireOwnedChild(pool, { parentId, childId, preset: 'summary' });
  const effectiveTimezone = child.timezone || parentTimezone;
  const today = formatDateInTimeZone(now, effectiveTimezone);
  const targetDate = date || today;
  const maxDate = shiftDateString(today, 1);
  if (targetDate < MIN_USAGE_DATE || targetDate > maxDate) {
    throw new AppError(
      400,
      'VALIDATION_ERROR',
      `Ngày truy vấn phải nằm trong ${MIN_USAGE_DATE} đến ${maxDate}.`
    );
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

function normalizeOptionalHeaderField(val, field, maxLen, details) {
  if (val === undefined || val === null) return null;
  if (typeof val !== 'string' || hasNullByte(val)) {
    details.push({ field, message: 'Giá trị chuỗi không hợp lệ.' });
    return null;
  }
  const trimmed = val.trim();
  if (trimmed.length > maxLen) {
    details.push({ field, message: `Độ dài tối đa ${maxLen} ký tự.` });
    return null;
  }
  return trimmed === '' ? null : trimmed;
}

export function validateAndNormalizeUsageIngestion(input, { timeZone, now = new Date() }) {
  const nowDate = now instanceof Date ? now : new Date(now);
  const nowMs = nowDate.getTime();
  const childToday = formatDateInTimeZone(nowDate, timeZone);
  const maxDate = shiftDateString(childToday, 1);

  const nullOrFieldDetails = [];
  if (typeof input?.reported_at !== 'string' || hasNullByte(input.reported_at)) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Dữ liệu đồng bộ không hợp lệ.', [
      { field: 'reported_at', message: 'Thời điểm báo cáo không hợp lệ.' },
    ]);
  }

  const osVersion = normalizeOptionalHeaderField(
    input?.os_version,
    'os_version',
    60,
    nullOrFieldDetails
  );
  const agentVersion = normalizeOptionalHeaderField(
    input?.agent_version,
    'agent_version',
    40,
    nullOrFieldDetails
  );

  let batteryLevel = null;
  if (input?.battery_level !== undefined && input?.battery_level !== null) {
    if (
      !Number.isInteger(input.battery_level) ||
      input.battery_level < 0 ||
      input.battery_level > 100
    ) {
      nullOrFieldDetails.push({
        field: 'battery_level',
        message: 'Mức pin phải là số nguyên từ 0 đến 100 hoặc null.',
      });
    } else {
      batteryLevel = input.battery_level;
    }
  }

  let isCharging = null;
  if (input?.is_charging !== undefined && input?.is_charging !== null) {
    if (typeof input.is_charging !== 'boolean') {
      nullOrFieldDetails.push({
        field: 'is_charging',
        message: 'Trạng thái sạc phải là giá trị boolean hoặc null.',
      });
    } else {
      isCharging = input.is_charging;
    }
  }

  if (nullOrFieldDetails.length > 0) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Dữ liệu đồng bộ không hợp lệ.', nullOrFieldDetails);
  }

  const rawReportedAt = input.reported_at.trim();
  const isoMatch = ISO_TIMESTAMP_RE.exec(rawReportedAt);
  const reportedAtMs = isoMatch && isValidDateString(isoMatch[1]) ? Date.parse(rawReportedAt) : NaN;
  if (
    !Number.isFinite(reportedAtMs) ||
    reportedAtMs < nowMs - MAX_REPORTED_PAST_MS ||
    reportedAtMs > nowMs + MAX_REPORTED_FUTURE_MS
  ) {
    throw new AppError(
      400,
      'INVALID_REPORTED_AT',
      'Thời điểm báo cáo (reported_at) phải là chuẩn ISO-8601 và nằm trong khoảng 30 ngày trước đến 5 phút sau hiện tại.',
      [{ field: 'reported_at', message: 'Thời điểm báo cáo nằm ngoài phạm vi cho phép.' }]
    );
  }

  if (!Array.isArray(input?.snapshots) || input.snapshots.length > 500) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Dữ liệu sử dụng ứng dụng không hợp lệ.', [
      { field: 'snapshots', message: 'Danh sách bản ghi phải là mảng tối đa 500 mục.' },
    ]);
  }
  const rawSnapshots = input.snapshots;
  const dedupedMap = new Map();
  const snapshotDetails = [];

  for (let i = 0; i < rawSnapshots.length; i += 1) {
    const snap = rawSnapshots[i];
    if (
      !snap ||
      typeof snap.date !== 'string' ||
      hasNullByte(snap.date) ||
      !isValidDateString(snap.date) ||
      snap.date < MIN_USAGE_DATE ||
      snap.date > maxDate
    ) {
      snapshotDetails.push({
        field: `snapshots.${i}.date`,
        message: `Ngày phải nằm trong ${MIN_USAGE_DATE} đến ${maxDate}.`,
      });
      continue;
    }

    if (typeof snap.package_name !== 'string' || hasNullByte(snap.package_name)) {
      snapshotDetails.push({
        field: `snapshots.${i}.package_name`,
        message: 'Tên gói ứng dụng không hợp lệ.',
      });
      continue;
    }
    const pkg = snap.package_name.trim();
    if (!pkg || pkg.length > 200) {
      snapshotDetails.push({
        field: `snapshots.${i}.package_name`,
        message: 'Tên gói ứng dụng phải từ 1 đến 200 ký tự.',
      });
      continue;
    }

    if (typeof snap.app_name !== 'string' || hasNullByte(snap.app_name)) {
      snapshotDetails.push({
        field: `snapshots.${i}.app_name`,
        message: 'Tên ứng dụng không hợp lệ.',
      });
      continue;
    }
    const appName = snap.app_name.trim();
    if (!appName || appName.length > 200) {
      snapshotDetails.push({
        field: `snapshots.${i}.app_name`,
        message: 'Tên ứng dụng phải từ 1 đến 200 ký tự.',
      });
      continue;
    }

    const fgSeconds = snap.foreground_seconds;
    if (!Number.isInteger(fgSeconds) || fgSeconds < 0 || fgSeconds > 86400) {
      snapshotDetails.push({
        field: `snapshots.${i}.foreground_seconds`,
        message: 'Thời lượng phải là số nguyên từ 0 đến 86400 giây.',
      });
      continue;
    }

    const launchCount = snap.launch_count ?? 0;
    if (!Number.isInteger(launchCount) || launchCount < 0 || launchCount > 100000) {
      snapshotDetails.push({
        field: `snapshots.${i}.launch_count`,
        message: 'Số lần mở phải là số nguyên từ 0 đến 100000.',
      });
      continue;
    }

    const key = `${snap.date}\0${pkg}`;
    const existing = dedupedMap.get(key);
    if (!existing) {
      dedupedMap.set(key, {
        date: snap.date,
        package_name: pkg,
        app_name: appName,
        foreground_seconds: fgSeconds,
        launch_count: launchCount,
      });
    } else {
      if (fgSeconds >= existing.foreground_seconds) {
        existing.foreground_seconds = fgSeconds;
        existing.app_name = appName;
      }
      if (launchCount > existing.launch_count) {
        existing.launch_count = launchCount;
      }
    }
  }

  if (snapshotDetails.length > 0) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Dữ liệu sử dụng ứng dụng không hợp lệ.', snapshotDetails);
  }

  const sortedSnapshots = [...dedupedMap.values()].sort((a, b) => {
    if (a.date !== b.date) return a.date < b.date ? -1 : 1;
    if (a.package_name !== b.package_name) return a.package_name < b.package_name ? -1 : 1;
    return 0;
  });

  return {
    reportedAtIso: new Date(reportedAtMs).toISOString(),
    batteryLevel,
    isCharging,
    osVersion,
    agentVersion,
    childToday,
    snapshots: sortedSnapshots,
  };
}

export async function ingestAgentUsage(
  pool,
  { agentDevice, input, now = new Date(), onAlertsCreated }
) {
  const normalized = validateAndNormalizeUsageIngestion(input, {
    timeZone: agentDevice.effectiveTimezone,
    now,
  });

  let createdAlerts = [];

  const result = await withTransaction(pool, async (client) => {
    const heartbeatRes = await client.query(
      `UPDATE devices d
       SET last_seen_at = now(),
           battery_level = COALESCE($2::int, d.battery_level),
           is_charging = COALESCE($3::boolean, d.is_charging),
           os_version = COALESCE($4::text, d.os_version),
           agent_version = COALESCE($5::text, d.agent_version),
           updated_at = now()
       FROM children c
       WHERE d.id = $1
         AND c.id = d.child_id
         AND d.status = 'active'
         AND d.is_demo = false
         AND d.platform <> 'mock'
         AND c.status = 'active'
         AND c.is_demo = false
       RETURNING d.id AS device_id,
                 c.id AS child_id,
                 c.parent_id,
                 c.display_name,
                 c.status`,
      [
        agentDevice.deviceId,
        normalized.batteryLevel,
        normalized.isCharging,
        normalized.osVersion,
        normalized.agentVersion,
      ]
    );

    const activeRow = heartbeatRes.rows[0];
    if (!activeRow) {
      const pausedRes = await client.query(
        `SELECT 1
         FROM devices d
         JOIN children c ON c.id = d.child_id
         WHERE d.id = $1
           AND d.status = 'active'
           AND d.is_demo = false
           AND d.platform <> 'mock'
           AND c.is_demo = false
           AND c.status = 'paused'`,
        [agentDevice.deviceId]
      );
      if (pausedRes.rowCount > 0) {
        throw new AppError(403, 'CHILD_PAUSED', 'Hồ sơ trẻ đang tạm dừng theo dõi.');
      }
      throw new AppError(
        401,
        'INVALID_AGENT_TOKEN',
        'Token thiết bị không hợp lệ hoặc đã bị thu hồi.'
      );
    }

    let accepted = 0;
    let ignoredStale = 0;
    let sourceSwitched = false;
    let alertsCreated = 0;

    if (normalized.snapshots.length > 0) {
      const dates = new Array(normalized.snapshots.length);
      const packages = new Array(normalized.snapshots.length);
      const appNames = new Array(normalized.snapshots.length);
      const fgSeconds = new Array(normalized.snapshots.length);
      const launchCounts = new Array(normalized.snapshots.length);

      for (let i = 0; i < normalized.snapshots.length; i += 1) {
        const s = normalized.snapshots[i];
        dates[i] = s.date;
        packages[i] = s.package_name;
        appNames[i] = s.app_name;
        fgSeconds[i] = s.foreground_seconds;
        launchCounts[i] = s.launch_count;
      }

      const upsertRes = await client.query(
        `INSERT INTO app_usage_daily (
           child_id, device_id, date, package_name, app_name,
           foreground_seconds, launch_count, source, reported_at, updated_at
         )
         SELECT $1::bigint,
                $2::bigint,
                s.date,
                s.package_name,
                s.app_name,
                s.foreground_seconds,
                s.launch_count,
                'agent',
                $3::timestamptz,
                now()
         FROM unnest(
           $4::date[], $5::text[], $6::text[], $7::bigint[], $8::int[]
         ) AS s(date, package_name, app_name, foreground_seconds, launch_count)
         ON CONFLICT (child_id, device_id, date, package_name, source)
         DO UPDATE SET
           app_name = EXCLUDED.app_name,
           foreground_seconds = GREATEST(app_usage_daily.foreground_seconds, EXCLUDED.foreground_seconds),
           launch_count = GREATEST(app_usage_daily.launch_count, EXCLUDED.launch_count),
           reported_at = EXCLUDED.reported_at,
           updated_at = now()
         WHERE EXCLUDED.reported_at >= app_usage_daily.reported_at
         RETURNING date::text AS date`,
        [
          activeRow.child_id,
          activeRow.device_id,
          normalized.reportedAtIso,
          dates,
          packages,
          appNames,
          fgSeconds,
          launchCounts,
        ]
      );

      accepted = upsertRes.rows.length;
      ignoredStale = normalized.snapshots.length - accepted;

      if (accepted > 0) {
        const switchRes = await client.query(
          `UPDATE children
           SET primary_source = 'agent',
               updated_at = now()
           WHERE id = $1
             AND primary_source = 'mock'
             AND primary_source_locked = false
           RETURNING id`,
          [activeRow.child_id]
        );
        sourceSwitched = switchRes.rowCount > 0;

        const evaluableDates = [
          ...new Set(
            upsertRes.rows.map((r) => r.date).filter((d) => d <= normalized.childToday)
          ),
        ].sort();

        if (evaluableDates.length > 0) {
          const rulesRes = await client.query(
            `SELECT id, child_id, type, target_package, config, enabled
             FROM rules
             WHERE child_id = $1
               AND enabled = true
               AND type IN ('daily_limit', 'app_limit', 'app_block')
             ORDER BY id ASC`,
            [activeRow.child_id]
          );

          if (rulesRes.rows.length > 0) {
            const usageRes = await client.query(
              `SELECT date::text AS date, device_id, package_name, app_name, foreground_seconds
               FROM app_usage_daily
               WHERE child_id = $1 AND source = 'agent' AND date = ANY($2::date[])
               ORDER BY date ASC, foreground_seconds DESC, device_id ASC, id ASC`,
              [activeRow.child_id, evaluableDates]
            );

            const rowsByDate = new Map();
            for (const row of usageRes.rows) {
              let list = rowsByDate.get(row.date);
              if (!list) {
                list = [];
                rowsByDate.set(row.date, list);
              }
              list.push(row);
            }

            const childContext = {
              id: activeRow.child_id,
              parent_id: activeRow.parent_id,
              display_name: activeRow.display_name,
              status: activeRow.status,
            };

            const candidates = [];
            for (const date of evaluableDates) {
              candidates.push(
                ...evaluateRulesForDate({
                  child: childContext,
                  rules: rulesRes.rows,
                  usageRows: rowsByDate.get(date) || [],
                  date,
                })
              );
            }

            const inserted = await insertAlertsBatch(client, candidates);
            createdAlerts = inserted;
            alertsCreated = inserted.length;
          }
        }
      }
    }

    return {
      accepted,
      ignored_stale: ignoredStale,
      source_switched: sourceSwitched,
      alerts_created: alertsCreated,
      device_id: String(activeRow.device_id),
      child_id: String(activeRow.child_id),
    };
  });

  if (createdAlerts.length > 0 && typeof onAlertsCreated === 'function') {
    Promise.resolve(onAlertsCreated(createdAlerts)).catch(() => {});
  }

  return result;
}
