const DEFAULT_CONNECTOR_DELIVERIES_RETENTION_DAYS = 30;

async function runSequentialDeletes(
  executor,
  { shouldPruneUsage, retentionUsageDays, retentionDeliveriesDays }
) {
  const oauthRes = await executor.query('DELETE FROM oauth_flows WHERE expires_at <= now()');
  const sessionRes = await executor.query(
    `DELETE FROM sessions
     WHERE expires_at <= now()
        OR (revoked_at IS NOT NULL AND revoked_at < now() - interval '7 days')`
  );
  const pairingCodeRes = await executor.query(
    `DELETE FROM device_pairing_codes
     WHERE expires_at <= now() - interval '1 day'
        OR (used_at IS NOT NULL AND used_at < now() - interval '1 day')`
  );
  const deliveryRes = await executor.query(
    `DELETE FROM connector_deliveries
     WHERE created_at < now() - make_interval(days => $1::int)`,
    [retentionDeliveriesDays]
  );
  const usageRes = shouldPruneUsage
    ? await executor.query(
        'DELETE FROM app_usage_daily WHERE date < (CURRENT_DATE - $1::int)',
        [retentionUsageDays]
      )
    : null;

  return {
    deletedOauthFlows: oauthRes.rowCount ?? 0,
    deletedSessions: sessionRes.rowCount ?? 0,
    deletedPairingCodes: pairingCodeRes.rowCount ?? 0,
    deletedConnectorDeliveries: deliveryRes.rowCount ?? 0,
    deletedUsageRows: usageRes?.rowCount ?? 0,
  };
}

export async function runCleanup(
  db,
  { retentionUsageDays, retentionDeliveriesDays = DEFAULT_CONNECTOR_DELIVERIES_RETENTION_DAYS } = {}
) {
  const shouldPruneUsage = Number.isInteger(retentionUsageDays) && retentionUsageDays > 0;
  const effectiveDeliveriesDays =
    Number.isInteger(retentionDeliveriesDays) && retentionDeliveriesDays > 0
      ? retentionDeliveriesDays
      : DEFAULT_CONNECTOR_DELIVERIES_RETENTION_DAYS;

  if (typeof db.connect === 'function') {
    const client = await db.connect();
    let destroyClient = false;
    const onClientError = () => {
      destroyClient = true;
    };
    client.on?.('error', onClientError);
    try {
      return await runSequentialDeletes(client, {
        shouldPruneUsage,
        retentionUsageDays,
        retentionDeliveriesDays: effectiveDeliveriesDays,
      });
    } finally {
      if (typeof client.off === 'function') {
        client.off('error', onClientError);
      } else {
        client.removeListener?.('error', onClientError);
      }
      client.release(destroyClient);
    }
  }
  return runSequentialDeletes(db, {
    shouldPruneUsage,
    retentionUsageDays,
    retentionDeliveriesDays: effectiveDeliveriesDays,
  });
}

export function startCleanupScheduler(
  db,
  logger,
  intervalMs = 15 * 60 * 1000,
  { retentionUsageDays, retentionDeliveriesDays = DEFAULT_CONNECTOR_DELIVERIES_RETENTION_DAYS } = {}
) {
  let inFlightPromise = null;

  const timer = setInterval(() => {
    if (inFlightPromise) return;
    inFlightPromise = (async () => {
      try {
        const stats = await runCleanup(db, { retentionUsageDays, retentionDeliveriesDays });
        if (
          stats.deletedOauthFlows > 0 ||
          stats.deletedSessions > 0 ||
          stats.deletedPairingCodes > 0 ||
          stats.deletedConnectorDeliveries > 0 ||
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
