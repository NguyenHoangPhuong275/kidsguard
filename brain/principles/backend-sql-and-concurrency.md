# Backend SQL and Concurrency

- **Destroy broken transaction clients:** In `server/src/db.js` `withTransaction`, if `ROLLBACK` throws, call `client.release(true)` so aborted connections never poison `pg.Pool`.
- **Eliminate N+1 and double scans:**
  - Batch alert persistence via `INSERT ... SELECT ... FROM unnest(...) ON CONFLICT (dedupe_key) WHERE dedupe_key IS NOT NULL DO NOTHING`.
  - Compute `daily` + `top_apps` from one CTE scan (`WITH scoped AS (...)`) in `services/usage.js`.
  - Use paired-tuple `unnest($1::bigint[], $2::text[], $3::date[])` in `fetchUsageForChildDates` to prevent cross-timezone over-fetching.
  - Use `COUNT(*) OVER()::int` in paginated lists (`alerts.js`, `audit.js`) with empty-page fallback when `page > 1`.
  - Fold 1-to-1 active `daily_limit` rules via `LEFT JOIN` instead of extra parallel queries that saturate `pg.Pool`.
  - Skip rule evaluation on non-evaluated MVP types (`bedtime`, `school_time`) and skip `config` validation on toggle-only `PATCH`.
- **Auth & JWKS resilience:** Pre-compile JWKS public keys to `Map<kid, KeyObject>`, update force-refresh cooldown only after fetch succeeds, cancel unconsumed non-OK response bodies, and validate `exp`/`iat` with `Number.isFinite`.
- **Clean lifecycle:** Set `statement_timeout`/`query_timeout`, `bodyLimit: 64 KiB`, Pino header redaction, overlap-guarded `cleanup.js` enforcing `RETENTION_USAGE_DAYS`, non-reentrant `shutdown`, and `exec node src/index.js` in Docker PID 1.
