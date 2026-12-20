# Todos

## Phase 2 — Real Device Telemetry & Alerts

- [ ] **01-android-agent-pairing** — Implement `device_pairing_codes`, QR/base32 flow, and `POST /api/usage` ingestion (`server/src/routes/devices.js`, `services/devices.js`).
- [ ] **02-hourly-usage-and-schedule-alerts** — Add hourly/session usage table so `bedtime` and `school_time` rules generate real alerts.
- [ ] **03-offline-device-monitor** — Implement `server/src/jobs/offline-check.js` for stale device sync detection.
- [ ] **04-external-alert-channels** — Add push, email, or Telegram alert delivery beyond in-dashboard alerts.

## Security & Product Backlog

- [ ] **05-encrypt-oauth-verifier** — Encrypt `oauth_flows.code_verifier` at rest in PostgreSQL.
- [ ] **06-registration-allowlist** — Add invite/allowlist gate before public production deployment.
- [ ] **07-source-unlock-ui** — Expose UI control to unlock `primary_source_locked` on child profiles.
- [x] **08-client-page-test-coverage** — Completed (`tests/client/`: 5 suites / 63 tests covering `Overview`, `Children`, `ChildDetail`, `Rules`, `Alerts`, `Settings`, `Login`, `App` bootstrap/401/offline/`ErrorBoundary`, hooks, overlays, IME type-ahead, and charts).
