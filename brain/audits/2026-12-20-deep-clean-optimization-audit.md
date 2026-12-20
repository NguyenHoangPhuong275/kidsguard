# 2026-12-20 — Deep-Clean and Full-Stack Optimization Audit

- **Scope:** Full-repo audit and parallel refactor across Backend/SQL (24 files), React/Bundle (29 files), CSS/Fonts/Tokens (20 files), and Docker/Nginx/Tests (16 files).
- **Backend & SQL gains:**
  - Batched `unnest(...)` alert inserts, single-CTE `getChildUsage` + `getChildAppsByDate`, paired-tuple `unnest` in `fetchUsageForChildDates`, `COUNT(*) OVER()` pagination, writable-CTE session touch, and 4 new/refined indexes in `001_init.sql`.
  - Hardened `withTransaction` client destroy on `ROLLBACK` failure, JWKS `KeyObject` cache + post-success cooldown, `RETENTION_USAGE_DAYS` enforcement in `cleanup.js`, `64 KiB` Fastify body limit, Pino redaction, and safe shutdown.
- **Frontend & Asset gains:**
  - Entry JS `380.08 kB → 28.98 kB` (`10.19 kB` gz) via `React.lazy` + `vendor-react`/`vendor-router` chunks.
  - Entry CSS `86.74 kB → 22.58 kB` (`4.72 kB` gz, −74%; total CSS `−10.6%`) after deleting dead `QuotaBar`, 21 unused `--kds-*` tokens (95 active, 0 unused), dead selectors, and 20× redundant `box-shadow: none`.
  - Font assets `23 files / 323.50 kB → 8 .woff2 / 148.88 kB` (−54%) via `client/src/styles/fonts.css`.
  - Fixed `Dialog.jsx` `[open, busy]` focus corruption, `api/client.js` body timeout/abort handling, duplicate `/api/alerts` & `/api/children` fetches, and chart hover recomputations.
- **Infra & Test gains:** Non-root Dockerfiles (`USER node`, `nginx-unprivileged:8080`), `exec node` PID 1, Nginx gzip + `upstream keepalive 16`, recursive `server npm run check`, server tests `27/27` (`7.13s`), client tests `20/20` (`2.82s`).
