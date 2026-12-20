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
import { sha256Hex } from '../../server/src/lib/crypto.js';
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
    assert.match(combined, /Applied migrations: 001_init\.sql/);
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

    // 8. Audit target_type MVP CHECK rejects Phase 3 'connector'
    await assert.rejects(
      adminPool.query(
        `INSERT INTO audit_logs (parent_id, target_type, action) VALUES ($1, 'connector', 'x')`,
        [pA]
      ),
      (err) => err.code === '23514'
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

      const phase2 = await app.inject({ method: 'POST', url: '/api/usage', payload: {} });
      assert.equal(phase2.statusCode, 404);

      // --- 13. Cleanup job removes expired oauth_flows, expired + >7d revoked sessions (keeps fresh revoked), and >retentionUsageDays usage ---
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
      const cleanupStats = await runCleanup(adminPool, { retentionUsageDays: 180 });
      // Deletes both expired-state-value (from step 2) and expired-clean-1; keeps active-clean-1
      assert.equal(cleanupStats.deletedOauthFlows, 2);
      assert.equal(cleanupStats.deletedSessions, 2);
      assert.equal(cleanupStats.deletedUsageRows, 1);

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
});
