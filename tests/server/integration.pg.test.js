import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

import {
  OAUTH_STATE_COOKIE_NAME,
  SESSION_COOKIE_NAME,
} from '../../server/src/auth/session.js';
import { loadConfig } from '../../server/src/config.js';
import { createDbPool } from '../../server/src/db.js';
import { buildApp } from '../../server/src/index.js';
import { runCleanup } from '../../server/src/jobs/cleanup.js';
import { runOfflineDeviceCheck } from '../../server/src/jobs/offline-check.js';
import { sha256Hex } from '../../server/src/lib/crypto.js';
import { formatDateInTimeZone, shiftDateString } from '../../server/src/lib/timezone.js';
import { runMigrations } from '../../server/src/scripts/migrate.js';
import { deleteChild } from '../../server/src/services/children.js';
import {
  deleteDemoDataForParent,
  seedDemoForParentIfNeeded,
} from '../../server/src/services/demo-seed.js';
import { startVirtualPostgres } from './helpers/pg-harness.js';

const execFileAsync = promisify(execFile);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const MIGRATE_SCRIPT = path.resolve(__dirname, '../../server/src/scripts/migrate.js');

const TEST_CSRF_SECRET = 'k'.repeat(40);
const APP_ORIGIN = 'http://localhost:5173';

function extractCookiePair(setCookieHeader, cookieName) {
  const list = Array.isArray(setCookieHeader) ? setCookieHeader : [setCookieHeader].filter(Boolean);
  for (const entry of list) {
    const first = String(entry).split(';')[0];
    if (first.startsWith(`${cookieName}=`)) return first;
  }
  return null;
}

describe('Real PostgreSQL 16 Virtual Environment — Migrations, Constraints & Full HTTP E2E', () => {
  let pgEnv;
  let adminPool;

  before(async () => {
    pgEnv = await startVirtualPostgres('kidsguard_e2e');
    adminPool = createDbPool(pgEnv.connectionString);
  });

  after(async () => {
    if (adminPool) await adminPool.end();
    if (pgEnv) await pgEnv.stop();
  });

  it('runs two parallel real child processes of migrate.js safely via pg_advisory_lock', async () => {
    const env = {
      ...process.env,
      NODE_ENV: 'test',
      DATABASE_URL: pgEnv.connectionString,
      CSRF_SECRET: TEST_CSRF_SECRET,
      APP_ORIGIN,
      DEMO_MODE: 'true',
    };

    const [p1, p2] = await Promise.all([
      execFileAsync(process.execPath, [MIGRATE_SCRIPT], { env }),
      execFileAsync(process.execPath, [MIGRATE_SCRIPT], { env }),
    ]);

    const combined = `${p1.stdout}\n${p2.stdout}`;
    assert.match(
      combined,
      /Applied migrations: 001_init\.sql, 002_device_pairing\.sql, 003_multi_platform_connectors\.sql/
    );
    assert.match(combined, /All migrations already applied\./);

    // Verify in-process idempotency too
    const applied = await runMigrations(adminPool);
    assert.deepEqual(applied, []);
  });

  it('enforces ALL PostgreSQL 16 schema constraints, composite FKs, and PG15+ column-level ON DELETE SET NULL', async () => {
    const pA = (
      await adminPool.query(
        `INSERT INTO parents (google_sub, email, name)
         VALUES ('db-sub-a', 'dba@example.com', 'DB Parent A') RETURNING id`
      )
    ).rows[0].id;
    const pB = (
      await adminPool.query(
        `INSERT INTO parents (google_sub, email, name)
         VALUES ('db-sub-b', 'dbb@example.com', 'DB Parent B') RETURNING id`
      )
    ).rows[0].id;

    // Case-insensitive unique email
    await assert.rejects(
      adminPool.query(
        `INSERT INTO parents (google_sub, email, name)
         VALUES ('db-sub-dup', 'DBA@EXAMPLE.COM', 'Dup')`
      ),
      (err) => err.code === '23505' && err.constraint === 'parents_email_lower_idx'
    );

    const cA = (
      await adminPool.query(
        `INSERT INTO children (parent_id, display_name, birth_year)
         VALUES ($1, 'Child A', 2015) RETURNING id`,
        [pA]
      )
    ).rows[0].id;
    const cB = (
      await adminPool.query(
        `INSERT INTO children (parent_id, display_name, birth_year)
         VALUES ($1, 'Child B', 2014) RETURNING id`,
        [pB]
      )
    ).rows[0].id;

    const dA = (
      await adminPool.query(
        `INSERT INTO devices (child_id, name, platform) VALUES ($1, 'Dev A', 'mock') RETURNING id`,
        [cA]
      )
    ).rows[0].id;
    const dB = (
      await adminPool.query(
        `INSERT INTO devices (child_id, name, platform) VALUES ($1, 'Dev B', 'mock') RETURNING id`,
        [cB]
      )
    ).rows[0].id;
    const rA = (
      await adminPool.query(
        `INSERT INTO rules (child_id, type, target_package, config)
         VALUES ($1, 'app_block', 'com.test.app', '{}'::jsonb) RETURNING id`,
        [cA]
      )
    ).rows[0].id;
    const rB = (
      await adminPool.query(
        `INSERT INTO rules (child_id, type, target_package, config)
         VALUES ($1, 'app_block', 'com.test.app', '{}'::jsonb) RETURNING id`,
        [cB]
      )
    ).rows[0].id;

    // 1. Cross-child device FK on app_usage_daily -> 23503
    await assert.rejects(
      adminPool.query(
        `INSERT INTO app_usage_daily (child_id, device_id, date, package_name, app_name, foreground_seconds, source)
         VALUES ($1, $2, '2026-12-20', 'com.x', 'X', 600, 'mock')`,
        [cA, dB]
      ),
      (err) => err.code === '23503'
    );

    // 2. Cross-parent alerts(child_id, parent_id) -> 23503
    await assert.rejects(
      adminPool.query(
        `INSERT INTO alerts (parent_id, child_id, type, severity, message)
         VALUES ($1, $2, 'daily_limit_exceeded', 'warning', 'wrong parent')`,
        [pA, cB]
      ),
      (err) => err.code === '23503'
    );

    // 3. Cross-child alerts(device_id, child_id) -> 23503
    await assert.rejects(
      adminPool.query(
        `INSERT INTO alerts (parent_id, child_id, device_id, type, severity, message)
         VALUES ($1, $2, $3, 'daily_limit_exceeded', 'warning', 'wrong device')`,
        [pA, cA, dB]
      ),
      (err) => err.code === '23503'
    );

    // 4. Cross-child alerts(rule_id, child_id) -> 23503
    await assert.rejects(
      adminPool.query(
        `INSERT INTO alerts (parent_id, child_id, rule_id, type, severity, message)
         VALUES ($1, $2, $3, 'blocked_app_used', 'critical', 'wrong rule')`,
        [pA, cA, rB]
      ),
      (err) => err.code === '23503'
    );

    // 5. PG15+ column-level ON DELETE SET NULL (device_id) & (rule_id) preserve alert + child_id
    const alertId = (
      await adminPool.query(
        `INSERT INTO alerts (parent_id, child_id, device_id, rule_id, type, severity, message)
         VALUES ($1, $2, $3, $4, 'blocked_app_used', 'critical', 'keep me') RETURNING id`,
        [pA, cA, dA, rA]
      )
    ).rows[0].id;

    await adminPool.query('DELETE FROM devices WHERE id = $1', [dA]);
    await adminPool.query('DELETE FROM rules WHERE id = $1', [rA]);
    const preserved = (
      await adminPool.query('SELECT child_id, device_id, rule_id FROM alerts WHERE id = $1', [alertId])
    ).rows[0];
    assert.equal(String(preserved.child_id), String(cA));
    assert.equal(preserved.device_id, null);
    assert.equal(preserved.rule_id, null);

    // 6. CHECK constraints: foreground_seconds > 90000, < 0, launch_count < 0, birth_year < 1990
    await assert.rejects(
      adminPool.query(
        `INSERT INTO app_usage_daily (child_id, device_id, date, package_name, app_name, foreground_seconds, source)
         VALUES ($1, $2, '2026-12-20', 'com.x', 'X', 90001, 'mock')`,
        [cB, dB]
      ),
      (err) => err.code === '23514'
    );
    await assert.rejects(
      adminPool.query(
        `INSERT INTO children (parent_id, display_name, birth_year) VALUES ($1, 'Old', 1989)`,
        [pA]
      ),
      (err) => err.code === '23514'
    );

    // 7. Rules CHECK: app_block/app_limit require target_package; daily_limit forbids target_package
    await assert.rejects(
      adminPool.query(
        `INSERT INTO rules (child_id, type, target_package, config) VALUES ($1, 'app_block', NULL, '{}'::jsonb)`,
        [cA]
      ),
      (err) => err.code === '23514'
    );
    await assert.rejects(
      adminPool.query(
        `INSERT INTO rules (child_id, type, target_package, config) VALUES ($1, 'daily_limit', 'com.bad', '{"minutes":60}'::jsonb)`,
        [cA]
      ),
      (err) => err.code === '23514'
    );

    // 8. Audit target_type CHECK (expanded in 003) allows 'connector' and rejects unknown values
    const connAudit = await adminPool.query(
      `INSERT INTO audit_logs (parent_id, target_type, action) VALUES ($1, 'connector', 'connector.created') RETURNING id`,
      [pA]
    );
    assert.ok(connAudit.rows[0].id);
    await assert.rejects(
      adminPool.query(
        `INSERT INTO audit_logs (parent_id, target_type, action) VALUES ($1, 'unknown_target', 'x')`,
        [pA]
      ),
      (err) => err.code === '23514'
    );

    // 9. Phase 2 device_pairing_codes composite FK (child_id, parent_id) + unique code_hash + cascade
    await assert.rejects(
      adminPool.query(
        `INSERT INTO device_pairing_codes (parent_id, child_id, code_hash, expires_at)
         VALUES ($1, $2, 'cross-parent-hash', now() + interval '10 minutes')`,
        [pA, cB]
      ),
      (err) => err.code === '23503'
    );
    await adminPool.query(
      `INSERT INTO device_pairing_codes (parent_id, child_id, code_hash, expires_at)
       VALUES ($1, $2, 'dup-pairing-hash', now() + interval '10 minutes')`,
      [pA, cA]
    );
    await assert.rejects(
      adminPool.query(
        `INSERT INTO device_pairing_codes (parent_id, child_id, code_hash, expires_at)
         VALUES ($1, $2, 'dup-pairing-hash', now() + interval '10 minutes')`,
        [pB, cB]
      ),
      (err) => err.code === '23505'
    );
  });

  it('handles concurrent demo-seed race safely and runs full end-to-end Fastify HTTP lifecycle on real PostgreSQL 16', async () => {
    const config = loadConfig(
      {
        NODE_ENV: 'test',
        PORT: '3000',
        APP_ORIGIN,
        TRUST_PROXY: 'loopback, uniquelocal',
        DATABASE_URL: pgEnv.connectionString,
        GOOGLE_CLIENT_ID: 'e2e-cid',
        GOOGLE_CLIENT_SECRET: 'e2e-csec',
        GOOGLE_REDIRECT_URI: `${APP_ORIGIN}/api/auth/google/callback`,
        CSRF_SECRET: TEST_CSRF_SECRET,
        DEMO_MODE: 'true',
      },
      { loadDotEnv: false }
    );

    let nextOAuthProfile = {
      googleSub: 'e2e-parent-a',
      email: 'e2e.a@example.com',
      name: 'Phụ huynh E2E A',
      avatarUrl: null,
    };

    const fakeGoogle = {
      buildAuthorizationUrl: ({ state }) => `https://accounts.google.com/o/oauth2/v2/auth?state=${state}`,
      exchangeCodeForIdToken: async () => 'mock-id-token',
      verifyIdToken: async () => nextOAuthProfile,
    };

    const app = await buildApp({
      config,
      db: createDbPool(pgEnv.connectionString),
      googleOAuth: fakeGoogle,
      enableScheduler: false,
    });

    try {
      // --- 1. Health + Security Headers + Cache-Control: no-store ---
      const healthRes = await app.inject({ method: 'GET', url: '/api/health' });
      assert.equal(healthRes.statusCode, 200);
      assert.deepEqual(healthRes.json(), { status: 'ok', db: 'ok' });
      assert.equal(healthRes.headers['cache-control'], 'no-store');
      assert.match(String(healthRes.headers['content-security-policy']), /default-src 'none'/);

      // --- 2. OAuth flow: Login CSRF cookie binding, expired state, single-use, ?error redirect ---
      const cancelRes = await app.inject({
        method: 'GET',
        url: '/api/auth/google/callback?error=access_denied',
      });
      assert.equal(cancelRes.statusCode, 302);
      assert.equal(cancelRes.headers.location, `${APP_ORIGIN}/login?error=oauth_denied`);

      const startA = await app.inject({ method: 'GET', url: '/api/auth/google' });
      assert.equal(startA.statusCode, 302);
      const stateA = new URL(startA.headers.location).searchParams.get('state');
      const oauthCookieA = extractCookiePair(startA.headers['set-cookie'], OAUTH_STATE_COOKIE_NAME);
      assert.ok(oauthCookieA, 'kds_oauth_state cookie must be set');

      // Login CSRF attack: valid stateA WITHOUT initiating browser's cookie -> 401
      const loginCsrfRes = await app.inject({
        method: 'GET',
        url: `/api/auth/google/callback?code=ok&state=${encodeURIComponent(stateA)}`,
      });
      assert.equal(loginCsrfRes.statusCode, 401);
      assert.equal(loginCsrfRes.json().error.code, 'INVALID_OAUTH_STATE');

      // Expired oauth_flow -> 401
      const expiredState = 'expired-state-value';
      const expiredHash = sha256Hex(expiredState);
      await adminPool.query(
        `INSERT INTO oauth_flows (state_hash, nonce, code_verifier, expires_at)
         VALUES ($1, 'n', 'v', now() - interval '1 minute')`,
        [expiredHash]
      );
      const expiredRes = await app.inject({
        method: 'GET',
        url: `/api/auth/google/callback?code=ok&state=${expiredState}`,
        headers: { cookie: `${OAUTH_STATE_COOKIE_NAME}=${expiredHash}` },
      });
      assert.equal(expiredRes.statusCode, 401);

      // Valid callback with matching cookie -> creates parent A, seeds demo, sets kds_session cookie
      const cbA = await app.inject({
        method: 'GET',
        url: `/api/auth/google/callback?code=ok&state=${encodeURIComponent(stateA)}`,
        headers: { cookie: oauthCookieA },
      });
      assert.equal(cbA.statusCode, 302, `Expected 302 on cbA, got ${cbA.statusCode}: ${cbA.body}`);
      assert.equal(cbA.headers.location, `${APP_ORIGIN}/`);
      const sessionCookieA = extractCookiePair(cbA.headers['set-cookie'], SESSION_COOKIE_NAME);
      assert.ok(sessionCookieA);

      // Reusing stateA even with cookie -> 401 (atomic single-use delete)
      const reuseA = await app.inject({
        method: 'GET',
        url: `/api/auth/google/callback?code=ok&state=${encodeURIComponent(stateA)}`,
        headers: { cookie: oauthCookieA },
      });
      assert.equal(reuseA.statusCode, 401);

      // GET /api/me returns parent A + csrf_token
      const meA = await app.inject({
        method: 'GET',
        url: '/api/me',
        headers: { cookie: sessionCookieA },
      });
      assert.equal(meA.statusCode, 200);
      const { parent: parentA, csrf_token: csrfA } = meA.json();
      assert.equal(parentA.email, 'e2e.a@example.com');
      assert.ok(parentA.demo_seeded_at);

      // Sign in Parent B too for full IDOR matrix
      nextOAuthProfile = {
        googleSub: 'e2e-parent-b',
        email: 'e2e.b@example.com',
        name: 'Phụ huynh E2E B',
        avatarUrl: null,
      };
      const startB = await app.inject({ method: 'GET', url: '/api/auth/google' });
      const stateB = new URL(startB.headers.location).searchParams.get('state');
      const oauthCookieB = extractCookiePair(startB.headers['set-cookie'], OAUTH_STATE_COOKIE_NAME);
      const cbB = await app.inject({
        method: 'GET',
        url: `/api/auth/google/callback?code=ok&state=${encodeURIComponent(stateB)}`,
        headers: { cookie: oauthCookieB },
      });
      const sessionCookieB = extractCookiePair(cbB.headers['set-cookie'], SESSION_COOKIE_NAME);
      const meB = await app.inject({
        method: 'GET',
        url: '/api/me',
        headers: { cookie: sessionCookieB },
      });
      const { parent: parentB, csrf_token: csrfB } = meB.json();

      // --- 3. Concurrent demo seed race on fresh parent C ---
      const pC = (
        await adminPool.query(
          `INSERT INTO parents (google_sub, email, name)
           VALUES ('e2e-parent-c', 'e2e.c@example.com', 'Parent C') RETURNING id`
        )
      ).rows[0].id;
      await Promise.all([
        seedDemoForParentIfNeeded(adminPool, pC),
        seedDemoForParentIfNeeded(adminPool, pC),
      ]);
      const cDemoCount = (
        await adminPool.query(
          'SELECT COUNT(*)::int AS cnt FROM children WHERE parent_id = $1 AND is_demo = true',
          [pC]
        )
      ).rows[0].cnt;
      assert.equal(cDemoCount, 2);

      // --- 4. CSRF matrix across POST/PATCH/DELETE + Referer fallback ---
      for (const req of [
        { method: 'POST', url: '/api/children', payload: { display_name: 'NoCsrf' } },
        { method: 'PATCH', url: '/api/me', payload: { name: 'NoCsrf' } },
        { method: 'DELETE', url: '/api/me/demo-data' },
      ]) {
        const missingCsrf = await app.inject({
          ...req,
          headers: { cookie: sessionCookieA, origin: APP_ORIGIN },
        });
        assert.equal(missingCsrf.statusCode, 403);
        assert.equal(missingCsrf.json().error.code, 'INVALID_CSRF_TOKEN');

        const badOrigin = await app.inject({
          ...req,
          headers: { cookie: sessionCookieA, origin: 'https://evil.example', 'x-csrf-token': csrfA },
        });
        assert.equal(badOrigin.statusCode, 403);
        assert.equal(badOrigin.json().error.code, 'FORBIDDEN_ORIGIN');
      }

      // PATCH /api/me with Referer fallback, trims timezone, rejects email mutation
      const badMe = await app.inject({
        method: 'PATCH',
        url: '/api/me',
        headers: { cookie: sessionCookieA, origin: APP_ORIGIN, 'x-csrf-token': csrfA },
        payload: { email: 'stolen@example.com' },
      });
      assert.equal(badMe.statusCode, 400);

      const goodMe = await app.inject({
        method: 'PATCH',
        url: '/api/me',
        headers: { cookie: sessionCookieA, referer: `${APP_ORIGIN}/settings`, 'x-csrf-token': csrfA },
        payload: { name: 'Phụ huynh A Updated', timezone: '  Asia/Ho_Chi_Minh  ' },
      });
      assert.equal(goodMe.statusCode, 200);
      assert.equal(goodMe.json().parent.name, 'Phụ huynh A Updated');

      // --- 5. Children CRUD, unlocked primary_source on create, locked on manual PATCH ---
      const createRealRes = await app.inject({
        method: 'POST',
        url: '/api/children',
        headers: { cookie: sessionCookieA, origin: APP_ORIGIN, 'x-csrf-token': csrfA },
        payload: {
          display_name: 'Bảo An',
          google_email: 'baoan@example.com',
          birth_year: 2016,
          primary_source: 'mock',
        },
      });
      assert.equal(createRealRes.statusCode, 201);
      const realChildA = createRealRes.json().data;
      assert.equal(realChildA.is_demo, false);
      assert.equal(realChildA.primary_source_locked, false); // NOT locked on creation!

      // Editing display_name alone keeps primary_source_locked = false
      const renameRes = await app.inject({
        method: 'PATCH',
        url: `/api/children/${realChildA.id}`,
        headers: { cookie: sessionCookieA, origin: APP_ORIGIN, 'x-csrf-token': csrfA },
        payload: { display_name: 'Bảo An Nguyễn' },
      });
      assert.equal(renameRes.statusCode, 200);
      assert.equal(renameRes.json().data.primary_source_locked, false);

      // Manual primary_source update locks primary_source_locked = true
      const lockSrcRes = await app.inject({
        method: 'PATCH',
        url: `/api/children/${realChildA.id}`,
        headers: { cookie: sessionCookieA, origin: APP_ORIGIN, 'x-csrf-token': csrfA },
        payload: { primary_source: 'mock' },
      });
      assert.equal(lockSrcRes.statusCode, 200);
      assert.equal(lockSrcRes.json().data.primary_source_locked, true);

      // Happy-path GET /api/children & GET /api/children/:id (including nullable last_seen_at)
      const listChildrenRes = await app.inject({
        method: 'GET',
        url: '/api/children',
        headers: { cookie: sessionCookieA },
      });
      assert.equal(listChildrenRes.statusCode, 200);
      const listedChildren = listChildrenRes.json().data;
      assert.equal(listedChildren.length, 3);
      assert.ok(listedChildren.some((c) => c.id === realChildA.id && c.is_demo === false));

      const demoChildFromList = listedChildren.find((c) => c.is_demo === true);
      await adminPool.query(
        `INSERT INTO devices (child_id, name, platform, is_demo, status, last_seen_at)
         VALUES ($1, 'Null Seen Tab', 'mock', true, 'active', NULL)`,
        [demoChildFromList.id]
      );
      const childDetailRes = await app.inject({
        method: 'GET',
        url: `/api/children/${demoChildFromList.id}`,
        headers: { cookie: sessionCookieA },
      });
      assert.equal(childDetailRes.statusCode, 200);
      const childDetail = childDetailRes.json().data;
      assert.equal(childDetail.id, demoChildFromList.id);
      assert.ok(childDetail.devices.length >= 2);
      assert.ok(childDetail.devices.some((d) => d.name === 'Null Seen Tab' && d.last_seen_at === null));
      assert.ok(
        childDetail.devices.some(
          (d) => d.last_seen_at !== null && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(d.last_seen_at)
        )
      );
      assert.ok(childDetail.rules.length >= 4);
      assert.ok(childDetail.today_foreground_seconds > 0);

      // --- 6. Overview real vs demo strict separation + usage source isolation ---
      const overviewA = await app.inject({
        method: 'GET',
        url: '/api/overview',
        headers: { cookie: sessionCookieA },
      });
      assert.equal(overviewA.statusCode, 200);
      const ov = overviewA.json();
      assert.equal(ov.real_summary.children_count, 1);
      assert.equal(ov.real_summary.total_foreground_seconds, 0);
      assert.equal(ov.demo_summary.children_count, 2);
      assert.ok(ov.demo_summary.total_foreground_seconds > 0);

      // Verify usage endpoint isolates source (mock vs agent never summed) & rejects days + from/to
      const demoChildA = ov.demo_children[0];
      const mockUsage = await app.inject({
        method: 'GET',
        url: `/api/children/${demoChildA.id}/usage?days=7`,
        headers: { cookie: sessionCookieA },
      });
      assert.equal(mockUsage.statusCode, 200);
      assert.equal(mockUsage.json().daily.length, 7);
      assert.ok(mockUsage.json().summary.total_foreground_seconds > 0);

      const agentUsage = await app.inject({
        method: 'GET',
        url: `/api/children/${demoChildA.id}/usage?days=7&source=agent`,
        headers: { cookie: sessionCookieA },
      });
      assert.equal(agentUsage.statusCode, 200);
      assert.equal(agentUsage.json().summary.total_foreground_seconds, 0);

      const conflictUsage = await app.inject({
        method: 'GET',
        url: `/api/children/${demoChildA.id}/usage?days=7&from=2026-12-01&to=2026-12-07`,
        headers: { cookie: sessionCookieA },
      });
      assert.equal(conflictUsage.statusCode, 400);

      const appsToday = await app.inject({
        method: 'GET',
        url: `/api/children/${demoChildA.id}/apps`,
        headers: { cookie: sessionCookieA },
      });
      assert.equal(appsToday.statusCode, 200);
      assert.ok(appsToday.json().apps.length > 0);

      // Out-of-bounds and invalid calendar date on /apps -> 400 VALIDATION_ERROR
      const futureApps = await app.inject({
        method: 'GET',
        url: `/api/children/${demoChildA.id}/apps?date=2099-01-01`,
        headers: { cookie: sessionCookieA },
      });
      assert.equal(futureApps.statusCode, 400);
      const badCalApps = await app.inject({
        method: 'GET',
        url: '/api/children/999999/apps?date=2026-02-30',
        headers: { cookie: sessionCookieA },
      });
      assert.equal(badCalApps.statusCode, 400);

      // --- 7. Rules CRUD: 409 active duplicate, immutable target_package, immediate evaluator & dedupe_key ---
      const dupDaily = await app.inject({
        method: 'POST',
        url: '/api/rules',
        headers: { cookie: sessionCookieA, origin: APP_ORIGIN, 'x-csrf-token': csrfA },
        payload: {
          child_id: demoChildA.id,
          type: 'daily_limit',
          config: { minutes: 60, days: [1, 2, 3, 4, 5, 6, 7] },
          enabled: true,
        },
      });
      assert.equal(dupDaily.statusCode, 409);
      assert.equal(dupDaily.json().error.code, 'ACTIVE_DAILY_LIMIT_EXISTS');

      // Create disabled app_block on com.roblox.client, then re-enable via PATCH -> triggers alert immediately!
      const createDisabledRule = await app.inject({
        method: 'POST',
        url: '/api/rules',
        headers: { cookie: sessionCookieA, origin: APP_ORIGIN, 'x-csrf-token': csrfA },
        payload: {
          child_id: demoChildA.id,
          type: 'app_block',
          target_package: 'com.roblox.client',
          config: {},
          enabled: false,
        },
      });
      assert.equal(createDisabledRule.statusCode, 201);
      const robloxRule = createDisabledRule.json().data;

      // Attempting to mutate target_package via PATCH -> 400
      const badPkgPatch = await app.inject({
        method: 'PATCH',
        url: `/api/rules/${robloxRule.id}`,
        headers: { cookie: sessionCookieA, origin: APP_ORIGIN, 'x-csrf-token': csrfA },
        payload: { target_package: 'com.other' },
      });
      assert.equal(badPkgPatch.statusCode, 400);

      // Re-enabling triggers evaluator once, second PATCH dedupes strictly to 1 row
      const enablePatch = await app.inject({
        method: 'PATCH',
        url: `/api/rules/${robloxRule.id}`,
        headers: { cookie: sessionCookieA, origin: APP_ORIGIN, 'x-csrf-token': csrfA },
        payload: { enabled: true },
      });
      assert.equal(enablePatch.statusCode, 200);
      await app.inject({
        method: 'PATCH',
        url: `/api/rules/${robloxRule.id}`,
        headers: { cookie: sessionCookieA, origin: APP_ORIGIN, 'x-csrf-token': csrfA },
        payload: { enabled: true },
      });
      const robloxAlerts = (
        await adminPool.query('SELECT id FROM alerts WHERE rule_id = $1', [robloxRule.id])
      ).rows;
      assert.equal(robloxAlerts.length, 1);

      // Attempting to create duplicate active app_block on same package -> 409 ACTIVE_APP_RULE_EXISTS
      const dupAppRule = await app.inject({
        method: 'POST',
        url: '/api/rules',
        headers: { cookie: sessionCookieA, origin: APP_ORIGIN, 'x-csrf-token': csrfA },
        payload: {
          child_id: demoChildA.id,
          type: 'app_block',
          target_package: 'com.roblox.client',
          config: {},
          enabled: true,
        },
      });
      assert.equal(dupAppRule.statusCode, 409);
      assert.equal(dupAppRule.json().error.code, 'ACTIVE_APP_RULE_EXISTS');

      // bedtime/school_time rule emits 0 alerts
      const schoolRule = await app.inject({
        method: 'POST',
        url: '/api/rules',
        headers: { cookie: sessionCookieA, origin: APP_ORIGIN, 'x-csrf-token': csrfA },
        payload: {
          child_id: demoChildA.id,
          type: 'school_time',
          config: { start: '07:30', end: '11:30', days: [1, 2, 3, 4, 5] },
          enabled: true,
        },
      });
      assert.equal(schoolRule.statusCode, 201);
      const schoolAlerts = (
        await adminPool.query('SELECT id FROM alerts WHERE rule_id = $1', [schoolRule.json().data.id])
      ).rows;
      assert.equal(schoolAlerts.length, 0);

      // --- 8. Alerts pagination (including empty page > 1), read, scoped & bodyless read-all ---
      const demoChildA2 = ov.demo_children[1];
      await adminPool.query(
        `INSERT INTO alerts (parent_id, child_id, type, severity, message, is_read)
         VALUES ($1, $2, 'daily_limit_exceeded', 'warning', 'Demo child 2 unread alert', false)`,
        [parentA.id, demoChildA2.id]
      );

      const alertsList = await app.inject({
        method: 'GET',
        url: '/api/alerts?isRead=false&page=1&limit=20',
        headers: { cookie: sessionCookieA },
      });
      assert.equal(alertsList.statusCode, 200);
      assert.ok(alertsList.json().data.length >= 2);

      // Empty page > 1 on /api/alerts preserves exact total & pages in 1 query
      const alertsEmptyPage = await app.inject({
        method: 'GET',
        url: '/api/alerts?page=99&limit=20',
        headers: { cookie: sessionCookieA },
      });
      assert.equal(alertsEmptyPage.statusCode, 200);
      assert.deepEqual(alertsEmptyPage.json().data, []);
      assert.ok(alertsEmptyPage.json().pagination.total >= 2);
      assert.ok(alertsEmptyPage.json().pagination.pages >= 1);

      const firstAlertId = alertsList.json().data[0].id;
      const readOne = await app.inject({
        method: 'PATCH',
        url: `/api/alerts/${firstAlertId}/read`,
        headers: { cookie: sessionCookieA, origin: APP_ORIGIN, 'x-csrf-token': csrfA },
      });
      assert.equal(readOne.statusCode, 200);
      assert.equal(readOne.json().data.is_read, true);

      // Scoped POST /api/alerts/read-all { childId } marks ONLY demoChildA's alerts read; demoChildA2 stays unread
      const readScoped = await app.inject({
        method: 'POST',
        url: '/api/alerts/read-all',
        headers: { cookie: sessionCookieA, origin: APP_ORIGIN, 'x-csrf-token': csrfA },
        payload: { childId: demoChildA.id },
      });
      assert.equal(readScoped.statusCode, 200);
      const child2UnreadAfterScoped = (
        await adminPool.query(
          'SELECT COUNT(*)::int AS cnt FROM alerts WHERE parent_id = $1 AND child_id = $2 AND is_read = false',
          [parentA.id, demoChildA2.id]
        )
      ).rows[0].cnt;
      assert.ok(child2UnreadAfterScoped >= 1);

      // Bodyless POST /api/alerts/read-all succeeds (200) and clears remaining unread alerts
      const readAll = await app.inject({
        method: 'POST',
        url: '/api/alerts/read-all',
        headers: { cookie: sessionCookieA, origin: APP_ORIGIN, 'x-csrf-token': csrfA },
      });
      assert.equal(readAll.statusCode, 200);
      assert.ok(readAll.json().updated >= 1);

      // --- 9. Full IDOR 404 matrix: Parent B trying to access/mutate Parent A's resources ---
      const idorChecks = [
        { method: 'GET', url: `/api/children/${realChildA.id}` },
        { method: 'PATCH', url: `/api/children/${realChildA.id}`, payload: { display_name: 'X' } },
        { method: 'DELETE', url: `/api/children/${realChildA.id}` },
        { method: 'GET', url: `/api/children/${realChildA.id}/usage` },
        { method: 'GET', url: `/api/children/${realChildA.id}/apps` },
        { method: 'GET', url: `/api/rules?childId=${realChildA.id}` },
        {
          method: 'POST',
          url: '/api/rules',
          payload: { child_id: realChildA.id, type: 'app_block', target_package: 'com.x', config: {} },
        },
        { method: 'PATCH', url: `/api/rules/${robloxRule.id}`, payload: { enabled: false } },
        { method: 'DELETE', url: `/api/rules/${robloxRule.id}` },
        { method: 'GET', url: `/api/alerts?childId=${realChildA.id}` },
        { method: 'PATCH', url: `/api/alerts/${firstAlertId}/read` },
        { method: 'POST', url: '/api/alerts/read-all', payload: { childId: realChildA.id } },
        { method: 'GET', url: `/api/audit-logs?childId=${realChildA.id}` },
      ];
      for (const req of idorChecks) {
        const res = await app.inject({
          ...req,
          headers: { cookie: sessionCookieB, origin: APP_ORIGIN, 'x-csrf-token': csrfB },
        });
        assert.equal(res.statusCode, 404, `Expected 404 IDOR for ${req.method} ${req.url}`);
      }

      // --- 10. DELETE /api/rules/:id (rule.deleted audit + alert rule_id=null), empty audit page > 1, ISO dates & PII redaction ---
      const robloxAlertId = robloxAlerts[0].id;
      const delRuleRes = await app.inject({
        method: 'DELETE',
        url: `/api/rules/${robloxRule.id}`,
        headers: { cookie: sessionCookieA, origin: APP_ORIGIN, 'x-csrf-token': csrfA },
      });
      assert.equal(delRuleRes.statusCode, 204);

      const alertAfterRuleDel = (
        await adminPool.query('SELECT child_id, rule_id FROM alerts WHERE id = $1', [robloxAlertId])
      ).rows[0];
      assert.equal(String(alertAfterRuleDel.child_id), String(demoChildA.id));
      assert.equal(alertAfterRuleDel.rule_id, null);

      const ruleDeletedAudit = (
        await adminPool.query(
          `SELECT action, child_id, before, after FROM audit_logs
           WHERE parent_id = $1 AND target_type = 'rule' AND target_id = $2 AND action = 'rule.deleted'`,
          [parentA.id, robloxRule.id]
        )
      ).rows;
      assert.equal(ruleDeletedAudit.length, 1);
      assert.equal(String(ruleDeletedAudit[0].child_id), String(demoChildA.id));
      assert.equal(ruleDeletedAudit[0].after, null);

      // Empty page > 1 on /api/audit-logs returns data: [] with accurate total
      const auditEmptyPage = await app.inject({
        method: 'GET',
        url: '/api/audit-logs?page=99&limit=20',
        headers: { cookie: sessionCookieA },
      });
      assert.equal(auditEmptyPage.statusCode, 200);
      assert.deepEqual(auditEmptyPage.json().data, []);
      assert.ok(auditEmptyPage.json().pagination.total >= 3);
      assert.ok(auditEmptyPage.json().pagination.pages >= 1);

      const auditBeforeDelete = await app.inject({
        method: 'GET',
        url: `/api/audit-logs?childId=${realChildA.id}&targetType=child`,
        headers: { cookie: sessionCookieA },
      });
      assert.equal(auditBeforeDelete.statusCode, 200);
      const createdLog = auditBeforeDelete.json().data.find((a) => a.action === 'child.created');
      assert.equal(typeof createdLog.after.created_at, 'string');
      assert.match(createdLog.after.created_at, /^\d{4}-\d{2}-\d{2}T/);

      const delChildA = await app.inject({
        method: 'DELETE',
        url: `/api/children/${realChildA.id}`,
        headers: { cookie: sessionCookieA, origin: APP_ORIGIN, 'x-csrf-token': csrfA },
      });
      assert.equal(delChildA.statusCode, 204);

      const postDeleteLogs = (
        await adminPool.query(
          'SELECT child_id, before, after FROM audit_logs WHERE parent_id = $1 AND target_id = $2',
          [parentA.id, realChildA.id]
        )
      ).rows;
      assert.ok(postDeleteLogs.length >= 2);
      for (const row of postDeleteLogs) {
        assert.equal(row.child_id, null);
        if (row.before !== null) assert.deepEqual(row.before, { redacted: true });
        if (row.after !== null) assert.deepEqual(row.after, { redacted: true });
      }

      // --- 11. Delete demo data redacts demo-child rule/child audit logs & prevents re-seed on re-login ---
      const delDemo = await app.inject({
        method: 'DELETE',
        url: '/api/me/demo-data',
        headers: { cookie: sessionCookieA, origin: APP_ORIGIN, 'x-csrf-token': csrfA },
      });
      assert.equal(delDemo.statusCode, 200);
      assert.equal(delDemo.json().deleted_children_count, 2);

      const demoRuleLogsAfterDelete = (
        await adminPool.query(
          `SELECT child_id, before, after FROM audit_logs
           WHERE parent_id = $1 AND target_type = 'rule' AND target_id = $2`,
          [parentA.id, robloxRule.id]
        )
      ).rows;
      assert.ok(demoRuleLogsAfterDelete.length >= 2);
      for (const row of demoRuleLogsAfterDelete) {
        assert.equal(row.child_id, null);
        if (row.before !== null) assert.deepEqual(row.before, { redacted: true });
        if (row.after !== null) assert.deepEqual(row.after, { redacted: true });
      }

      const reseedAttempt = await seedDemoForParentIfNeeded(adminPool, parentA.id);
      assert.equal(reseedAttempt.seeded, false);

      // --- 12. Error handling: malformed JSON -> 400, BIGINT overflow -> 400, Phase 2 -> 404 ---
      const badJson = await app.inject({
        method: 'POST',
        url: '/api/children',
        headers: {
          cookie: sessionCookieA,
          origin: APP_ORIGIN,
          'x-csrf-token': csrfA,
          'content-type': 'application/json',
        },
        payload: '{"broken":',
      });
      assert.equal(badJson.statusCode, 400);
      assert.equal(badJson.json().error.code, 'INVALID_JSON');

      const hugeId = await app.inject({
        method: 'GET',
        url: '/api/children/9999999999999999999', // 19 digits > BIGINT max -> PG 22003 -> 400
        headers: { cookie: sessionCookieA },
      });
      assert.equal(hugeId.statusCode, 400);

      const unauthUsage = await app.inject({ method: 'POST', url: '/api/usage', payload: {} });
      assert.equal(unauthUsage.statusCode, 401);
      assert.equal(unauthUsage.json().error.code, 'INVALID_AGENT_TOKEN');

      // --- 13. Cleanup job removes expired oauth_flows, expired + >7d revoked sessions, >1d pairing codes, and >retentionUsageDays usage ---
      const cleanupChildId = (
        await adminPool.query(
          `INSERT INTO children (parent_id, display_name) VALUES ($1, 'Cleanup Child') RETURNING id`,
          [parentA.id]
        )
      ).rows[0].id;
      const cleanupDevId = (
        await adminPool.query(
          `INSERT INTO devices (child_id, name, platform) VALUES ($1, 'Cleanup Dev', 'mock') RETURNING id`,
          [cleanupChildId]
        )
      ).rows[0].id;
      await adminPool.query(
        `INSERT INTO app_usage_daily (child_id, device_id, date, package_name, app_name, foreground_seconds, source)
         VALUES ($1, $2, CURRENT_DATE - 200, 'com.old.app', 'Old App', 600, 'mock'),
                ($1, $2, CURRENT_DATE, 'com.fresh.app', 'Fresh App', 600, 'mock')`,
        [cleanupChildId, cleanupDevId]
      );
      await adminPool.query(
        `INSERT INTO oauth_flows (state_hash, nonce, code_verifier, expires_at)
         VALUES ('expired-clean-1', 'n', 'v', now() - interval '2 minutes'),
                ('active-clean-1', 'n', 'v', now() + interval '5 minutes')`
      );
      await adminPool.query(
        `INSERT INTO sessions (token_hash, parent_id, expires_at, revoked_at)
         VALUES ('expired-sess-1', $1, now() - interval '1 hour', NULL),
                ('revoked-old-sess-1', $1, now() + interval '3 days', now() - interval '8 days'),
                ('revoked-fresh-sess-1', $1, now() + interval '3 days', now() - interval '1 hour')`,
        [parentA.id]
      );
      await adminPool.query(
        `INSERT INTO device_pairing_codes (parent_id, child_id, code_hash, expires_at, used_at)
         VALUES ($1, $2, 'pc-old-expired', now() - interval '2 days', NULL),
                ($1, $2, 'pc-old-used', now() + interval '10 minutes', now() - interval '2 days'),
                ($1, $2, 'pc-fresh-expired', now() - interval '2 hours', NULL),
                ($1, $2, 'pc-fresh-used', now() + interval '10 minutes', now() - interval '2 hours'),
                ($1, $2, 'pc-active', now() + interval '10 minutes', NULL)`,
        [parentA.id, cleanupChildId]
      );
      const cleanupStats = await runCleanup(adminPool, { retentionUsageDays: 180 });
      // Deletes both expired-state-value (from step 2) and expired-clean-1; keeps active-clean-1
      assert.equal(cleanupStats.deletedOauthFlows, 2);
      assert.equal(cleanupStats.deletedSessions, 2);
      assert.equal(cleanupStats.deletedPairingCodes, 2);
      assert.equal(cleanupStats.deletedUsageRows, 1);

      const keptPairingCodes = (
        await adminPool.query(
          `SELECT code_hash FROM device_pairing_codes WHERE child_id = $1 ORDER BY code_hash ASC`,
          [cleanupChildId]
        )
      ).rows.map((r) => r.code_hash);
      assert.deepEqual(keptPairingCodes, ['pc-active', 'pc-fresh-expired', 'pc-fresh-used']);

      const keptOauth = (
        await adminPool.query(`SELECT state_hash FROM oauth_flows WHERE state_hash = 'active-clean-1'`)
      ).rows;
      assert.equal(keptOauth.length, 1);

      const keptRevoked = (
        await adminPool.query(
          `SELECT token_hash FROM sessions WHERE token_hash = 'revoked-fresh-sess-1'`
        )
      ).rows;
      assert.equal(keptRevoked.length, 1);
      const keptUsage = (
        await adminPool.query(
          `SELECT package_name FROM app_usage_daily WHERE child_id = $1`,
          [cleanupChildId]
        )
      ).rows;
      assert.deepEqual(
        keptUsage.map((r) => r.package_name),
        ['com.fresh.app']
      );

      // --- 14. Logout revokes session, DELETE /api/me deletes Parent B completely ---
      const logoutRes = await app.inject({
        method: 'POST',
        url: '/api/auth/logout',
        headers: { cookie: sessionCookieA, origin: APP_ORIGIN, 'x-csrf-token': csrfA },
      });
      assert.equal(logoutRes.statusCode, 204);
      const afterLogout = await app.inject({
        method: 'GET',
        url: '/api/me',
        headers: { cookie: sessionCookieA },
      });
      assert.equal(afterLogout.statusCode, 401);

      const delAccountB = await app.inject({
        method: 'DELETE',
        url: '/api/me',
        headers: { cookie: sessionCookieB, origin: APP_ORIGIN, 'x-csrf-token': csrfB },
      });
      assert.equal(delAccountB.statusCode, 204);
      const bRemaining = (
        await adminPool.query('SELECT id FROM parents WHERE id = $1', [parentB.id])
      ).rows;
      assert.equal(bRemaining.length, 0);
    } finally {
      await app.close();
    }
  });

  it('runs concurrent deleteChild and deleteDemoDataForParent with zero 40P01 deadlock', async () => {
    for (let i = 0; i < 5; i += 1) {
      const parentId = (
        await adminPool.query(
          `INSERT INTO parents (google_sub, email, name)
           VALUES ($1, $2, 'Deadlock Test Parent') RETURNING id`,
          [`deadlock-sub-${i}`, `deadlock-${i}@example.com`]
        )
      ).rows[0].id;
      await seedDemoForParentIfNeeded(adminPool, parentId);
      const demoChildId = (
        await adminPool.query(
          'SELECT id FROM children WHERE parent_id = $1 AND is_demo = true ORDER BY id ASC LIMIT 1',
          [parentId]
        )
      ).rows[0].id;

      const [childRes, demoRes] = await Promise.allSettled([
        deleteChild(adminPool, { parentId, childId: demoChildId }),
        deleteDemoDataForParent(adminPool, { parentId }),
      ]);

      assert.equal(demoRes.status, 'fulfilled', `deleteDemoDataForParent failed: ${demoRes.reason}`);
      if (childRes.status === 'rejected') {
        assert.notEqual(childRes.reason?.code, '40P01', 'Unexpected PostgreSQL 40P01 deadlock');
        assert.equal(childRes.reason?.code, 'CHILD_NOT_FOUND');
      }
    }
  });

  it('runs full Phase 2 real device pairing, POST /api/usage ingestion, auto-switch, rules/alerts, revocation & offline check on PostgreSQL 16', async () => {
    const config = loadConfig(
      {
        NODE_ENV: 'test',
        PORT: '3000',
        APP_ORIGIN,
        TRUST_PROXY: 'loopback, uniquelocal',
        DATABASE_URL: pgEnv.connectionString,
        GOOGLE_CLIENT_ID: 'p2-cid',
        GOOGLE_CLIENT_SECRET: 'p2-csec',
        GOOGLE_REDIRECT_URI: `${APP_ORIGIN}/api/auth/google/callback`,
        CSRF_SECRET: TEST_CSRF_SECRET,
        DEMO_MODE: 'true',
      },
      { loadDotEnv: false }
    );

    let nextProfile = {
      googleSub: 'p2-parent-a',
      email: 'p2.a@example.com',
      name: 'Phụ huynh Phase 2 A',
      avatarUrl: null,
    };

    const fakeGoogle = {
      buildAuthorizationUrl: ({ state }) => `https://accounts.google.com/o/oauth2/v2/auth?state=${state}`,
      exchangeCodeForIdToken: async () => 'mock-id-token',
      verifyIdToken: async () => nextProfile,
    };

    const app = await buildApp({
      config,
      db: createDbPool(pgEnv.connectionString),
      googleOAuth: fakeGoogle,
      enableScheduler: false,
    });

    async function signIn(profile) {
      nextProfile = profile;
      const start = await app.inject({ method: 'GET', url: '/api/auth/google' });
      const state = new URL(start.headers.location).searchParams.get('state');
      const oauthCookie = extractCookiePair(start.headers['set-cookie'], OAUTH_STATE_COOKIE_NAME);
      const cb = await app.inject({
        method: 'GET',
        url: `/api/auth/google/callback?code=ok&state=${encodeURIComponent(state)}`,
        headers: { cookie: oauthCookie },
      });
      const sessionCookie = extractCookiePair(cb.headers['set-cookie'], SESSION_COOKIE_NAME);
      const me = await app.inject({
        method: 'GET',
        url: '/api/me',
        headers: { cookie: sessionCookie },
      });
      return {
        sessionCookie,
        parent: me.json().parent,
        csrf: me.json().csrf_token,
      };
    }

    try {
      const userA = await signIn({
        googleSub: 'p2-parent-a',
        email: 'p2.a@example.com',
        name: 'Phụ huynh Phase 2 A',
        avatarUrl: null,
      });
      const userB = await signIn({
        googleSub: 'p2-parent-b',
        email: 'p2.b@example.com',
        name: 'Phụ huynh Phase 2 B',
        avatarUrl: null,
      });

      const authHeadersA = {
        cookie: userA.sessionCookie,
        origin: APP_ORIGIN,
        'x-csrf-token': userA.csrf,
      };
      const authHeadersB = {
        cookie: userB.sessionCookie,
        origin: APP_ORIGIN,
        'x-csrf-token': userB.csrf,
      };

      // Fetch demo child of Parent A -> pairing code must be forbidden (400 DEMO_CHILD_PAIRING_FORBIDDEN)
      const listA = await app.inject({ method: 'GET', url: '/api/children', headers: { cookie: userA.sessionCookie } });
      const demoChild = listA.json().data.find((c) => c.is_demo === true);
      assert.ok(demoChild);

      const demoPairCodeRes = await app.inject({
        method: 'POST',
        url: `/api/children/${demoChild.id}/pairing-code`,
        headers: authHeadersA,
        payload: {},
      });
      assert.equal(demoPairCodeRes.statusCode, 400);
      assert.equal(demoPairCodeRes.json().error.code, 'DEMO_CHILD_PAIRING_FORBIDDEN');

      // Create real child (Bảo An) and archived real child
      const createRealRes = await app.inject({
        method: 'POST',
        url: '/api/children',
        headers: authHeadersA,
        payload: { display_name: 'Bảo An', birth_year: 2015, primary_source: 'mock' },
      });
      assert.equal(createRealRes.statusCode, 201);
      const realChild = createRealRes.json().data;

      const createArchivedRes = await app.inject({
        method: 'POST',
        url: '/api/children',
        headers: authHeadersA,
        payload: { display_name: 'Hồ sơ cũ', status: 'archived' },
      });
      assert.equal(createArchivedRes.statusCode, 201);
      const archivedChild = createArchivedRes.json().data;

      const archivedPairCodeRes = await app.inject({
        method: 'POST',
        url: `/api/children/${archivedChild.id}/pairing-code`,
        headers: authHeadersA,
        payload: {},
      });
      assert.equal(archivedPairCodeRes.statusCode, 400);
      assert.equal(archivedPairCodeRes.json().error.code, 'ARCHIVED_CHILD_FORBIDDEN');

      // IDOR: Parent B cannot create pairing code or list devices of Parent A's child
      const idorPairCode = await app.inject({
        method: 'POST',
        url: `/api/children/${realChild.id}/pairing-code`,
        headers: authHeadersB,
        payload: {},
      });
      assert.equal(idorPairCode.statusCode, 404);
      const idorListDev = await app.inject({
        method: 'GET',
        url: `/api/children/${realChild.id}/devices`,
        headers: { cookie: userB.sessionCookie },
      });
      assert.equal(idorListDev.statusCode, 404);

      // Generate pairing code #1, then regenerate code #2 -> code #1 is immediately expired
      const code1Res = await app.inject({
        method: 'POST',
        url: `/api/children/${realChild.id}/pairing-code`,
        headers: authHeadersA,
        payload: {},
      });
      assert.equal(code1Res.statusCode, 201);
      const code1 = code1Res.json();
      assert.match(code1.code, /^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{4}-[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{4}$/);
      assert.equal(code1.child_id, realChild.id);
      assert.equal(code1.ttl_seconds, 600);
      assert.ok(Date.parse(code1.expires_at) > Date.now());

      const code2Res = await app.inject({
        method: 'POST',
        url: `/api/children/${realChild.id}/pairing-code`,
        headers: authHeadersA,
      }); // bodyless POST also works
      assert.equal(code2Res.statusCode, 201);
      const code2 = code2Res.json();
      assert.notEqual(code2.code, code1.code);

      // Audit log for pairing_code_created must NEVER contain raw code or hash
      const pairingAudits = (
        await adminPool.query(
          `SELECT action, after FROM audit_logs
           WHERE parent_id = $1 AND child_id = $2 AND action = 'device.pairing_code_created'`,
          [userA.parent.id, realChild.id]
        )
      ).rows;
      assert.equal(pairingAudits.length, 2);
      const serializedAudits = JSON.stringify(pairingAudits);
      assert.equal(serializedAudits.includes(code1.code), false);
      assert.equal(serializedAudits.includes(code2.code), false);
      assert.equal(serializedAudits.includes(code2.code.replace('-', '')), false);

      // Pairing with superseded code #1 fails with 400 PAIRING_CODE_EXPIRED
      const expiredPairRes = await app.inject({
        method: 'POST',
        url: '/api/devices/pair',
        payload: { code: code1.code, device_name: 'Old Attempt' },
      });
      assert.equal(expiredPairRes.statusCode, 400);
      assert.equal(expiredPairRes.json().error.code, 'PAIRING_CODE_EXPIRED');

      // Pair with code #2 (lowercase + spaces normalization) -> 201 + agent_token
      const pairRes = await app.inject({
        method: 'POST',
        url: '/api/devices/pair',
        payload: {
          code: `  ${code2.code.toLowerCase().replace('-', ' ')}  `,
          device_name: 'Galaxy S24 (Real)',
          os_version: 'Android 15',
          agent_version: 'adb-bridge/1.0',
        },
      });
      assert.equal(pairRes.statusCode, 201);
      const { device, agent_token: agentToken } = pairRes.json();
      assert.equal(device.child_id, realChild.id);
      assert.equal(device.name, 'Galaxy S24 (Real)');
      assert.equal(device.platform, 'android');
      assert.equal(device.os_version, 'Android 15');
      assert.equal(device.is_demo, false);
      assert.equal(device.status, 'active');
      assert.equal('agent_token_hash' in device, false);
      assert.ok(typeof agentToken === 'string' && agentToken.length >= 32);

      // Audit log for device.paired must NEVER contain raw agent_token or hash
      const pairedAudit = (
        await adminPool.query(
          `SELECT after FROM audit_logs
           WHERE parent_id = $1 AND target_type = 'device' AND target_id = $2 AND action = 'device.paired'`,
          [userA.parent.id, device.id]
        )
      ).rows;
      assert.equal(pairedAudit.length, 1);
      assert.equal(JSON.stringify(pairedAudit[0]).includes(agentToken), false);
      assert.equal(JSON.stringify(pairedAudit[0]).includes(sha256Hex(agentToken)), false);

      // Reusing code #2 fails with 400 PAIRING_CODE_USED
      const reuseCodeRes = await app.inject({
        method: 'POST',
        url: '/api/devices/pair',
        payload: { code: code2.code, device_name: 'Replay Phone' },
      });
      assert.equal(reuseCodeRes.statusCode, 400);
      assert.equal(reuseCodeRes.json().error.code, 'PAIRING_CODE_USED');

      // Concurrent pairing race on a single fresh code: exactly 1 wins (201), 1 loses (400 PAIRING_CODE_USED)
      const raceCodeRes = await app.inject({
        method: 'POST',
        url: `/api/children/${realChild.id}/pairing-code`,
        headers: authHeadersA,
        payload: {},
      });
      const raceCode = raceCodeRes.json().code;
      const [race1, race2] = await Promise.all([
        app.inject({
          method: 'POST',
          url: '/api/devices/pair',
          payload: { code: raceCode, device_name: 'Race Phone 1' },
        }),
        app.inject({
          method: 'POST',
          url: '/api/devices/pair',
          payload: { code: raceCode, device_name: 'Race Phone 2' },
        }),
      ]);
      const raceStatuses = [race1.statusCode, race2.statusCode].sort((a, b) => a - b);
      assert.deepEqual(raceStatuses, [201, 400]);
      const raceWinner = race1.statusCode === 201 ? race1.json().device : race2.json().device;
      const raceLoser = race1.statusCode === 400 ? race1.json() : race2.json();
      assert.equal(raceLoser.error.code, 'PAIRING_CODE_USED');

      // Add real rules to Bảo An: daily_limit (30m), app_limit (YouTube 20m), app_block (TikTok)
      for (const rulePayload of [
        {
          child_id: realChild.id,
          type: 'daily_limit',
          config: { minutes: 30, days: [1, 2, 3, 4, 5, 6, 7] },
        },
        {
          child_id: realChild.id,
          type: 'app_limit',
          target_package: 'com.google.android.youtube',
          config: { minutes: 20 },
        },
        {
          child_id: realChild.id,
          type: 'app_block',
          target_package: 'com.zhiliaoapp.musically',
          config: {},
        },
      ]) {
        const r = await app.inject({
          method: 'POST',
          url: '/api/rules',
          headers: authHeadersA,
          payload: rulePayload,
        });
        assert.equal(r.statusCode, 201);
      }

      // POST /api/usage rejects future reported_at (>5m) with 400 INVALID_REPORTED_AT
      const futureRes = await app.inject({
        method: 'POST',
        url: '/api/usage',
        headers: { authorization: `Bearer ${agentToken}` },
        payload: {
          reported_at: new Date(Date.now() + 10 * 60 * 1000).toISOString(),
          snapshots: [],
        },
      });
      assert.equal(futureRes.statusCode, 400);
      assert.equal(futureRes.json().error.code, 'INVALID_REPORTED_AT');

      // Valid multi-day POST /api/usage batch with in-batch duplicate (today, YouTube)
      const now = new Date();
      const today = formatDateInTimeZone(now, userA.parent.timezone);
      const yesterday = shiftDateString(today, -1);
      const t1Iso = new Date(now.getTime() - 2 * 60 * 1000).toISOString();

      const ingest1Res = await app.inject({
        method: 'POST',
        url: '/api/usage',
        headers: { authorization: `Bearer ${agentToken}` },
        payload: {
          reported_at: t1Iso,
          battery_level: 84,
          is_charging: true,
          snapshots: [
            {
              date: today,
              package_name: 'com.google.android.youtube',
              app_name: 'YouTube',
              foreground_seconds: 1200,
              launch_count: 10,
            },
            {
              date: today,
              package_name: 'com.google.android.youtube',
              app_name: 'YouTube',
              foreground_seconds: 2100, // 35m > 20m app_limit
              launch_count: 7,
            },
            {
              date: today,
              package_name: 'com.duolingo',
              app_name: 'Duolingo',
              foreground_seconds: 1200, // + 20m => 55m > 30m daily_limit
              launch_count: 4,
            },
            {
              date: yesterday,
              package_name: 'com.zhiliaoapp.musically',
              app_name: 'TikTok',
              foreground_seconds: 120, // triggers app_block for yesterday
              launch_count: 2,
            },
          ],
        },
      });
      assert.equal(ingest1Res.statusCode, 200);
      const ingest1 = ingest1Res.json();
      assert.equal(ingest1.accepted, 3);
      assert.equal(ingest1.ignored_stale, 0);
      assert.equal(ingest1.source_switched, true);
      assert.equal(ingest1.alerts_created, 3);
      assert.equal(ingest1.device_id, device.id);
      assert.equal(ingest1.child_id, realChild.id);

      // Verify Overview & ChildDetail immediately reflect real agent data, battery & auto-switched source
      const detailAfterIngest = await app.inject({
        method: 'GET',
        url: `/api/children/${realChild.id}`,
        headers: { cookie: userA.sessionCookie },
      });
      assert.equal(detailAfterIngest.statusCode, 200);
      const detailData = detailAfterIngest.json().data;
      assert.equal(detailData.primary_source, 'agent');
      assert.equal(detailData.primary_source_locked, false);
      assert.equal(detailData.today_foreground_seconds, 3300);
      assert.equal(detailData.unread_alerts_count, 3);
      const syncedDev = detailData.devices.find((d) => d.id === device.id);
      assert.equal(syncedDev.battery_level, 84);
      assert.equal(syncedDev.is_charging, true);
      assert.equal(syncedDev.os_version, 'Android 15');

      // Stale snapshot (older reported_at) is ignored accurately
      const staleIso = new Date(now.getTime() - 10 * 60 * 1000).toISOString();
      const staleRes = await app.inject({
        method: 'POST',
        url: '/api/usage',
        headers: { authorization: `Bearer ${agentToken}` },
        payload: {
          reported_at: staleIso,
          snapshots: [
            {
              date: today,
              package_name: 'com.google.android.youtube',
              app_name: 'YouTube',
              foreground_seconds: 5000,
              launch_count: 99,
            },
          ],
        },
      });
      assert.equal(staleRes.statusCode, 200);
      assert.equal(staleRes.json().accepted, 0);
      assert.equal(staleRes.json().ignored_stale, 1);
      assert.equal(staleRes.json().source_switched, false);
      assert.equal(staleRes.json().alerts_created, 0);

      // Newer snapshot with LOWER foreground_seconds keeps monotonic MAX (2100s) and updates higher launch_count (25)
      const t2Iso = new Date(now.getTime() - 30 * 1000).toISOString();
      const monotonicRes = await app.inject({
        method: 'POST',
        url: '/api/usage',
        headers: { authorization: `Bearer ${agentToken}` },
        payload: {
          reported_at: t2Iso,
          snapshots: [
            {
              date: today,
              package_name: 'com.google.android.youtube',
              app_name: 'YouTube',
              foreground_seconds: 900,
              launch_count: 25,
            },
          ],
        },
      });
      assert.equal(monotonicRes.statusCode, 200);
      assert.equal(monotonicRes.json().accepted, 1);
      assert.equal(monotonicRes.json().ignored_stale, 0);
      assert.equal(monotonicRes.json().source_switched, false);
      assert.equal(monotonicRes.json().alerts_created, 0); // deduped!

      const ytRow = (
        await adminPool.query(
          `SELECT foreground_seconds, launch_count FROM app_usage_daily
           WHERE child_id = $1 AND device_id = $2 AND date = $3::date AND package_name = 'com.google.android.youtube'`,
          [realChild.id, device.id, today]
        )
      ).rows[0];
      assert.equal(Number(ytRow.foreground_seconds), 2100);
      assert.equal(Number(ytRow.launch_count), 25);

      // Heartbeat-only push (snapshots: []) updates battery without touching usage or flipping source
      const heartbeatOnlyRes = await app.inject({
        method: 'POST',
        url: '/api/usage',
        headers: { authorization: `Bearer ${agentToken}` },
        payload: {
          reported_at: now.toISOString(),
          battery_level: 79,
          is_charging: false,
          snapshots: [],
        },
      });
      assert.equal(heartbeatOnlyRes.statusCode, 200);
      assert.deepEqual(heartbeatOnlyRes.json(), {
        accepted: 0,
        ignored_stale: 0,
        source_switched: false,
        alerts_created: 0,
        device_id: device.id,
        child_id: realChild.id,
      });

      // Snapshot for childToday + 1 (TZ skew) is accepted & stored, but rules are NOT evaluated for future date
      const tomorrow = shiftDateString(today, 1);
      const tomorrowRes = await app.inject({
        method: 'POST',
        url: '/api/usage',
        headers: { authorization: `Bearer ${agentToken}` },
        payload: {
          reported_at: now.toISOString(),
          snapshots: [
            {
              date: tomorrow,
              package_name: 'com.zhiliaoapp.musically',
              app_name: 'TikTok',
              foreground_seconds: 600,
              launch_count: 3,
            },
          ],
        },
      });
      assert.equal(tomorrowRes.statusCode, 200);
      assert.equal(tomorrowRes.json().accepted, 1);
      assert.equal(tomorrowRes.json().alerts_created, 0);

      // Child archived AFTER pairing code generation -> POST /api/devices/pair rejects with 400 ARCHIVED_CHILD_FORBIDDEN
      const archiveAfterChild = (
        await app.inject({
          method: 'POST',
          url: '/api/children',
          headers: authHeadersA,
          payload: { display_name: 'Bé Sắp Lưu Trữ' },
        })
      ).json().data;
      const archiveAfterCode = (
        await app.inject({
          method: 'POST',
          url: `/api/children/${archiveAfterChild.id}/pairing-code`,
          headers: authHeadersA,
          payload: {},
        })
      ).json().code;
      await app.inject({
        method: 'PATCH',
        url: `/api/children/${archiveAfterChild.id}`,
        headers: authHeadersA,
        payload: { status: 'archived' },
      });
      const archivedLatePair = await app.inject({
        method: 'POST',
        url: '/api/devices/pair',
        payload: { code: archiveAfterCode, device_name: 'Late Phone' },
      });
      assert.equal(archivedLatePair.statusCode, 400);
      assert.equal(archivedLatePair.json().error.code, 'ARCHIVED_CHILD_FORBIDDEN');

      // primary_source_locked = true is respected (never auto-switches mock -> agent)
      const lockedChildRes = await app.inject({
        method: 'POST',
        url: '/api/children',
        headers: authHeadersA,
        payload: { display_name: 'Bé Khoá Nguồn', primary_source: 'mock' },
      });
      const lockedChild = lockedChildRes.json().data;
      await app.inject({
        method: 'PATCH',
        url: `/api/children/${lockedChild.id}`,
        headers: authHeadersA,
        payload: { primary_source: 'mock' }, // manual PATCH sets primary_source_locked = true
      });
      const lockedCode = (
        await app.inject({
          method: 'POST',
          url: `/api/children/${lockedChild.id}/pairing-code`,
          headers: authHeadersA,
          payload: {},
        })
      ).json().code;
      const lockedPair = (
        await app.inject({
          method: 'POST',
          url: '/api/devices/pair',
          payload: { code: lockedCode, device_name: 'Locked Child Phone' },
        })
      ).json();
      const lockedIngest = await app.inject({
        method: 'POST',
        url: '/api/usage',
        headers: { authorization: `Bearer ${lockedPair.agent_token}` },
        payload: {
          reported_at: now.toISOString(),
          snapshots: [
            {
              date: today,
              package_name: 'com.duolingo',
              app_name: 'Duolingo',
              foreground_seconds: 600,
              launch_count: 2,
            },
          ],
        },
      });
      assert.equal(lockedIngest.statusCode, 200);
      assert.equal(lockedIngest.json().accepted, 1);
      assert.equal(lockedIngest.json().source_switched, false);
      const lockedChildAfter = (
        await adminPool.query(
          'SELECT primary_source, primary_source_locked FROM children WHERE id = $1',
          [lockedChild.id]
        )
      ).rows[0];
      assert.equal(lockedChildAfter.primary_source, 'mock');
      assert.equal(lockedChildAfter.primary_source_locked, true);

      // Revoke raceWinner -> verify GET /api/children/:id/devices orders active first, revoked after
      const idorRevoke = await app.inject({
        method: 'DELETE',
        url: `/api/devices/${device.id}`,
        headers: authHeadersB,
      });
      assert.equal(idorRevoke.statusCode, 404);

      const revokeWinnerRes = await app.inject({
        method: 'DELETE',
        url: `/api/devices/${raceWinner.id}`,
        headers: authHeadersA,
      });
      assert.equal(revokeWinnerRes.statusCode, 200);
      assert.equal(revokeWinnerRes.json().device.status, 'revoked');

      const listDevsRes = await app.inject({
        method: 'GET',
        url: `/api/children/${realChild.id}/devices`,
        headers: { cookie: userA.sessionCookie },
      });
      assert.equal(listDevsRes.statusCode, 200);
      const listedDevs = listDevsRes.json().devices;
      assert.equal(listedDevs.length, 2);
      assert.equal(listedDevs[0].id, device.id);
      assert.equal(listedDevs[0].status, 'active');
      assert.equal(listedDevs[1].id, raceWinner.id);
      assert.equal(listedDevs[1].status, 'revoked');

      // Revoke primary device, verify idempotency (no duplicate audit), and verify revoked token -> 401
      const revoke1 = await app.inject({
        method: 'DELETE',
        url: `/api/devices/${device.id}`,
        headers: authHeadersA,
      });
      assert.equal(revoke1.statusCode, 200);
      assert.equal(revoke1.json().device.status, 'revoked');
      assert.ok(revoke1.json().device.revoked_at);

      const revoke2 = await app.inject({
        method: 'DELETE',
        url: `/api/devices/${device.id}`,
        headers: authHeadersA,
      });
      assert.equal(revoke2.statusCode, 200);
      assert.equal(revoke2.json().device.status, 'revoked');

      const revokeAuditCount = (
        await adminPool.query(
          `SELECT COUNT(*)::int AS cnt FROM audit_logs
           WHERE parent_id = $1 AND target_type = 'device' AND target_id = $2 AND action = 'device.revoked'`,
          [userA.parent.id, device.id]
        )
      ).rows[0].cnt;
      assert.equal(revokeAuditCount, 1);

      const tokenHashInDb = (
        await adminPool.query('SELECT agent_token_hash FROM devices WHERE id = $1', [device.id])
      ).rows[0].agent_token_hash;
      assert.equal(tokenHashInDb, null);

      const afterRevokePush = await app.inject({
        method: 'POST',
        url: '/api/usage',
        headers: { authorization: `Bearer ${agentToken}` },
        payload: { reported_at: now.toISOString(), snapshots: [] },
      });
      assert.equal(afterRevokePush.statusCode, 401);
      assert.equal(afterRevokePush.json().error.code, 'INVALID_AGENT_TOKEN');

      // Offline device check job: alerts ONLY active non-demo devices of active non-demo children >24h offline, deduped per day
      const pausedChildRes = await app.inject({
        method: 'POST',
        url: '/api/children',
        headers: authHeadersA,
        payload: { display_name: 'Bé Tạm Dừng', status: 'paused' },
      });
      const pausedChild = pausedChildRes.json().data;
      await adminPool.query(
        `INSERT INTO devices (child_id, name, platform, is_demo, status, last_seen_at)
         VALUES ($1, 'Paused Child Phone', 'android', false, 'active', now() - interval '48 hours')`,
        [pausedChild.id]
      );
      await adminPool.query(
        `UPDATE devices SET last_seen_at = now() - interval '48 hours' WHERE id = $1`,
        [device.id] // revoked device must be ignored
      );
      await adminPool.query(
        `UPDATE devices SET last_seen_at = now() - interval '48 hours' WHERE child_id = $1`,
        [demoChild.id] // demo device must be ignored
      );
      await adminPool.query(
        `UPDATE devices SET last_seen_at = now() - interval '30 hours' WHERE id = $1`,
        [lockedPair.device.id] // active real device of active real child -> SHOULD trigger alert!
      );

      const checkNow = new Date();
      const offline1 = await runOfflineDeviceCheck(adminPool, { now: checkNow, offlineHours: 24 });
      assert.equal(offline1.checked, 1);
      assert.equal(offline1.alertsCreated, 1);

      // Re-running on same day dedupes strictly to 0 new alerts
      const offline2 = await runOfflineDeviceCheck(adminPool, { now: checkNow, offlineHours: 24 });
      assert.equal(offline2.checked, 1);
      assert.equal(offline2.alertsCreated, 0);

      const offlineAlert = (
        await adminPool.query(
          `SELECT type, severity, device_id, rule_id, dedupe_key, message
           FROM alerts WHERE child_id = $1 AND type = 'device_offline'`,
          [lockedChild.id]
        )
      ).rows[0];
      assert.ok(offlineAlert);
      assert.equal(offlineAlert.severity, 'warning');
      assert.equal(String(offlineAlert.device_id), lockedPair.device.id);
      assert.equal(offlineAlert.rule_id, null);
      assert.equal(
        offlineAlert.dedupe_key,
        `device_offline:${lockedPair.device.id}:${formatDateInTimeZone(checkNow, userA.parent.timezone)}`
      );
    } finally {
      await app.close();
    }
  });
});
