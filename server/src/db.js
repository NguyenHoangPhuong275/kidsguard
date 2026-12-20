import pg from 'pg';

const { Pool } = pg;

export function createDbPool(
  databaseUrl,
  { onError, max = 10, statementTimeout = 10_000, queryTimeout = 15_000 } = {}
) {
  const pool = new Pool({
    connectionString: databaseUrl,
    max,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 5_000,
    statement_timeout: statementTimeout,
    query_timeout: queryTimeout,
    keepAlive: true,
    keepAliveInitialDelayMillis: 10_000,
    application_name: 'kidsguard-api',
  });

  // Prevent unhandled EventEmitter errors from terminating Node on idle DB disconnects
  pool.on('error', (err) => {
    if (typeof onError === 'function') {
      onError(err);
    } else {
      console.error('Unexpected idle PostgreSQL client error:', err.message);
    }
  });

  return pool;
}

export async function withTransaction(pool, fn) {
  const client = await pool.connect();
  let destroyClient = false;
  let txStarted = false;
  const onClientError = () => {
    destroyClient = true;
  };
  client.on?.('error', onClientError);

  try {
    try {
      await client.query('BEGIN');
      txStarted = true;
    } catch (beginErr) {
      destroyClient = true;
      throw beginErr;
    }
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    if (txStarted && !destroyClient) {
      try {
        await client.query('ROLLBACK');
      } catch {
        destroyClient = true;
      }
    }
    throw err;
  } finally {
    if (typeof client.off === 'function') {
      client.off('error', onClientError);
    } else {
      client.removeListener?.('error', onClientError);
    }
    client.release(destroyClient);
  }
}
