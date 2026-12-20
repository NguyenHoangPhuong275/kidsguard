export async function runCleanup(db, { retentionUsageDays } = {}) {
  const shouldPruneUsage = Number.isInteger(retentionUsageDays) && retentionUsageDays > 0;
  const tasks = [
    db.query('DELETE FROM oauth_flows WHERE expires_at <= now()'),
    db.query(
      `DELETE FROM sessions
       WHERE expires_at <= now()
          OR (revoked_at IS NOT NULL AND revoked_at < now() - interval '7 days')`
    ),
  ];

  if (shouldPruneUsage) {
    tasks.push(
      db.query(
        `DELETE FROM app_usage_daily
         WHERE date < (CURRENT_DATE - ($1::int * interval '1 day'))::date`,
        [retentionUsageDays]
      )
    );
  }

  const [oauthRes, sessionRes, usageRes] = await Promise.all(tasks);

  return {
    deletedOauthFlows: oauthRes.rowCount ?? 0,
    deletedSessions: sessionRes.rowCount ?? 0,
    deletedUsageRows: usageRes?.rowCount ?? 0,
  };
}

export function startCleanupScheduler(
  db,
  logger,
  intervalMs = 15 * 60 * 1000,
  { retentionUsageDays } = {}
) {
  let inFlightPromise = null;

  const timer = setInterval(() => {
    if (inFlightPromise) return;
    inFlightPromise = (async () => {
      try {
        const stats = await runCleanup(db, { retentionUsageDays });
        if (
          stats.deletedOauthFlows > 0 ||
          stats.deletedSessions > 0 ||
          stats.deletedUsageRows > 0
        ) {
          logger.info({ stats }, 'Cleanup job completed');
        }
      } catch (err) {
        logger.error({ err }, 'Cleanup job failed');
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
