import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  OAUTH_STATE_COOKIE_NAME,
  SESSION_COOKIE_NAME,
} from '../../server/src/auth/session.js';
import { loadConfig } from '../../server/src/config.js';
import { buildApp } from '../../server/src/index.js';
import { deriveCsrfToken, sha256Hex } from '../../server/src/lib/crypto.js';

const TEST_CSRF_SECRET = 'a'.repeat(40);
const APP_ORIGIN = 'http://localhost:5173';

function createTestConfig(overrides = {}) {
  return loadConfig(
    {
      NODE_ENV: 'test',
      PORT: '3000',
      APP_ORIGIN,
      TRUST_PROXY: 'false',
      DATABASE_URL: 'postgres://kidsguard:test@localhost:5432/kidsguard_test',
      GOOGLE_CLIENT_ID: 'google-cid',
      GOOGLE_CLIENT_SECRET: 'google-csec',
      GOOGLE_REDIRECT_URI: `${APP_ORIGIN}/api/auth/google/callback`,
      CSRF_SECRET: TEST_CSRF_SECRET,
      DEMO_MODE: 'true',
      ...overrides,
    },
    { loadDotEnv: false }
  );
}

function createAuthSessionDb(rawToken) {
  const tokenHash = sha256Hex(rawToken);
  return {
    tokenHash,
    csrf: deriveCsrfToken(TEST_CSRF_SECRET, tokenHash),
    db: {
      async query(sql) {
        if (sql.includes('FROM sessions s')) {
          return {
            rows: [
              {
                session_id: '1',
                token_hash: tokenHash,
                expires_at: new Date(Date.now() + 60_000).toISOString(),
                needs_last_seen_update: false,
                parent_id: '1',
                google_sub: 'sub-1',
                email: 'p@example.com',
                name: 'Parent',
                avatar_url: null,
                timezone: 'Asia/Ho_Chi_Minh',
                demo_seeded_at: null,
                created_at: new Date().toISOString(),
              },
            ],
            rowCount: 1,
          };
        }
        return { rows: [], rowCount: 0 };
      },
      async end() {},
    },
  };
}

describe('Fastify fast HTTP unit tests (no DB required)', () => {
  it('GET /api/health returns 200 ok and 503 without leaking error text', async (t) => {
    let shouldFail = false;
    const db = {
      async query(sql) {
        if (sql.trim() === 'SELECT 1') {
          if (shouldFail) throw new Error('simulated postgres password leak');
          return { rows: [{ '?column?': 1 }], rowCount: 1 };
        }
        return { rows: [], rowCount: 0 };
      },
      async end() {},
    };
    const app = await buildApp({ config: createTestConfig(), db, enableScheduler: false });
    t.after(() => app.close());

    const okRes = await app.inject({ method: 'GET', url: '/api/health' });
    assert.equal(okRes.statusCode, 200);
    assert.deepEqual(okRes.json(), { status: 'ok', db: 'ok' });
    assert.equal(okRes.headers['cache-control'], 'no-store');

    shouldFail = true;
    const failRes = await app.inject({ method: 'GET', url: '/api/health' });
    assert.equal(failRes.statusCode, 503);
    assert.deepEqual(failRes.json(), { status: 'error', db: 'error' });
    assert.equal(failRes.body.includes('password'), false);
  });

  it('rejects OAuth callback missing kds_oauth_state cookie before touching DB', async (t) => {
    let dbTouched = false;
    const db = {
      async query() {
        dbTouched = true;
        return { rows: [], rowCount: 0 };
      },
      async end() {},
    };
    const app = await buildApp({ config: createTestConfig(), db, enableScheduler: false });
    t.after(() => app.close());

    const res = await app.inject({
      method: 'GET',
      url: '/api/auth/google/callback?code=abc&state=some-state',
    });
    assert.equal(res.statusCode, 401);
    assert.equal(res.json().error.code, 'INVALID_OAUTH_STATE');
    assert.equal(dbTouched, false);
  });

  it('maps malformed JSON (400) and unsupported Content-Type (415) without returning 500', async (t) => {
    const rawToken = 'unit-session-token';
    const { csrf, db } = createAuthSessionDb(rawToken);
    const app = await buildApp({ config: createTestConfig(), db, enableScheduler: false });
    t.after(() => app.close());

    const badJson = await app.inject({
      method: 'PATCH',
      url: '/api/me',
      headers: {
        cookie: `${SESSION_COOKIE_NAME}=${rawToken}`,
        origin: APP_ORIGIN,
        'x-csrf-token': csrf,
        'content-type': 'application/json',
      },
      payload: '{bad json',
    });
    assert.equal(badJson.statusCode, 400);
    assert.equal(badJson.json().error.code, 'INVALID_JSON');

    const badMedia = await app.inject({
      method: 'PATCH',
      url: '/api/me',
      headers: {
        cookie: `${SESSION_COOKIE_NAME}=${rawToken}`,
        origin: APP_ORIGIN,
        'x-csrf-token': csrf,
        'content-type': 'application/xml',
      },
      payload: '<xml/>',
    });
    assert.equal(badMedia.statusCode, 415);
    assert.equal(badMedia.json().error.code, 'UNSUPPORTED_MEDIA_TYPE');

    // Verify OAuth state cookie name constant matches route behavior
    const start = await app.inject({ method: 'GET', url: '/api/auth/google' });
    assert.equal(start.statusCode, 302);
    assert.match(String(start.headers['set-cookie']), new RegExp(`${OAUTH_STATE_COOKIE_NAME}=`));
  });

  it('rejects oversized JSON body (> 64 KiB) with 413 PAYLOAD_TOO_LARGE', async (t) => {
    const rawToken = 'unit-body-limit-token';
    const { csrf, db } = createAuthSessionDb(rawToken);
    const app = await buildApp({ config: createTestConfig(), db, enableScheduler: false });
    t.after(() => app.close());

    const oversizedPayload = JSON.stringify({ name: 'a'.repeat(70 * 1024) });
    const res = await app.inject({
      method: 'PATCH',
      url: '/api/me',
      headers: {
        cookie: `${SESSION_COOKIE_NAME}=${rawToken}`,
        origin: APP_ORIGIN,
        'x-csrf-token': csrf,
        'content-type': 'application/json',
      },
      payload: oversizedPayload,
    });
    assert.equal(res.statusCode, 413);
    assert.equal(res.json().error.code, 'PAYLOAD_TOO_LARGE');
  });

  it('hides internal error message and SQL details in production 500 error responses', async (t) => {
    const prodConfig = createTestConfig({
      NODE_ENV: 'production',
      DEMO_MODE: 'false',
      TRUST_PROXY: 'loopback, uniquelocal',
      APP_ORIGIN: 'https://kidsguard.example.com',
      GOOGLE_REDIRECT_URI: 'https://kidsguard.example.com/api/auth/google/callback',
    });

    const brokenDb = {
      async query() {
        throw new Error('SELECT secret_password FROM pg_shadow failed');
      },
      async connect() {
        throw new Error('connection secret leaked');
      },
      async end() {},
    };

    const app = await buildApp({
      config: prodConfig,
      db: brokenDb,
      enableScheduler: false,
      logger: false,
    });
    t.after(() => app.close());

    const tokenHash = sha256Hex('any-token');
    const csrf = deriveCsrfToken(TEST_CSRF_SECRET, tokenHash);
    const res = await app.inject({
      method: 'GET',
      url: '/api/me',
      headers: { cookie: `${SESSION_COOKIE_NAME}=any-token`, 'x-csrf-token': csrf },
    });
    assert.equal(res.statusCode, 500);
    assert.deepEqual(res.json(), {
      error: {
        code: 'INTERNAL_ERROR',
        message: 'Đã xảy ra lỗi hệ thống.',
        details: [],
      },
    });
    assert.equal(res.body.includes('secret_password'), false);
  });

  it('runs auth and CSRF guards in onRequest before JSON parsing/AJV validation (401/403, never 400)', async (t) => {
    const rawToken = 'onrequest-guard-token';
    const { csrf, db } = createAuthSessionDb(rawToken);
    const app = await buildApp({ config: createTestConfig(), db, enableScheduler: false });
    t.after(() => app.close());

    // Unauthenticated caller with invalid payload -> 401 UNAUTHENTICATED (not 400 VALIDATION_ERROR)
    const unauthInvalid = await app.inject({
      method: 'POST',
      url: '/api/children',
      headers: { 'content-type': 'application/json' },
      payload: JSON.stringify({ unknown_field: 123 }),
    });
    assert.equal(unauthInvalid.statusCode, 401);
    assert.equal(unauthInvalid.json().error.code, 'UNAUTHENTICATED');

    // Cross-origin forged mutation with invalid payload -> 403 FORBIDDEN_ORIGIN (not 400)
    const forgedInvalid = await app.inject({
      method: 'POST',
      url: '/api/children',
      headers: {
        cookie: `${SESSION_COOKIE_NAME}=${rawToken}`,
        origin: 'https://attacker.example',
        'x-csrf-token': csrf,
        'content-type': 'application/json',
      },
      payload: JSON.stringify({ unknown_field: 123 }),
    });
    assert.equal(forgedInvalid.statusCode, 403);
    assert.equal(forgedInvalid.json().error.code, 'FORBIDDEN_ORIGIN');
  });

  it('rejects NUL byte (\\u0000) and maps PostgreSQL 22021 to 400 VALIDATION_ERROR', async (t) => {
    const rawToken = 'nul-byte-token';
    const { csrf, db } = createAuthSessionDb(rawToken);
    const pg22021Db = {
      async query(sql, params) {
        if (sql.includes('FROM sessions s')) return db.query(sql, params);
        const pgErr = new Error('invalid byte sequence for encoding "UTF8": 0x00');
        pgErr.code = '22021';
        throw pgErr;
      },
      async connect() {
        return {
          query: async (sql) => {
            if (sql === 'BEGIN' || sql === 'ROLLBACK') return { rows: [], rowCount: 0 };
            const pgErr = new Error('invalid byte sequence for encoding "UTF8": 0x00');
            pgErr.code = '22021';
            throw pgErr;
          },
          release() {},
        };
      },
      async end() {},
    };
    const app = await buildApp({ config: createTestConfig(), db: pg22021Db, enableScheduler: false });
    t.after(() => app.close());

    // Validator-level NUL byte rejection on PATCH /api/me and POST /api/children
    const nulParent = await app.inject({
      method: 'PATCH',
      url: '/api/me',
      headers: {
        cookie: `${SESSION_COOKIE_NAME}=${rawToken}`,
        origin: APP_ORIGIN,
        'x-csrf-token': csrf,
      },
      payload: { name: 'Bad\u0000Name' },
    });
    assert.equal(nulParent.statusCode, 400);
    assert.equal(nulParent.json().error.code, 'VALIDATION_ERROR');

    const nulChild = await app.inject({
      method: 'POST',
      url: '/api/children',
      headers: {
        cookie: `${SESSION_COOKIE_NAME}=${rawToken}`,
        origin: APP_ORIGIN,
        'x-csrf-token': csrf,
      },
      payload: { display_name: 'Child\u0000Name' },
    });
    assert.equal(nulChild.statusCode, 400);
    assert.equal(nulChild.json().error.code, 'VALIDATION_ERROR');

    // Direct PG 22021 mapping fallback -> 400 VALIDATION_ERROR (never 500)
    const mapped22021 = await app.inject({
      method: 'PATCH',
      url: '/api/me',
      headers: {
        cookie: `${SESSION_COOKIE_NAME}=${rawToken}`,
        origin: APP_ORIGIN,
        'x-csrf-token': csrf,
      },
      payload: { name: 'Valid Name' },
    });
    assert.equal(mapped22021.statusCode, 400);
    assert.equal(mapped22021.json().error.code, 'VALIDATION_ERROR');
  });

  it('disables AJV type coercion on JSON bodies while preserving querystring coercion', async (t) => {
    const rawToken = 'strict-body-token';
    const { csrf, db } = createAuthSessionDb(rawToken);
    const app = await buildApp({ config: createTestConfig(), db, enableScheduler: false });
    t.after(() => app.close());

    const numericName = await app.inject({
      method: 'PATCH',
      url: '/api/me',
      headers: {
        cookie: `${SESSION_COOKIE_NAME}=${rawToken}`,
        origin: APP_ORIGIN,
        'x-csrf-token': csrf,
      },
      payload: { name: 123 },
    });
    assert.equal(numericName.statusCode, 400);
    assert.equal(numericName.json().error.code, 'VALIDATION_ERROR');

    const stringBoolRule = await app.inject({
      method: 'POST',
      url: '/api/rules',
      headers: {
        cookie: `${SESSION_COOKIE_NAME}=${rawToken}`,
        origin: APP_ORIGIN,
        'x-csrf-token': csrf,
      },
      payload: {
        child_id: '1',
        type: 'app_block',
        target_package: 'com.example.app',
        config: {},
        enabled: 'false',
      },
    });
    assert.equal(stringBoolRule.statusCode, 400);
    assert.equal(stringBoolRule.json().error.code, 'VALIDATION_ERROR');

    // Querystring integer coercion still works (page=2&limit=10)
    const alertsQuery = await app.inject({
      method: 'GET',
      url: '/api/alerts?page=2&limit=10',
      headers: { cookie: `${SESSION_COOKIE_NAME}=${rawToken}` },
    });
    assert.equal(alertsQuery.statusCode, 200);
    assert.equal(alertsQuery.json().pagination.page, 2);
    assert.equal(alertsQuery.json().pagination.limit, 10);
  });

  it('config.js rejects wildcard TRUST_PROXY CIDRs and cross-origin GOOGLE_REDIRECT_URI, and accepts http://[::1]:8080', () => {
    const prodOverrides = {
      NODE_ENV: 'production',
      DEMO_MODE: 'false',
      TRUST_PROXY: 'loopback, uniquelocal',
      APP_ORIGIN: 'https://kidsguard.example.com',
      GOOGLE_REDIRECT_URI: 'https://kidsguard.example.com/api/auth/google/callback',
    };

    for (const badProxy of ['0.0.0.0/0', '::/0', '::ffff:0:0/96', '2']) {
      assert.throws(() => createTestConfig({ ...prodOverrides, TRUST_PROXY: badProxy }), /TRUST_PROXY/);
    }

    assert.throws(
      () =>
        createTestConfig({
          ...prodOverrides,
          GOOGLE_REDIRECT_URI: 'http://localhost:5173/api/auth/google/callback',
        }),
      /must match APP_ORIGIN/
    );

    const loopbackV6 = createTestConfig({
      ...prodOverrides,
      APP_ORIGIN: 'http://[::1]:8080',
      GOOGLE_REDIRECT_URI: 'http://[::1]:8080/api/auth/google/callback',
    });
    assert.equal(loopbackV6.appOrigin, 'http://[::1]:8080');
  });

  it('enforces Phase 2 agent auth in onRequest before JSON parsing/validation, strict pairing body types, and NUL-byte checks', async (t) => {
    const rawSessionToken = 'phase2-session-token';
    const rawAgentToken = 'phase2-agent-token-valid';
    const agentTokenHash = sha256Hex(rawAgentToken);
    const { csrf, db: sessionDb } = createAuthSessionDb(rawSessionToken);

    const db = {
      async query(sql, params) {
        if (sql.includes('FROM sessions s')) return sessionDb.query(sql, params);
        if (sql.includes('FROM devices d') && sql.includes('d.agent_token_hash = $1')) {
          if (params?.[0] === agentTokenHash) {
            return {
              rows: [
                {
                  device_id: '42',
                  child_id: '7',
                  device_name: 'Galaxy S24',
                  platform: 'android',
                  os_version: 'Android 15',
                  agent_version: 'adb-bridge/1.0',
                  parent_id: '1',
                  child_display_name: 'Bảo An',
                  child_timezone: 'Asia/Ho_Chi_Minh',
                  primary_source: 'mock',
                  primary_source_locked: false,
                  child_status: 'active',
                  parent_timezone: 'Asia/Ho_Chi_Minh',
                },
              ],
              rowCount: 1,
            };
          }
          return { rows: [], rowCount: 0 };
        }
        return { rows: [], rowCount: 0 };
      },
      async end() {},
    };

    const app = await buildApp({ config: createTestConfig(), db, enableScheduler: false });
    t.after(() => app.close());

    // POST /api/usage without Bearer token AND malformed JSON -> 401 INVALID_AGENT_TOKEN (never 400!)
    const noAuthBadJson = await app.inject({
      method: 'POST',
      url: '/api/usage',
      headers: { 'content-type': 'application/json' },
      payload: '{broken json',
    });
    assert.equal(noAuthBadJson.statusCode, 401);
    assert.equal(noAuthBadJson.json().error.code, 'INVALID_AGENT_TOKEN');

    // POST /api/usage with unknown Bearer token AND invalid schema body -> 401 INVALID_AGENT_TOKEN (never 400!)
    const badTokenInvalidBody = await app.inject({
      method: 'POST',
      url: '/api/usage',
      headers: {
        authorization: 'Bearer wrong-agent-token',
        'content-type': 'application/json',
      },
      payload: JSON.stringify({ unknown: true }),
    });
    assert.equal(badTokenInvalidBody.statusCode, 401);
    assert.equal(badTokenInvalidBody.json().error.code, 'INVALID_AGENT_TOKEN');

    // POST /api/usage with valid Bearer token rejects coerced string integer & future reported_at
    const coercedUsage = await app.inject({
      method: 'POST',
      url: '/api/usage',
      headers: { authorization: `Bearer ${rawAgentToken}` },
      payload: {
        reported_at: new Date().toISOString(),
        battery_level: '84',
        snapshots: [],
      },
    });
    assert.equal(coercedUsage.statusCode, 400);
    assert.equal(coercedUsage.json().error.code, 'VALIDATION_ERROR');

    const futureUsage = await app.inject({
      method: 'POST',
      url: '/api/usage',
      headers: { authorization: `Bearer ${rawAgentToken}` },
      payload: {
        reported_at: new Date(Date.now() + 10 * 60 * 1000).toISOString(),
        snapshots: [],
      },
    });
    assert.equal(futureUsage.statusCode, 400);
    assert.equal(futureUsage.json().error.code, 'INVALID_REPORTED_AT');

    // POST /api/devices/pair enforces strict JSON types (coerceTypes: false), platform enum, NUL byte & code format
    const numericCode = await app.inject({
      method: 'POST',
      url: '/api/devices/pair',
      payload: { code: 12345678, device_name: 'Pixel 9' },
    });
    assert.equal(numericCode.statusCode, 400);
    assert.equal(numericCode.json().error.code, 'VALIDATION_ERROR');

    const mockPlatform = await app.inject({
      method: 'POST',
      url: '/api/devices/pair',
      payload: { code: 'ABCD-2345', device_name: 'Pixel 9', platform: 'mock' },
    });
    assert.equal(mockPlatform.statusCode, 400);
    assert.equal(mockPlatform.json().error.code, 'VALIDATION_ERROR');

    const nulDeviceName = await app.inject({
      method: 'POST',
      url: '/api/devices/pair',
      payload: { code: 'ABCD-2345', device_name: 'Pixel\u00009' },
    });
    assert.equal(nulDeviceName.statusCode, 400);
    assert.equal(nulDeviceName.json().error.code, 'VALIDATION_ERROR');

    const malformedCode = await app.inject({
      method: 'POST',
      url: '/api/devices/pair',
      payload: { code: '0000-1111', device_name: 'Pixel 9' },
    });
    assert.equal(malformedCode.statusCode, 400);
    assert.equal(malformedCode.json().error.code, 'INVALID_PAIRING_CODE');

    // Pairing-code and device-revoke routes enforce auth + CSRF in onRequest before body parsing
    const unauthPairCode = await app.inject({
      method: 'POST',
      url: '/api/children/1/pairing-code',
      payload: { bad: true },
    });
    assert.equal(unauthPairCode.statusCode, 401);

    const forgedRevoke = await app.inject({
      method: 'DELETE',
      url: '/api/devices/1',
      headers: {
        cookie: `${SESSION_COOKIE_NAME}=${rawSessionToken}`,
        origin: 'https://attacker.example',
        'x-csrf-token': csrf,
      },
    });
    assert.equal(forgedRevoke.statusCode, 403);
    assert.equal(forgedRevoke.json().error.code, 'FORBIDDEN_ORIGIN');
  });
});
