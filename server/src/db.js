import pg from 'pg';

const { Pool } = pg;

export function createDbPool(databaseUrl, { onError, max = 10 } = {}) {
  const pool = new Pool({
    connectionString: databaseUrl,
    max,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 5_000,
    statement_timeout: 10_000,
    query_timeout: 15_000,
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
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    try {
      await client.query('ROLLBACK');
    } catch {
      destroyClient = true;
    }
    throw err;
  } finally {
    client.release(destroyClient);
  }
}
