# AGENTS.md

## Project Overview

KidsGuard is a same-origin parental monitoring dashboard (Phase 1 MVP) for viewing children's device and app usage with strict separation between real child profiles (`is_demo = false`) and demo profiles (`is_demo = true`).

- **Frontend (`client/`):** React 19 + Vite 6, plain JavaScript/JSX (no TypeScript), React Router 7, plain CSS (`kds-` BEM, v6 **Luminous Bento & Frosted Tactile Light** theme), custom SVG charts (`RadialQuotaRing`, `UsageChart`, `DailyHeatmap`, `AppRanking`, `QuotaBullet`), self-hosted WOFF2 fonts (`Be Vietnam Pro` + `JetBrains Mono Variable`).
- **Backend (`server/`):** Node.js 22+ ESM + Fastify 5, JSON Schema validation, `@fastify/helmet`, `@fastify/rate-limit`, `@fastify/cookie`, `pg`.
- **Database (`database/`):** PostgreSQL 16/17 pure SQL migration (`database/migrations/001_init.sql`) executed under `pg_advisory_lock`.
- **Tests (`tests/`):** `node:test` (`tests/server/*.test.js`, auto-booted embedded PostgreSQL 16) + `vitest` (`tests/client/*.test.{js,jsx}`).
- **Knowledge Vault (`brain/`):** Persistent Obsidian vault documenting durable engineering principles, codebase gotchas, audits, and backlog.

## Agent Workflow & Persistent Memory (`brain/`)

- **Before changing code:** Read `brain/index.md` and the relevant notes under `brain/principles/` and `brain/codebase/`.
- **Frozen specification:** Do not edit `MVP.md` or expand beyond Phase 1 MVP scope. Preserve Phase 2 placeholder files (`server/src/routes/devices.js`, `server/src/services/devices.js`, `server/src/jobs/offline-check.js`).
- **After non-trivial work or bug fixes:** Persist durable lessons into `brain/` (one topic per lowercase hyphenated file, `< 50` lines, `# Title` with no YAML frontmatter, bullets over prose) and update `brain/index.md` + category index (`brain/principles.md`, `brain/delegation.md`, `brain/plans/index.md`).

## Setup & Development Commands

No root `package.json` exists; run commands inside `server/` or `client/`. On Windows PowerShell 5.1, chain commands with `;` (never `&&` or `||`).

```powershell
# Install dependencies (first time)
Set-Location server; npm install
Set-Location ..\client; npm install

# Zero-Docker full local stack (Embedded PostgreSQL 16 + migrations + OIDC emulator + API :3000 + Vite :5173)
Set-Location ..\server; npm run dev:stack

# Split terminals (optional)
Set-Location server; npm run dev:local
Set-Location client; npm run dev

# Existing PostgreSQL workflow
Set-Location server; npm run migrate; npm run dev
```

- Local embedded Postgres persists in `.local-pgdata/` (gitignored). Delete `.local-pgdata/` to reset local state.
- `dev-local.js` fails fast when `NODE_ENV=production`.

## Testing & Verification Commands

```powershell
# Backend recursive syntax check (all server/src/**/*.js)
Set-Location server; npm run check

# Backend unit, Fastify HTTP, and real PostgreSQL 16 integration suite (27 tests)
# Uses embedded-postgres automatically when TEST_DATABASE_URL is unset
Set-Location server; npm test

# Frontend unit, chart, and page tests (24 tests)
Set-Location client; npm test

# Frontend production build (verifies lazy chunks, vendor splits, CSS, and 8 WOFF2 fonts)
Set-Location client; npm run build
```

- Run a focused client test: `Set-Location client; npx vitest run ../tests/client/pages.test.jsx`
- Run a focused server file: `Set-Location server; node --test ../tests/server/unit.test.js`

## Frontend Code Style, UI & Interaction Rules

- **JavaScript/JSX + plain CSS only:** Zero `.ts`/`.tsx` files, zero Tailwind, zero external chart libraries.
- **v6 Luminous Bento & Frosted Tactile Light visual system (`client/src/styles/tokens.css`, `brain/principles/light-editorial-anti-slop.md`):**
  - Palette: Luminous canvas `#f4f6fa`, Crisp White Bento cards `#ffffff`, `--kds-surface-2` `#f1f5f9`, frosted glass (`--kds-glass-bg: rgba(255, 255, 255, 0.80)`, `--kds-glass-popover: rgba(255, 255, 255, 0.94)`, `--kds-glass-blur: blur(18px) saturate(170%)`), 4-tier Slate ink (`#0f172a`, `#334155`, `#64748b`, `#94a3b8`), Brand Cobalt-Indigo (`#2563eb`, `--kds-accent-grad`), Emerald Safe (`#10b981`/`#047857`), Amber Warn (`#f59e0b`/`#b45309`), Rose-Coral Danger (`#e11d48`/`#be123c`).
  - Tactile depth & restraint: Use multi-layer soft ambient shadows (`--kds-shadow-card`, `--kds-shadow-popover`, `--kds-shadow-modal`, `--kds-shadow-toast`), organic radii (`10/12/18/22px`, `9999px` pills), subtle frosted glass chrome, and optional `Card` pointer spotlight — no flat archival v4/v5 restriction, and zero dark-neon slop.
  - Typography: `font-weight` ceiling `600` (never `700`/`bold` on Vietnamese copy), integer `px` font sizes only, self-hosted `.woff2`-only `vietnamese + latin` subsets in `client/src/styles/fonts.css`. Use `.kds-num` (`Be Vietnam Pro` `tabular-nums`) for all UI numbers, dates, times, percentages, pagination, and weekday buttons (no slashed-zero `JetBrains Mono` on UI numbers); reserve `.kds-mono` strictly for Android package IDs, emails, and IANA timezones.
  - Keep `tokens.css` 100% live (`120` active `--kds-*` tokens, zero unused or undefined) and respect the unified z-index scale (`--kds-z-header: 30 < --kds-z-sidebar: 40 < --kds-z-drawer: 60 < --kds-z-dialog: 100 < --kds-z-popover: 140 < --kds-z-toast: 180`).
- **Portaled overlays, focus & interaction discipline (`brain/principles/focus-and-interaction-discipline.md`):**
  - **Zero native `<select>` anywhere** (`0` `<select>` in `client/src/**`). Use portaled (`createPortal(..., document.body)`) `<SelectMenu>`, `<ChildMenu>`, `<ChildSelect>`, `<TimezoneSelect>`, and `<AccountMenu>` with `getBoundingClientRect()` viewport clamping + auto flip-up, capture-phase `Escape` (`stopImmediatePropagation()` so closing a modal dropdown never closes its parent `<Dialog>`), `openedViaKeyboardRef` (blur on mouse close for zero stuck `:focus-visible`), `inert` during `150ms` exit, `onMouseDown` preventDefault on non-interactive chrome, and route/resize/external-scroll close. Expose `.value` on `<SelectMenu>`'s labelled `<button role="combobox">` and scope inline toolbar widths (`width: auto; min-width: 228px;`) so options never clip.
  - Always keep `:focus { outline: none; }` before `:focus-visible` in `base.css`, single flush focus rings (`outline-offset: 0`) on inputs/triggers, SVG `:focus-visible` on inner `<rect>` shapes, `.kds-switch__track` focus, and `.kds-card { overflow: visible }` for `.kds-table-wrap` inset focus rings.
  - Portal `<Dialog>` to `document.body`; key scroll-lock/focus effect strictly to `[open]` (`busyRef`), compensate `document.body` `padding-right` by `window.innerWidth - document.documentElement.clientWidth`, snapshot `title`/`footer`/`children`/`size`/`tone` during `180ms` closing (`inert`, omit `role`/`aria-modal`), trap `Tab` onto `container` when `busy` disables all controls (`nodes.length === 0`), and skip focusing checkboxes/radios on mount.
  - Add `noValidate` to all `<form>` elements and reset modal form state synchronously by open/entity key.
- **Motion, scrollbar & zero-jank data flow (`brain/principles/tactile-editorial-motion.md`, `brain/principles/zero-jank-data-and-layout.md`):**
  - Use fluid motion tokens (`--kds-ease-out: cubic-bezier(0.16, 1, 0.3, 1)`, `--kds-ease-spring: cubic-bezier(0.34, 1.45, 0.64, 1)`, `--kds-ease-smooth`, `160/260/360ms`).
  - Keep single-layer Bento entrance: `.kds-page-stage` runs opacity-only `180ms` `kds-page-enter` (zero `transform`), while Bento bands run staggered `kds-band-rise`. Measure `Sidebar` / `SegmentedControl` sliding indicators via `getBoundingClientRect()` deltas + `fonts.ready`/resize snap. Never attach `opacity` keyframe animations to persistent unread badges (`.kds-sidebar__count`, `.kds-header__bell-badge` stay static `#e11d48` `opacity: 1`).
  - Keep `html { overflow-y: auto; }` (never `overflow-y: scroll; scrollbar-gutter: stable;` — avoids the `15px` Windows right-edge strip and `360px` mobile shrink), centered `.kds-btn:active` `scale(0.97)`, `44px` standard controls (`::after` tap targets on compact `38px`/`36px` triggers), weight-stable `500` nav/segments, and fixed-width `.kds-switch__label` (`min-width: 58px`).
  - Use `useAsyncData` (`loading` vs `refreshing` + request-seq guard), `inFlightCountRef` concurrent-safe optimistic mutations merging `PATCH` responses before deferred silent reloads (`Rules`, `Alerts`), portaled `<Toast>` feedback (`ToastProvider`/`useToast()`), `App.jsx` bootstrap guards (`childrenLoadedRef`/`unreadLoadedRef`), `ChildDetail` `sourceOverride` Today KPI isolation, `Children` Bento card break at `<= 1120px`, and `preloadRoute` on hover/focus. Never pass `height="auto"` on `<svg>`.
- **Docked Frosted-Glass App Shell, cohesive panels & parent-facing Vietnamese copy (`brain/principles/domain-semantics-and-copy.md`):**
  - Desktop (`> 1040px`): Full-height sticky `236px` docked frosted Left App Rail (`Sidebar.jsx`, `56px` brand header aligned flush with topbar, 5 nav tabs + GPU vertical sliding pill + static `#e11d48` unread count + up to 5 Quick Child Profiles; bottom parent card hidden on desktop to avoid duplicating `<AccountMenu>`) paired with full-width docked sticky `56px` Frosted Topbar (`Header.jsx`, route title/breadcrumb + `.kds-num` family date pill + `<ChildSwitcher>` + Alerts bell + portaled `<AccountMenu>` up to `184px`).
  - Consolidated Bento surfaces: Use `16px` grid rhythm, unified segmented KPI strips (`Overview`, `Children`), docked cohort headers inside table cards, unified `ChildDetail` Command Card (Hero + Controls + attached 3-KPI strip) with stacked Rules/Devices side column, and unified `Rules` workspace card; use `flex: 1 0 auto` (never `flex: 1` with `overflow: hidden`) on stacked cohort panels so mobile rows never clip.
  - Mobile (`<= 1040px`): `56px` Frosted Topbar + slide-over glass drawer (`role="dialog" aria-modal="true"` when open, `inert` when closed, `Tab` trap, focus `<aside tabIndex={-1}>`, `matchMedia('(min-width: 1041px)')` + route auto-close, scrollbar-width lock compensation, `onCloseMobile()` before `onLogout()`).
  - Format sources via `formatDataSource` (`Dữ liệu mẫu`/`Thiết bị trẻ`), statuses via `formatChildStatus` (`Đang theo dõi`/`Tạm dừng`/`Đã lưu trữ`), platforms via `formatDevicePlatform` (`Android`/`iOS`/`Dữ liệu mẫu`), and unify quota warning threshold to `0.85` across `Overview`, `ChildDetail`, `QuotaBullet`, and `RadialQuotaRing`.
  - Keep copy scannable, deduplicated, and honest about alert-only rules; ban developer AND roadmap jargon (`Phase 1`, `Phase 2`, `Top app`, `foreground`, `Calendar grid`, `audit log`, `redact`, `target_package`, `backend`, `usage`, `MVP`, `dashboard`, `OAuth`, `base32`, `POST /api/usage`, `is_demo`) from parent-facing JSX.

## Backend Security, SQL & Schema Rules

- **Schema invariants (`database/migrations/001_init.sql`):** `BIGINT` identity IDs, `TEXT`, `TIMESTAMPTZ`, composite FKs, PG15+ column-level `ON DELETE SET NULL`, and partial unique indexes verified by `tests/server/unit.test.js`.
- **Transactions & pooling (`server/src/db.js`):** Always pass `destroyClient = true` to `client.release(destroyClient)` if `ROLLBACK` throws. Keep pool timeouts (`statement_timeout`, `query_timeout`) and TCP `keepAlive`.
- **SQL performance:** Batch alert writes with `unnest(...)`, use paired-tuple `unnest` in `fetchUsageForChildDates`, use single-CTE scans in `services/usage.js`, use `COUNT(*) OVER()` for paginated lists, and fold 1-to-1 `daily_limit` rules via `LEFT JOIN`.
- **Auth & privacy:** OAuth state/nonce/PKCE, RS256 JWKS with cached `KeyObject` map and post-success refresh cooldown, hashed `HttpOnly` session cookies (`SameSite=Lax`), constant-time HMAC CSRF on all mutations, `bodyLimit: 64 KiB`, Pino header redaction, PII audit redaction before child deletion, and `RETENTION_USAGE_DAYS` pruning in `jobs/cleanup.js`.
- **Production fail-fast (`server/src/config.js`):** Reject `DEMO_MODE=true`, `TRUST_PROXY=true`, non-HTTPS public `APP_ORIGIN`, or short `CSRF_SECRET` in production.

## Build, Docker & Deployment

- `server/Dockerfile`: non-root `USER node`, `npm ci --omit=dev && npm cache clean --force`, `COPY database/migrations` only, `exec node src/index.js` for PID 1 `SIGTERM` graceful shutdown.
- `client/Dockerfile` + `client/nginx.conf`: multi-stage build into `nginxinc/nginx-unprivileged:1.27-alpine` on port `8080`, `gzip on`, `upstream api_backend` with `keepalive 16`, `proxy_hide_header Cache-Control` + security headers on `/api/`, immutable `1y` cache on `/assets/`, `no-cache` on `/`.
- `docker-compose.yml`: derives container `DATABASE_URL` from `POSTGRES_*` (`@db:5432`) and isolates `DOCKER_TRUST_PROXY` / `DOCKER_GOOGLE_REDIRECT_URI` from local-dev `.env`.
- `client/vite.config.js`: pins `cacheDir` to `client/node_modules/.vite` and splits `vendor-react` + `vendor-router`.

## Commit & PR Guidelines

- Follow Conventional Commits (`type(scope): Subject` in imperative present tense, capitalized, `<= 70` chars, no trailing period, with body explaining what and why).
- Never commit `.env`, `.env.*` (except `.env.example`), `node_modules/`, `client/dist/`, or `.local-pgdata/`.
- Before committing, verify `server`: `npm run check` + `npm test`, and `client`: `npm test` + `npm run build`.
