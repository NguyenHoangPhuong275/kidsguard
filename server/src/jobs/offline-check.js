import { formatDateInTimeZone } from '../lib/timezone.js';
import { insertAlertsBatch } from '../services/rule-evaluator.js';

const DEFAULT_OFFLINE_HOURS = 24;
const DEFAULT_INTERVAL_MS = 30 * 60 * 1000;

export async function runOfflineDeviceCheck(
  db,
  { now = new Date(), offlineHours = DEFAULT_OFFLINE_HOURS, onAlertsCreated, logger } = {}
) {
  const hours = Number(offlineHours);
  if (!Number.isFinite(hours) || hours <= 0) {
    throw new Error(`offlineHours must be a positive finite number (got ${offlineHours})`);
  }

  const nowDate = now instanceof Date ? now : new Date(now);
  if (!Number.isFinite(nowDate.getTime())) {
    throw new Error('now must be a valid Date');
  }
  const cutoffIso = new Date(nowDate.getTime() - hours * 3_600_000).toISOString();

  const res = await db.query(
    `SELECT d.id AS device_id,
            d.name AS device_name,
            d.platform,
            d.last_seen_at,
            c.id AS child_id,
            c.parent_id,
            c.display_name AS child_name,
            c.timezone AS child_timezone,
            p.timezone AS parent_timezone
     FROM devices d
     JOIN children c ON c.id = d.child_id
     JOIN parents p ON p.id = c.parent_id
     WHERE d.status = 'active'
       AND d.revoked_at IS NULL
       AND d.is_demo = false
       AND d.platform <> 'mock'
       AND c.status = 'active'
       AND c.is_demo = false
       AND d.last_seen_at IS NOT NULL
       AND d.last_seen_at < $1::timestamptz
     ORDER BY d.id ASC`,
    [cutoffIso]
  );

  if (res.rows.length === 0) {
    return { checked: 0, alertsCreated: 0 };
  }

  const candidates = res.rows.map((row) => {
    const effectiveTimezone = row.child_timezone || row.parent_timezone;
    const date = formatDateInTimeZone(nowDate, effectiveTimezone);
    const lastSeenDate =
      row.last_seen_at instanceof Date ? row.last_seen_at : new Date(row.last_seen_at);
    const elapsedHours = Math.max(
      Math.floor((nowDate.getTime() - lastSeenDate.getTime()) / 3_600_000),
      Math.floor(hours)
    );

    return {
      parent_id: String(row.parent_id),
      child_id: String(row.child_id),
      device_id: String(row.device_id),
      rule_id: null,
      type: 'device_offline',
      severity: 'warning',
      message: `Thiết bị ${row.device_name} của ${row.child_name} đã ngừng đồng bộ hơn ${elapsedHours} giờ.`,
      metadata: {
        date,
        device_name: row.device_name,
        platform: row.platform,
        last_seen_at: lastSeenDate.toISOString(),
        offline_hours_threshold: hours,
      },
      dedupe_key: `device_offline:${row.device_id}:${date}`,
    };
  });

  const inserted = await insertAlertsBatch(db, candidates);

  if (inserted.length > 0 && typeof onAlertsCreated === 'function') {
    try {
      await onAlertsCreated(inserted);
    } catch (err) {
      logger?.error?.({ err }, 'Offline alert dispatch callback failed');
    }
  }

  return {
    checked: res.rows.length,
    alertsCreated: inserted.length,
  };
}

export function startOfflineCheckScheduler(
  db,
  logger,
  intervalMs = DEFAULT_INTERVAL_MS,
  { offlineHours = DEFAULT_OFFLINE_HOURS, onAlertsCreated } = {}
) {
  let inFlightPromise = null;

  const timer = setInterval(() => {
    if (inFlightPromise) return;
    inFlightPromise = (async () => {
      try {
        const stats = await runOfflineDeviceCheck(db, {
          offlineHours,
          onAlertsCreated,
          logger,
        });
        if (stats.alertsCreated > 0) {
          logger.info({ stats }, 'Offline device check completed');
        }
      } catch (err) {
        logger.error({ err }, 'Offline device check failed');
      } finally {
        inFlightPromise = null;
      }
    })();
  }, intervalMs);

  timer.unref?.();
  return async () => {
    clearInterval(timer);
    if (inFlightPromise) {
      await inFlightPromise;
    }
  };
}
