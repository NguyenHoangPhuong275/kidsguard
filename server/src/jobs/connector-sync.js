import { syncConnector } from '../services/connectors.js';

const DEFAULT_INTERVAL_MS = 60 * 60 * 1000;

export async function runConnectorSyncJob(
  db,
  { encryptionKey, runtimeOptions = {}, logger = null, now = new Date() } = {}
) {
  if (!encryptionKey) {
    return { total: 0, succeeded: 0, failed: 0, accepted: 0, alertsCreated: 0 };
  }

  const res = await db.query(
    `SELECT pc.id, pc.parent_id
     FROM platform_connectors pc
     JOIN children c ON c.id = pc.child_id AND c.parent_id = pc.parent_id
     WHERE pc.enabled = true
       AND pc.type IN ('nextdns', 'adguard_home')
       AND c.status = 'active'
       AND c.is_demo = false
     ORDER BY pc.id ASC`
  );

  let succeeded = 0;
  let failed = 0;
  let accepted = 0;
  let alertsCreated = 0;

  for (const row of res.rows) {
    try {
      const stats = await syncConnector(db, {
        parentId: String(row.parent_id),
        connectorId: String(row.id),
        encryptionKey,
        days: 1,
        runtimeOptions,
        now,
      });
      succeeded += 1;
      accepted += stats.accepted;
      alertsCreated += stats.alerts_created;
    } catch (err) {
      failed += 1;
      logger?.warn?.(
        { err, connectorId: String(row.id) },
        'Scheduled pull connector sync failed'
      );
    }
  }

  return {
    total: res.rows.length,
    succeeded,
    failed,
    accepted,
    alertsCreated,
  };
}

export function startConnectorSyncScheduler(
  db,
  logger,
  intervalMs = DEFAULT_INTERVAL_MS,
  { encryptionKey, runtimeOptions = {} } = {}
) {
  const safeInterval =
    Number.isFinite(Number(intervalMs)) && Number(intervalMs) > 0
      ? Number(intervalMs)
      : DEFAULT_INTERVAL_MS;
  let inFlightPromise = null;

  const timer = setInterval(() => {
    if (inFlightPromise) return;
    inFlightPromise = (async () => {
      try {
        const stats = await runConnectorSyncJob(db, {
          encryptionKey,
          runtimeOptions,
          logger,
        });
        if (stats.total > 0) {
          logger?.info?.({ stats }, 'Scheduled connector sync completed');
        }
      } catch (err) {
        logger?.error?.({ err }, 'Scheduled connector sync job failed');
      } finally {
        inFlightPromise = null;
      }
    })();
  }, safeInterval);

  timer.unref?.();
  return async () => {
    clearInterval(timer);
    if (inFlightPromise) {
      await inFlightPromise;
    }
  };
}
