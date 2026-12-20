# Local Dev and Testing Gotchas

- **Zero-Docker local stack:** Run `Set-Location server; npm run dev:stack` (`server/src/scripts/dev-local.js --with-client`). Boots embedded PostgreSQL 16 (`.local-pgdata/pg16`), runs `001_init.sql` + `002_device_pairing.sql`, launches a loopback RS256 OIDC emulator (blocked fail-fast when `NODE_ENV=production`), starts Fastify `:3000`, and starts Vite `:5173`.
- **Android ADB Bridge local sync:** Run `Set-Location server; npm run adb:sync -- --pair-code XXXX-XXXX` (or `--dry-run --days 7` / `--watch 300`); persists `.local-agent-token.json` at repo root (`0600`, gitignored). Never commit `.local-agent-token.json`.
- **Server tests need no Docker:** `tests/server/helpers/pg-harness.js` automatically starts an ephemeral `embedded-postgres` 16 instance when `TEST_DATABASE_URL` is unset, resolved via `serverRequire.resolve('embedded-postgres')`.
- **PowerShell 5.1 shell rules:** Do not use `&&` or `||`; chain with `;` and check `$LASTEXITCODE`.
- **Vitest cache isolation:** `client/vite.config.js` sets `cacheDir: path.resolve(clientNodeModules, '.vite')` because `test.dir` points to `../tests/client`; without it, Vitest creates a stray repo-root `node_modules/`.
- **Vitest global stub cleanup & jsdom stubs:** Always pair `vi.stubGlobal('fetch', ...)` with `vi.unstubAllGlobals()` in `afterEach` (`tests/client/api-client.test.js`); `vi.restoreAllMocks()` does not undo `stubGlobal` in Vitest 3. Stub `window.scrollTo` in `tests/client/setup.js` to keep jsdom output at `0` stderr on route/pagination scroll-top.
- **React 19 `SyntheticKeyboardEvent` IME gotcha:** React `onKeyDown` does not proxy `isComposing` onto the synthetic event (`event.isComposing` is `undefined`); always check BOTH `event.isComposing`/`event.keyCode === 229` and `event.nativeEvent?.isComposing`/`event.nativeEvent?.keyCode === 229` (+ `'Process'`/`'Dead'`).
- **React StrictMode double mount:** In dev, `<StrictMode>` invokes mount effects twice (first request aborted cleanly); check network waterfalls in production builds or filter aborted calls.
- **Vitest `getByText` collisions:** Keep share-bar legends combined (`{c.display_name} · ...`) so `getByText('Bé Thật')` matches only the child card link in `tests/client/pages.test.jsx`.
- **Clean up local DB artifacts:** Remove `.local-pgdata/` when resetting local state and verify `ORPHAN_POSTGRES=0`.
