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

# Backend unit, Fastify HTTP, and real PostgreSQL 16 integration suite (38 tests, 10 suites)
# Uses embedded-postgres automatically when TEST_DATABASE_URL is unset
Set-Location server; npm test

# Frontend unit, hook, overlay, chart, and page tests (49 tests, 5 files)
Set-Location client; npm test

# Frontend production build (verifies 136 modules, lazy chunks, vendor splits, CSS, and 7 WOFF2 fonts)
Set-Location client; npm run build
```

- Run a focused client test: `Set-Location client; npx vitest run ../tests/client/pages.test.jsx`
- Run a focused server file: `Set-Location server; node --test ../tests/server/unit.test.js`

## Frontend Code Style, UI & Interaction Rules

- **JavaScript/JSX + plain CSS only:** Zero `.ts`/`.tsx` files, zero Tailwind, zero external chart libraries.
- **v6 Luminous Bento & Frosted Tactile Light visual system (`client/src/styles/tokens.css`, `brain/principles/light-editorial-anti-slop.md`):**
  - Palette: Luminous canvas `#f4f6fa`, Crisp White Bento cards `#ffffff`, `--kds-surface-2` `#f1f5f9`, frosted glass (`--kds-glass-bg: rgba(255, 255, 255, 0.80)`, `--kds-glass-popover: rgba(255, 255, 255, 0.94)`, `--kds-glass-blur: blur(18px) saturate(170%)`), 4-tier Slate ink (`#0f172a`, `#334155`, `#64748b`, `#94a3b8`), Brand Cobalt-Indigo (`#2563eb`, `--kds-accent-grad`), Emerald Safe (`#10b981`/`#047857`), Amber Warn (`#f59e0b`/`#b45309`), Rose-Coral Danger (`#e11d48`/`#be123c`).
  - Tactile depth & restraint: Use multi-layer soft ambient shadows (`--kds-shadow-card`, `--kds-shadow-popover`, `--kds-shadow-modal`, `--kds-shadow-toast`), organic radii (`10/12/18/22px`, `9999px` pills), and subtle frosted glass chrome — pure CSS surfaces without dead pointer-spotlight JS handlers, and zero dark-neon slop.
  - Typography: `font-weight` ceiling `600` (never `700`/`bold` on Vietnamese copy), integer `px` font sizes only, **7** self-hosted `.woff2`-only subsets in `client/src/styles/fonts.css` (`Be Vietnam Pro` 400/500/600 `vietnamese + latin` + `JetBrains Mono Variable` `latin` only; Vietnamese JetBrains Mono dropped). Use `.kds-num` (`Be Vietnam Pro` `tabular-nums`) for all UI numbers, dates, times, percentages, pagination, and weekday buttons (no slashed-zero `JetBrains Mono` on UI numbers); reserve `.kds-mono` strictly for Android package IDs, emails, and IANA timezones.
  - Keep `tokens.css` 100% live (**`112`** active `--kds-*` tokens, zero unused or undefined), respect the unified z-index scale (`--kds-z-header: 30 < --kds-z-sidebar: 40 < --kds-z-drawer: 60 < --kds-z-dialog: 100 < --kds-z-popover: 140 < --kds-z-toast: 180`), standardize breakpoints on `480 / 640 / 1040 / 1120 / 1200`px (`0` `600px` drift), and keep `.kds-avatar--lg` (`46×46px`, `border-radius: 13px`, `15px`) aligned with `ChildDetail`.
  - **Shared CSS chunk deduplication:** Share floating menu chrome via `client/src/styles/components/menu-base.css` imported in JS (`SelectMenu.jsx`, `ChildMenu.jsx`, `AccountMenu.jsx`) right before each component's `.css` — never via CSS `@import` (which inlines `menu-base.css` into every code-split chunk).
- **Portaled overlays, focus & shared interaction hooks (`brain/principles/focus-and-interaction-discipline.md`):**
  - **Zero native `<select>` anywhere** (`0` `<select>` in `client/src/**`). Power portaled (`createPortal(..., document.body)`) `<SelectMenu>`, `<ChildMenu>`, `<ChildSelect>`, `<TimezoneSelect>`, and `<AccountMenu>` with `client/src/hooks/useFloatingPopover.js`, `client/src/hooks/useListboxNavigation.js`, and `client/src/components/ui/floatingMenu.js` (`computeFloatingMenuStyle` viewport clamping + auto flip-up + `maxHeight`, shallow `areFloatingPositionsEqual` bailout, capture-phase `Escape` with `stopImmediatePropagation()`, `openedViaKeyboardRef` blur on mouse close, JSX `inert={isClosing}` during `150ms` exit, `onMouseDown` preventDefault on non-interactive chrome, and `RouteCloseWatcher`/resize/external-scroll close). Expose `.value` on `<SelectMenu>`'s labelled `<button role="combobox">` and scope inline toolbar widths (`width: auto; min-width: 228px;`) so options never clip.
  - Always keep `:focus { outline: none; }` before `:focus-visible` in `base.css`, single flush focus rings (`outline-offset: 0`) on inputs/triggers, SVG `:focus-visible` on inner `<rect>` shapes, `.kds-switch__track` focus, and `.kds-card { overflow: visible }` for `.kds-table-wrap` inset focus rings.
  - Share modal lifecycle across portaled `<Dialog>` and mobile `<Sidebar>` via `client/src/hooks/useFocusTrapAndScrollLock.js` (ref-counted `document.body` scroll-lock with scrollbar-width `padding-right` compensation, visibility-filtered `Tab` trapping onto `container` when `busy` disables all controls and `nodes.length === 0`, `defaultPrevented` `Escape` guard, and conditional focus restore). `<Dialog>` keys lifecycle strictly to `[open]` (`busyRef`), snapshots `title`/`footer`/`children`/`size`/`tone` during `180ms` closing (`inert`, omit `role`/`aria-modal`), and skips focusing checkboxes/radios on mount.
  - Add `noValidate` to all `<form>` elements and reset modal form state synchronously by open/entity key.
- **Motion, resilience & zero-jank data flow (`brain/principles/tactile-editorial-motion.md`, `brain/principles/zero-jank-data-and-layout.md`):**
  - Use fluid motion tokens (`--kds-ease-out: cubic-bezier(0.16, 1, 0.3, 1)`, `--kds-ease-spring: cubic-bezier(0.34, 1.45, 0.64, 1)`, `--kds-ease-smooth`, `160/260/360ms`), zero permanent idle `will-change`, and complete `prefers-reduced-motion: reduce` (`scroll-behavior: auto !important` + static banner pulse dot).
  - Keep single-layer Bento entrance: `.kds-page-stage` runs opacity-only `180ms` `kds-page-enter` (zero `transform`), while Bento bands run staggered `kds-band-rise`. Measure `Sidebar` / `SegmentedControl` sliding indicators via `getBoundingClientRect()` deltas; in `SegmentedControl`, split `[activeIndex, optionsKey]` `useLayoutEffect` from a mount-only `useEffect` (`fonts.ready` once + `ResizeObserver` skipping `firstCallback` + bailout preserving `.kds-segment__thumb--animated`). Never attach `opacity` keyframe animations to persistent unread badges (`.kds-sidebar__count`, `.kds-header__bell-badge` stay static `#e11d48` `opacity: 1`).
  - Keep `html { overflow-y: auto; }` (never `overflow-y: scroll; scrollbar-gutter: stable;`), centered `.kds-btn:active` `scale(0.97)`, `44px` standard controls (`::after` tap targets on compact `38px`/`36px` triggers), weight-stable `500` nav/segments, and fixed-width `.kds-switch__label` (`min-width: 58px`).
  - Wrap lazy `<Routes>` in `App.jsx` and `<Outlet />` in `AppLayout.jsx` (with retryable-lazy `AppLayout` + `PageLoadingFallback.jsx`) inside `client/src/components/ui/ErrorBoundary.jsx` (`resetKey={location.pathname}`).
  - Use `useAsyncData` (`loading` vs `refreshing` + request-seq guard + `useLayoutEffect` ref sync), filter-change-guarded concurrent-safe optimistic mutations (`Rules`, `Alerts` with inline tail-page clamp and `handleReadAll` disabled while `busyAlertIds.size > 0`), `useEffect`-based `demoCleared` reset (`Settings`), StrictMode-safe portaled `<Toast>` (`ToastProvider`/`useToast()`), `App.jsx` bootstrap guards (`childrenLoadedRef`/`unreadLoadedRef`, `/login` excluded from `includeUnread`), `ChildDetail` normalized `sourceOverride` Today KPI isolation, `Children` Bento card break at `<= 1120px`, and `preloadRoute` on hover/focus. Never pass `height="auto"` on `<svg>`.
- **Docked Frosted-Glass App Shell, cohesive panels & parent-facing Vietnamese copy (`brain/principles/domain-semantics-and-copy.md`):**
  - Desktop (`> 1040px`): Full-height sticky `236px` docked frosted Left App Rail (`Sidebar.jsx`, `56px` brand header aligned flush with topbar, 5 nav tabs + GPU vertical sliding pill + static `#e11d48` unread count + up to 5 Quick Child Profiles; bottom parent card hidden on desktop to avoid duplicating `<AccountMenu>`) paired with full-width docked sticky `56px` Frosted Topbar (`Header.jsx`, route title/breadcrumb + `.kds-num` family date pill with cached `Intl.DateTimeFormat` and midnight/`visibilitychange` refresh + `<ChildSwitcher>` + Alerts bell + portaled `<AccountMenu>` up to `184px`).
  - Consolidated Bento surfaces: Keep pages decomposed into focused modules (`client/src/components/{overview,children,rules}/`), using `16px` grid rhythm, unified segmented KPI strips (`Overview`, `Children`), docked cohort headers inside table cards, unified `ChildDetail` Command Card + stacked Rules/Devices side column, and unified `Rules` workspace card; use `flex: 1 0 auto` on stacked cohort panels so mobile rows never clip. Default `CohortHeroCard` `unreadAlertsCount = null` (never `0`) so real unread alerts sum accurately when `hasReal && hasDemo`.
  - Mobile (`<= 1040px`): `56px` Frosted Topbar + slide-over glass drawer (`role="dialog" aria-modal="true"` when open, JSX `inert` when closed, `useFocusTrapAndScrollLock`, focus `<aside tabIndex={-1}>`, mount-only `matchMedia('(min-width: 1041px)')` + route auto-close, `onCloseMobile()` before `onLogout()`).
  - Centralize domain helpers in `client/src/utils/format.js`: `formatDataSource` (`Dữ liệu mẫu`/`Thiết bị trẻ`), `formatChildStatus` (`Đang theo dõi`/`Tạm dừng`/`Đã lưu trữ`), `formatDevicePlatform` (`Android`/`iOS`/`Dữ liệu mẫu`), `WARN_RATIO_THRESHOLD = 0.85` + rounding-invariant `computeQuotaMetrics` (never derive `warn` from rounded `%` or override explicit `warn={false}` in `RadialQuotaRing`), `getAlertSeverityTone` (`'critical' -> 'danger'`, `'warning' -> 'warn'`, else `'accent'`), `partitionChildrenByDemo`, and `getAppLimitStatus`.
  - Keep copy scannable, deduplicated, and honest about alert-only rules; ban developer AND roadmap jargon (`Phase 1`, `Phase 2`, `Top app`, `foreground`, `Calendar grid`, `audit log`, `redact`, `target_package`, `backend`, `usage`, `MVP`, `dashboard`, `OAuth`, `base32`, `POST /api/usage`, `is_demo`) from parent-facing JSX.

## Backend Security, SQL & Schema Rules

- **Schema invariants (`database/migrations/001_init.sql`):** `BIGINT` identity IDs, `TEXT`, `TIMESTAMPTZ`, composite FKs, PG15+ column-level `ON DELETE SET NULL`, partial unique indexes, `app_usage_daily_date_idx`, covering `alerts_parent_read_created_idx ... INCLUDE (child_id)`, and partial `audit_logs_child_created_idx ... WHERE child_id IS NOT NULL` (verified by `tests/server/unit.test.js`; unused `rules_child_type_idx`/`alerts_child_created_idx` removed).
- **Transactions & pooling (`server/src/db.js`, `scripts/migrate.js`):** Attach a temporary `client.on('error', ...)` listener after `pool.connect()` (removed in `finally`) because `pool.on('error')` only catches idle clients; set `destroyClient = true` and call `client.release(destroyClient)` if client `'error'` fires, `BEGIN` fails, or `ROLLBACK` throws. Keep pool timeouts (`statement_timeout`, `query_timeout`, passing `0` overrides in `migrate.js`/`dev-local.js`), TCP `keepAlive`, and startup pool leak guards in `server/src/index.js`.
- **SQL performance & concurrency:** Lock `parents` with `FOR NO KEY UPDATE` (not `FOR UPDATE`) in `services/auth.js` and `services/demo-seed.js` so concurrent child `DELETE` cascades never deadlock (`40P01`). Batch alert writes with `unnest(...)`, wrap paired-tuple `unnest` in `SELECT DISTINCT` (`fetchUsageForChildDates`), use single-CTE scans in `services/usage.js`, use single-CTE `queryPaginatedList` (`alerts.js`, `audit.js`), fold `overview.js` Wave 1 and `children.js` `getChildDetail` `3 -> 1` query + `LEFT JOIN` active `daily_limit` rules, guard session `last_seen_at` updates with a timestamp recheck, and run sequential 1-connection deletes in `jobs/cleanup.js`.
- **Auth, validation & privacy:** Register `guards.requireAuth` and `guards.requireAuthenticatedMutation` in Fastify `onRequest` (never `preHandler`) on all 21 protected routes so auth/CSRF execute before JSON body parsing and AJV validation; enforce `coerceTypes: false` on JSON bodies (`true` for querystring/params) via custom `buildValidator` in `server/src/index.js`; map PG `22021` (NUL byte) -> `400 VALIDATION_ERROR` (`lib/errors.js`) and reject `\0` in validators (`lib/validation.js`); reject empty compiled RSA JWKS before mutating cache/cooldown (`auth/google.js`); validate ID-token `exp`/`iat`/`nbf`, `timingSafeEqualStrings` `nonce`, and `isValidHttpUrl` (`<= 500`) `picture`; use LRU `dateFormatterCache` rejecting raw offsets (`lib/timezone.js`); hash `HttpOnly` session cookies (`SameSite=Lax`), enforce constant-time HMAC CSRF, `bodyLimit: 64 KiB`, Pino header redaction, PII + `ArrayBuffer`/camelCase audit redaction before child deletion, and `RETENTION_USAGE_DAYS` pruning in `jobs/cleanup.js`.
- **Production fail-fast (`server/src/config.js`):** Reject `DEMO_MODE=true`, `TRUST_PROXY=true`/wildcard CIDRs (`0.0.0.0/0`, `::/0`, `::ffff:0:0/96`)/numeric hop counts, non-HTTPS public `APP_ORIGIN` (allowing `'[::1]'`), cross-origin `GOOGLE_REDIRECT_URI`, or short `CSRF_SECRET` in production.

## Build, Docker & Deployment

- `server/Dockerfile`: pinned `node:22.14-alpine`, non-root `USER node`, `npm ci --omit=dev && npm cache clean --force`, `COPY database/migrations` only, `exec node src/index.js` for PID 1 `SIGTERM` graceful shutdown; `.dockerignore` excludes `brain`.
- `client/Dockerfile` + `client/nginx.conf`: pinned `node:22.14-alpine` multi-stage build into `nginxinc/nginx-unprivileged:1.27-alpine` on port `8080`, `client_max_body_size 64k`, `gzip on` (including `text/javascript`), `upstream api_backend` with `keepalive 16`, `$scheme` forwarded proto (no spoofable `X-Forwarded-Proto`), `proxy_hide_header Cache-Control` + CORP + security headers on `/api/`, immutable `1y` cache on `/assets/` **without `always`** (so `404`s are never cached 1 year; `always` kept on security headers), and `no-cache` on `/`.
- `docker-compose.yml`: derives container `DATABASE_URL` from `POSTGRES_*` (`@db:5432`, URL-safe password) and isolates `DOCKER_APP_ORIGIN`, `DOCKER_TRUST_PROXY`, and `DOCKER_GOOGLE_REDIRECT_URI` from local-dev `.env`.
- `client/vite.config.js`: pins `cacheDir` to `client/node_modules/.vite`, splits `vendor-react` + `vendor-router`, and gates test-only aliases behind `process.env.VITEST`.

## Commit & PR Guidelines

- Follow Conventional Commits (`type(scope): Subject` in imperative present tense, capitalized, `<= 70` chars, no trailing period, with body explaining what and why).
- Never commit `.env`, `.env.*` (except `.env.example`), `node_modules/`, `client/dist/`, or `.local-pgdata/`.
- Before committing, verify `server`: `npm run check` + `npm test`, and `client`: `npm test` + `npm run build`.
