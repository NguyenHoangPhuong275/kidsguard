# Encode Lessons in Structure

- Prefer runtime guards, static checks, schema constraints, and unit/E2E assertions over prose reminders.
- **Already encoded structurally in KidsGuard:**
  - `tests/server/unit.test.js` enforces `001_init.sql` forbidden types (`VARCHAR`, `SERIAL`, bare `TIMESTAMP`), composite FKs, and exclusion of Phase 2 tables.
  - `server/package.json` `"check"` recursively runs `node --check` on every `server/src/**/*.js` file.
  - `server/src/config.js` fails fast when `NODE_ENV=production` with `DEMO_MODE=true`, `TRUST_PROXY=true`, non-HTTPS `APP_ORIGIN`, or weak `CSRF_SECRET`.
  - `client/vite.config.js` pins `cacheDir` inside `client/node_modules/.vite` so Vitest never creates a stray repo-root `node_modules/`.
  - Headless Chrome E2E asserts `bodyBg`, zero card `box-shadow`, zero `font-weight >= 700`, zero SVG gradients, zero console/page/HTTP errors, and `scrollWidth <= 375` across all 6 mobile routes.
- When a defect repeats or causes silent UX regression, add an automated check first, then document the durable rule in [[principles]].
