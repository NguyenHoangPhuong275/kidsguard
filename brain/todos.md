# Todos

## Phase 2 — Real Device Telemetry & Alerts

- [x] **01-android-agent-pairing** — Completed (`002_device_pairing.sql`, `devices.js` pairing/list/revoke + `createAgentAuthGuard`, `POST /api/usage` anti-poisoning & `mock -> agent` auto-switch, `adb-bridge.js`, and `PairDeviceDialog` / `Settings` / `ChildDetail` UI).
- [ ] **02-hourly-usage-and-schedule-alerts** — Add hourly/session usage table so `bedtime` and `school_time` rules generate real alerts.
- [x] **03-offline-device-monitor** — Completed (`server/src/jobs/offline-check.js` `runOfflineDeviceCheck` + overlap-guarded `startOfflineCheckScheduler` emitting deduped `device_offline` alerts).
- [x] **04-external-alert-channels** — Completed (`003_multi_platform_connectors.sql`, HKDF + AES-256-GCM `lib/crypto.js`, SSRF-guarded `telegram`/`discord`/`webhook` outbound alert channels + `nextdns`/`adguard_home` pull DNS connectors, `/api/connectors` CRUD/test/sync/deliveries, `jobs/connector-sync.js`, and Settings `ConnectorsSection` UI).

## Security & Product Backlog

- [ ] **05-encrypt-oauth-verifier** — Encrypt `oauth_flows.code_verifier` at rest in PostgreSQL.
- [ ] **06-registration-allowlist** — Add invite/allowlist gate before public production deployment.
- [x] **07-source-unlock-ui** — Completed (`PATCH /api/children/:id` `{ primary_source_locked: false }` + `ChildDetail` **Mở khóa tự động nguồn** bar).
- [x] **08-client-page-test-coverage** — Completed (`tests/client/`: 6 files / 70 tests covering `Overview`, `Children`, `ChildDetail`, `PairDeviceDialog`, `Rules`, `Alerts`, `Settings`, `Login`, `App` bootstrap/401/offline/`ErrorBoundary`, hooks, overlays, IME type-ahead, and charts).
