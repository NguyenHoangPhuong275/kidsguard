import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadConfig } from '../config.js';
import { createDbPool } from '../db.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_MIGRATIONS_DIR = path.resolve(__dirname, '../../../database/migrations');

// Fixed 64-bit integer key for PostgreSQL advisory lock ("KDSG" namespace)
const MIGRATION_ADVISORY_LOCK_KEY = 7612398412054192;

function compareCodepoint(a, b) {
  return a < b ? -1 : a > b ? 1 : 0;
}

export async function runMigrations(pool, migrationsDir = DEFAULT_MIGRATIONS_DIR) {
  const client = await pool.connect();
  const appliedVersions = [];
  let lockAcquired = false;
  let destroyClient = false;
  const onClientError = () => {
    destroyClient = true;
  };
  client.on?.('error', onClientError);

  try {
    await client.query('SELECT pg_advisory_lock($1::bigint)', [MIGRATION_ADVISORY_LOCK_KEY]);
    lockAcquired = true;

    await client.query(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        version TEXT PRIMARY KEY,
        applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )
    `);

    const files = fs
      .readdirSync(migrationsDir)
      .filter((f) => f.endsWith('.sql'))
      .sort(compareCodepoint);

    const existingRes = await client.query('SELECT version FROM schema_migrations');
    const existing = new Set(existingRes.rows.map((r) => r.version));

    for (const file of files) {
      if (existing.has(file)) continue;
      const sql = fs.readFileSync(path.join(migrationsDir, file), 'utf8');
      let txStarted = false;
      try {
        await client.query('BEGIN');
        txStarted = true;
        await client.query(sql);
        await client.query('INSERT INTO schema_migrations (version) VALUES ($1)', [file]);
        await client.query('COMMIT');
        appliedVersions.push(file);
      } catch (err) {
        if (txStarted && !destroyClient) {
          try {
            await client.query('ROLLBACK');
          } catch {
            destroyClient = true;
          }
        } else {
          destroyClient = true;
        }
        throw err;
      }
    }

    return appliedVersions;
  } finally {
    if (lockAcquired && !destroyClient) {
      try {
        await client.query('SELECT pg_advisory_unlock($1::bigint)', [MIGRATION_ADVISORY_LOCK_KEY]);
      } catch {
        destroyClient = true;
      }
    }
    if (typeof client.off === 'function') {
      client.off('error', onClientError);
    } else {
      client.removeListener?.('error', onClientError);
    }
    // Destroy broken/aborted sockets so a held session advisory lock never leaks back into pg.Pool
    client.release(destroyClient);
  }
}

const isCliEntry =
  process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isCliEntry) {
  const config = loadConfig();
  const pool = createDbPool(config.databaseUrl, { statementTimeout: 0, queryTimeout: 0 });
  try {
    const applied = await runMigrations(pool);
    console.log(
      applied.length > 0
        ? `Applied migrations: ${applied.join(', ')}`
        : 'All migrations already applied.'
    );
  } finally {
    await pool.end();
  }
}
