# Backend Postgres and Auth Gotchas

- **Migration runner & timeouts (`scripts/migrate.js`):** `runMigrations(pool)` returns `string[]` (applied filenames directly), acquires `pg_advisory_lock`, attaches a temporary client `'error'` listener, and passes `statementTimeout: 0, queryTimeout: 0` so DDL/lock waits never abort at 10s.
- **HTTP unit test SQL contract:** `tests/server/http.test.js` mocks `session.js` by checking `sql.includes('FROM sessions s')`; keep that table alias intact inside the timestamp-guarded writable CTE in `server/src/auth/session.js`.
- **Audit redaction before child deletion (`lib/audit.js`):** Redact child PII in `audit_logs` before `DELETE FROM children` cascades; preserve `Date` as ISO strings, redact `Buffer`/`ArrayBuffer` and camelCase/snake_case secret keys recursively (`apiKey`, `privateKey`, `encryptionKey`, `codeVerifier`).
- **Production fail-fast config gotchas (`server/src/config.js`):**
  - Node WHATWG `URL.hostname` returns `'[::1]'` (with brackets) for IPv6 loopback; keep `'[::1]'` in `LOCAL_HOSTS`.
  - Validate every `TRUST_PROXY` token/CIDR, rejecting `0.0.0.0/0`, `::/0`, `::ffff:0:0/96`, and numeric hop counts in production.
  - Enforce `GOOGLE_REDIRECT_URI` origin === `APP_ORIGIN` in production so leaked local `.env` redirects cannot break OAuth cookie binding.
- **Timezone cache & offset gotcha (`lib/timezone.js`):** Use LRU eviction (delete + re-insert on hit) on `dateFormatterCache` so probing 64 zones never evicts `'Asia/Ho_Chi_Minh'`, and reject raw offset strings like `'+07:00'` accepted by Node 22 `Intl`.
- **Docker Compose vs `.env` trap (`docker-compose.yml`):** Derive container `DATABASE_URL` from `POSTGRES_*` (`@db:5432`, URL-safe password) and isolate `DOCKER_APP_ORIGIN`, `DOCKER_TRUST_PROXY`, and `DOCKER_GOOGLE_REDIRECT_URI` so local `.env` (`:5173`, `TRUST_PROXY=false`) never breaks container OAuth redirects, CSRF origin checks, or rate limiting.
- **Nginx caching, proxy & header hygiene (`client/nginx.conf`):**
  - Never put `always` on `/assets/` `Cache-Control: public, max-age=31536000, immutable` alongside `try_files $uri =404` — that poisons `404` responses for 1 year (keep `always` on security headers only).
  - Forward `$scheme` (never client-spoofable `X-Forwarded-Proto`), tighten `client_max_body_size 64k` to match Fastify `bodyLimit`, include `text/javascript` in `gzip_types`, use `upstream api_backend` (`keepalive 16`), `proxy_hide_header Cache-Control`, and enforce `/api/` CORP.
- **Graceful shutdown & client timeouts:** Pin `node:22.14-alpine` with `exec node src/index.js` for PID 1 `SIGTERM`; never `process.exit(1)` before `finally { await pool.end(); }` (`seed.js`, `dev-local.js` awaits Vite exit + 10s failsafe); keep `api/client.js` `AbortController` cleanup active through `await res.json()` and pass `skipAuthRedirect: true` on `api.logout()`.
