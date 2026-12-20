# Architecture and Invariants

- **Monorepo layout (no root `package.json`):**
  - `server/` — Fastify 5 ESM API (`src/{auth,connectors,jobs,lib,routes,schemas,scripts,services}`), Node `>=22`.
  - `client/` — React 19 + Vite 6 JSX SPA (`src/{api,components,hooks,pages,routes,styles,utils}`), plain `kds-` BEM CSS.
  - `database/migrations/001_init.sql` — Single authoritative PostgreSQL 16/17 MVP schema.
  - `tests/{server,client}/` — `node:test` (27 tests) + `vitest` (24 tests).
- **Hard stack constraints (`MVP.md`):**
  - Plain JavaScript/JSX only (zero `.ts`/`.tsx`).
  - Plain CSS with `kds-` BEM prefix only (zero Tailwind, CSS-in-JS, or chart libraries).
  - Same-origin API under `/api` (Vite dev proxy `:5173 → :3000`, Nginx `/api/` proxy `:8080 → api:3000`).
- **Hard data invariants:**
  - `BIGINT GENERATED ALWAYS AS IDENTITY` IDs everywhere; `TIMESTAMPTZ` only; `TEXT` only (no `VARCHAR`/`CHAR`/`SERIAL`).
  - Composite FKs lock cross-child/cross-parent integrity (`(device_id, child_id)`, `(child_id, parent_id)`).
  - PG15+ column-level `ON DELETE SET NULL (device_id)` and `ON DELETE SET NULL (rule_id)` on `alerts`.
  - Partial unique indexes: `children_demo_unique_idx`, `rules_active_daily_limit_idx`, `rules_active_app_rule_idx`, `alerts_dedupe_key_idx`, `sessions_revoked_at_idx`.
- **Route code splitting:** `client/src/routes/loaders.js` + `App.jsx` lazy-load all 7 pages; `vite.config.js` splits `vendor-react` and `vendor-router`.
