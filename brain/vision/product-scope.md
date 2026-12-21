# Product Scope

- KidsGuard is a parental monitoring dashboard tracking children's device and app usage across one family account.
- **Frozen MVP baseline:** `MVP.md` defines the Phase 1 baseline; do not edit `MVP.md` or regress Phase 1 invariants.
- **Phase 1 MVP (shipped):** Google OAuth login, children CRUD, idempotent demo seed, Overview & ChildDetail analytics, rules CRUD + instant evaluator (`daily_limit`, `app_limit`, `app_block`), alerts ledger, settings & account/demo cleanup, backend audit logging.
- **Phase 2 Real Android Data (shipped):** `002_device_pairing.sql` (`device_pairing_codes`), pairing/list/revoke APIs + `createAgentAuthGuard`, anti-poisoning `POST /api/usage` ingestion with one-time `mock -> agent` auto-switch, `jobs/offline-check.js`, zero-dependency `scripts/adb-bridge.js` (`npm run adb:sync`), and `PairDeviceDialog` / `Settings` / `ChildDetail` pairing & revocation UI.
- **Phase 3 Multi-Platform Bridges, Browser Extension & External Connectors (shipped):** `003_multi_platform_connectors.sql` (7 real device platforms `android`/`ios`/`windows`/`macos`/`linux`/`web`/`router`, `platform_connectors`, `connector_deliveries`, `'connector'` audit target), shared zero-dep `bridge-client.js`, live CLIs (`adb:sync`, `windows:sync`, `desktop:sync`, `ios:sync`), Manifest V3 `extensions/browser-tracker/`, SSRF-guarded outbound alert channels (`telegram`, `discord`, `webhook` HMAC-SHA256) & pull DNS connectors (`nextdns`, `adguard_home`), `primary_source_locked` unlock, and Settings Connectors Hub UI.
- **Honest boundaries:**
  - Rules generate in-dashboard alerts (optionally forwarded to enabled Telegram/Discord/Webhook connectors); they do not block apps or lock devices, and DNS connectors (`nextdns`/`adguard_home`) are read-only (`applyRule` throws `UNSUPPORTED_OPERATION`).
  - `bedtime` and `school_time` store reference schedules only because `app_usage_daily` is day-aggregated.
  - Real child data (`is_demo = false`) and demo data (`is_demo = true`) are never merged in totals or summaries; demo and archived children cannot pair devices or bind connectors.
  - `primary_source` (`mock` vs `agent`) prevents double-counting across sources; manual edits set `primary_source_locked = true`, which parents can explicitly unlock (`primary_source_locked: false`).
