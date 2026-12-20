# Product Scope

- KidsGuard is a parental monitoring dashboard tracking children's device and app usage across one family account.
- **Frozen spec:** `MVP.md` defines Phase 1 scope; do not expand scope or edit `MVP.md`.
- **Phase 1 MVP (shipped):** Google OAuth login, children CRUD, idempotent demo seed, Overview & ChildDetail analytics, rules CRUD + instant evaluator (`daily_limit`, `app_limit`, `app_block`), alerts ledger, settings & account/demo cleanup, backend audit logging.
- **Honest boundaries:**
  - Rules generate dashboard alerts only; they do not block apps or lock devices.
  - `bedtime` and `school_time` store reference schedules only because `app_usage_daily` is day-aggregated.
  - Real child data (`is_demo = false`) and demo data (`is_demo = true`) are never merged in totals or summaries.
  - `primary_source` (`mock` vs `agent`) prevents double-counting across sources; manual edits set `primary_source_locked = true`.
- **Phase 2 placeholders kept intentionally:** `server/src/routes/devices.js`, `server/src/services/devices.js`, `server/src/jobs/offline-check.js`.
