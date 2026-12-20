# Backend Postgres and Auth Gotchas

- **Migration runner return value:** `runMigrations(pool)` returns `string[]` (applied filenames directly), not `{ applied }`.
- **Migration advisory lock:** `migrate.js` acquires `pg_advisory_lock` so parallel API startups never race on `schema_migrations`.
- **HTTP unit test SQL contract:** `tests/server/http.test.js` mocks `session.js` by checking `sql.includes('FROM sessions s')`; keep that table alias intact inside the writable CTE in `server/src/auth/session.js`.
- **Audit redaction before child deletion:** Redact child PII in `audit_logs` before `DELETE FROM children` cascades; preserve `Date` values as ISO strings and redact `Buffer`/secret keys recursively (`server/src/lib/audit.js`).
- **Docker Compose vs `.env` trap:** Local `.env` sets `DATABASE_URL=...@localhost:5432`, `TRUST_PROXY=false`, and `:5173` redirect URI. `docker-compose.yml` derives `DATABASE_URL` from `POSTGRES_*` targeting `@db:5432` and isolates `DOCKER_TRUST_PROXY` + `DOCKER_GOOGLE_REDIRECT_URI` so `.env` never breaks container networking or `@fastify/rate-limit`.
- **Nginx keepalive & header dedupe:** `proxy_http_version 1.1` + `Connection ""` only reuses connections when targeting an `upstream` block with `keepalive 16`. Use `proxy_hide_header Cache-Control;` on `/api/` so Fastify and Nginx do not emit duplicate `no-store` headers.
- **Graceful shutdown:** In `server/Dockerfile`, use `exec node src/index.js` so PID 1 forwards `SIGTERM` to Fastify; never call `process.exit(1)` inside `try` before `finally { await pool.end(); }` (`seed.js`).
- **Duplicate `api/client.js` timeout trap:** Keep `AbortController` cleanup active through `await res.json()` and rethrow abort errors so cancelled requests never surface as `INVALID_RESPONSE`.
