# Encode Lessons in Structure

- Prefer runtime guards, static checks, schema constraints, and unit/E2E assertions over prose reminders.
- **Already encoded structurally in KidsGuard:**
  - `tests/server/unit.test.js` enforces `001_init.sql` and `002_device_pairing.sql` forbidden types (`VARCHAR`, `SERIAL`, bare `TIMESTAMP`), composite FKs, and required indexes; `adb-bridge.test.js` tests real Android 10–15 `dumpsys` parsing & CLI flags.
  - `server/package.json` `"check"` recursively runs `node --check` on every `server/src/**/*.js` file.
  - `server/src/config.js` fails fast when `NODE_ENV=production` with `DEMO_MODE=true`, wildcard/hop-count `TRUST_PROXY`, non-HTTPS public `APP_ORIGIN`, cross-origin `GOOGLE_REDIRECT_URI`, or weak `CSRF_SECRET`.
  - Fastify runs `requireAuth`, `requireAuthenticatedMutation`, and `createAgentAuthGuard` in `onRequest` (before body parsing) and enforces `coerceTypes: false` on JSON bodies via custom `buildValidator` (`server/src/index.js`).
  - `client/vite.config.js` pins `cacheDir` inside `client/node_modules/.vite` and gates test-only aliases behind `process.env.VITEST`.
  - Headless Chrome E2E + static audit enforce `0` page/console/HTTP errors, `0` `<select>`, `0` CSS `@import`, `112` live `--kds-*` tokens (`0` unused/`0` undefined), `0` `font-weight >= 700` outside `fonts.css`, `.kds-avatar--lg` `46×46px`, `SegmentedControl` thumb animation persistence, `dTop=0/dHeight=0`, and `0` horizontal overflow at `1440/1024/375/360px` across all 6 routes.
- When a defect repeats or causes silent UX regression, add an automated check first, then document the durable rule in [[principles]].
