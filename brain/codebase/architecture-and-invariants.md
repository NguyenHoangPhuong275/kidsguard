# Architecture and Invariants

- **Monorepo layout (no root `package.json`):**
  - `server/` — Fastify 5 ESM API (`src/{auth,connectors,jobs,lib,routes,schemas,scripts,services}`), Node `>=22`.
  - `client/` — React 19 + Vite 6 JSX SPA (`src/{api,components,hooks,pages,routes,styles,utils}`), plain `kds-` BEM CSS.
  - `database/migrations/001_init.sql` — Single authoritative PostgreSQL 16/17 MVP schema.
  - `tests/{server,client}/` — `node:test` (`38` tests, `10` suites) + `vitest` (`49` tests, `5` files).
- **Hard stack constraints (`MVP.md`):**
  - Plain JavaScript/JSX only (zero `.ts`/`.tsx`).
  - Plain CSS with `kds-` BEM prefix only (zero Tailwind, CSS-in-JS, or chart libraries).
  - Same-origin API under `/api` (Vite dev proxy `:5173 → :3000`, Nginx `/api/` proxy `:8080 → api:3000`).
- **Hard data invariants:**
  - `BIGINT GENERATED ALWAYS AS IDENTITY` IDs everywhere; `TIMESTAMPTZ` only; `TEXT` only (no `VARCHAR`/`CHAR`/`SERIAL`).
  - Composite FKs lock cross-child/cross-parent integrity (`(device_id, child_id)`, `(child_id, parent_id)`).
  - PG15+ column-level `ON DELETE SET NULL (device_id)` and `ON DELETE SET NULL (rule_id)` on `alerts`.
  - Key indexes: partial uniques (`children_demo_unique_idx`, `rules_active_daily_limit_idx`, `rules_active_app_rule_idx`, `alerts_dedupe_key_idx`, `sessions_revoked_at_idx`), `app_usage_daily_date_idx`, covering `alerts_parent_read_created_idx ... INCLUDE (child_id)`, and partial `audit_logs_child_created_idx ... WHERE child_id IS NOT NULL` (unused `rules_child_type_idx`/`alerts_child_created_idx` dropped).
- **Route code splitting, resilience & shared UI structure:**
  - `client/src/routes/loaders.js` + `App.jsx` lazy-load all 7 pages plus retryable-lazy `AppLayout`, wrapped in `<ErrorBoundary resetKey={pathname}>`.
  - `vite.config.js` splits `vendor-react`/`vendor-router` and gates test-only aliases behind `process.env.VITEST`.
  - Shared overlay/modal hooks (`client/src/hooks/{useFloatingPopover,useListboxNavigation,useFocusTrapAndScrollLock}.js`), `floatingMenu.js`, `PageLoadingFallback.jsx`, JS-imported `menu-base.css`, and decomposed page modules under `components/{overview,children,rules}/`.
