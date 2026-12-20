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
});
