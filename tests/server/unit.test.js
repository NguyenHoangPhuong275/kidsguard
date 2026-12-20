import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

import { createGoogleOAuthClient, validateIdTokenClaims } from '../../server/src/auth/google.js';
import { loadConfig } from '../../server/src/config.js';
import { buildDemoSeedDataset } from '../../server/src/connectors/mock.js';
import { withTransaction } from '../../server/src/db.js';
import { startOfflineCheckScheduler } from '../../server/src/jobs/offline-check.js';
import { sanitizeAuditPayload } from '../../server/src/lib/audit.js';
import {
  createPkceChallenge,
  deriveCsrfToken,
  generateRandomToken,
  sha256Hex,
  timingSafeEqualStrings,
} from '../../server/src/lib/crypto.js';
import {
  buildDateSeries,
  formatDateInTimeZone,
  getIsoWeekdayForDateString,
  isValidDateString,
  isValidTimeZone,
} from '../../server/src/lib/timezone.js';
import {
  updateRuleBodySchema,
  validateAndNormalizeRulePayload,
} from '../../server/src/schemas/rules.js';
import { validateChildInput } from '../../server/src/services/children.js';
import {
  extractBearerToken,
  generatePairingCode,
  normalizePairingCode,
  PAIRING_CODE_ALPHABET,
} from '../../server/src/services/devices.js';
import { evaluateRulesForDate } from '../../server/src/services/rule-evaluator.js';
import {
  resolveUsageDateRange,
  validateAndNormalizeUsageIngestion,
} from '../../server/src/services/usage.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const VALID_CSRF_SECRET = '0123456789abcdef0123456789abcdef';

describe('config.js fail-fast rules', () => {
  const baseProdEnv = {
    NODE_ENV: 'production',
    DEMO_MODE: 'false',
    TRUST_PROXY: 'loopback, uniquelocal',
    DATABASE_URL: 'postgres://u:p@localhost:5432/kidsguard',
    CSRF_SECRET: VALID_CSRF_SECRET,
    APP_ORIGIN: 'https://kidsguard.example.com',
    GOOGLE_CLIENT_ID: 'cid',
    GOOGLE_CLIENT_SECRET: 'csec',
    GOOGLE_REDIRECT_URI: 'https://kidsguard.example.com/api/auth/google/callback',
  };

  it('fails fast when NODE_ENV=production and DEMO_MODE=true', () => {
    assert.throws(
      () => loadConfig({ ...baseProdEnv, DEMO_MODE: 'true' }, { loadDotEnv: false }),
      /DEMO_MODE=true is forbidden/
    );
  });

  it('fails fast when TRUST_PROXY=true or non-HTTPS public APP_ORIGIN in production', () => {
    assert.throws(
      () => loadConfig({ ...baseProdEnv, TRUST_PROXY: 'true' }, { loadDotEnv: false }),
      /TRUST_PROXY=true is forbidden/
    );
    assert.throws(
      () =>
        loadConfig(
          { ...baseProdEnv, APP_ORIGIN: 'http://kidsguard.example.com' },
          { loadDotEnv: false }
        ),
      /must use https in production/
    );
  });

  it('rejects malformed integer env values like 3000abc or 7.5 and short CSRF_SECRET', () => {
    assert.throws(
      () =>
        loadConfig(
          {
            NODE_ENV: 'development',
            PORT: '3000abc',
            DATABASE_URL: 'postgres://u:p@localhost:5432/kidsguard',
            CSRF_SECRET: VALID_CSRF_SECRET,
          },
          { loadDotEnv: false }
        ),
      /PORT must be an integer/
    );
    assert.throws(
      () =>
        loadConfig(
          {
            NODE_ENV: 'development',
            SESSION_TTL_DAYS: '7.5',
            DATABASE_URL: 'postgres://u:p@localhost:5432/kidsguard',
            CSRF_SECRET: VALID_CSRF_SECRET,
          },
          { loadDotEnv: false }
        ),
      /SESSION_TTL_DAYS must be an integer/
    );
    assert.throws(
      () =>
        loadConfig(
          {
            NODE_ENV: 'development',
            DATABASE_URL: 'postgres://u:p@localhost:5432/kidsguard',
            CSRF_SECRET: 'too-short',
          },
          { loadDotEnv: false }
        ),
      /at least 32 bytes/
    );
  });

  it('loads valid production config with named TRUST_PROXY subnets', () => {
    const cfg = loadConfig(baseProdEnv, { loadDotEnv: false });
    assert.equal(cfg.isProduction, true);
    assert.equal(cfg.demoMode, false);
    assert.equal(cfg.trustProxy, 'loopback, uniquelocal');
    assert.equal(cfg.appOrigin, 'https://kidsguard.example.com');
  });

  it('rejects wildcard TRUST_PROXY CIDRs, raw hop counts in prod, and cross-origin GOOGLE_REDIRECT_URI; accepts http://[::1]', () => {
    for (const badProxy of ['0.0.0.0/0', '::/0', '::ffff:0:0/96', '::ffff:0.0.0.0/96', '2', 'loopback, bogus']) {
      assert.throws(
        () => loadConfig({ ...baseProdEnv, TRUST_PROXY: badProxy }, { loadDotEnv: false }),
        /TRUST_PROXY/
      );
    }

    assert.throws(
      () =>
        loadConfig(
          {
            ...baseProdEnv,
            GOOGLE_REDIRECT_URI: 'http://localhost:5173/api/auth/google/callback',
          },
          { loadDotEnv: false }
        ),
      /must match APP_ORIGIN/
    );

    const ipv6Loopback = loadConfig(
      {
        ...baseProdEnv,
        APP_ORIGIN: 'http://[::1]:8080',
        GOOGLE_REDIRECT_URI: 'http://[::1]:8080/api/auth/google/callback',
        TRUST_PROXY: 'loopback,uniquelocal,10.0.0.0/8,::1/128',
      },
      { loadDotEnv: false }
    );
    assert.equal(ipv6Loopback.appOrigin, 'http://[::1]:8080');
    assert.equal(ipv6Loopback.trustProxy, 'loopback, uniquelocal, 10.0.0.0/8, ::1/128');
  });
});

describe('crypto helpers', () => {
  it('derives deterministic HMAC CSRF tokens and verifies in constant time', () => {
    const tokenHash = sha256Hex(generateRandomToken(32));
    const csrf1 = deriveCsrfToken(VALID_CSRF_SECRET, tokenHash);
    const csrf2 = deriveCsrfToken(VALID_CSRF_SECRET, tokenHash);
    const other = deriveCsrfToken(VALID_CSRF_SECRET, sha256Hex('different'));

    assert.equal(timingSafeEqualStrings(csrf1, csrf2), true);
    assert.equal(timingSafeEqualStrings(csrf1, other), false);
    assert.equal(timingSafeEqualStrings(csrf1, 'short'), false);
  });

  it('computes RFC 7636 PKCE S256 challenge correctly', () => {
    const verifier = 'dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk';
    assert.equal(createPkceChallenge(verifier), 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM');
  });
});

describe('timezone and date range helpers', () => {
  it('validates IANA timezones, rejects raw offsets, and handles Asia/Ho_Chi_Minh midnight boundary', () => {
    assert.equal(isValidTimeZone('Asia/Ho_Chi_Minh'), true);
    assert.equal(isValidTimeZone('Invalid/Zone'), false);
    assert.equal(isValidTimeZone('+07:00'), false);
    assert.equal(isValidTimeZone('-05:00'), false);

    // 2026-12-20 17:30 UTC == 2026-12-21 00:30 in Asia/Ho_Chi_Minh (UTC+7)
    const instant = new Date('2026-12-20T17:30:00.000Z');
    assert.equal(formatDateInTimeZone(instant, 'UTC'), '2026-12-20');
    assert.equal(formatDateInTimeZone(instant, 'Asia/Ho_Chi_Minh'), '2026-12-21');
  });

  it('computes ISO weekday (1=Mon .. 7=Sun) and rejects invalid calendar dates', () => {
    assert.equal(getIsoWeekdayForDateString('2026-12-20'), 7); // Sunday
    assert.equal(getIsoWeekdayForDateString('2026-12-21'), 1); // Monday
    assert.equal(isValidDateString('2026-02-28'), true);
    assert.equal(isValidDateString('2026-02-30'), false);
    assert.deepEqual(buildDateSeries('2026-12-19', '2026-12-21'), [
      '2026-12-19',
      '2026-12-20',
      '2026-12-21',
    ]);
  });

  it('enforces max 90-day range, from <= to, date bounds, and rejects days + from/to together', () => {
    const fixedNow = new Date('2026-12-20T10:00:00Z');
    assert.throws(
      () =>
        resolveUsageDateRange({
          days: 7,
          from: '2026-12-01',
          to: '2026-12-10',
          timeZone: 'Asia/Ho_Chi_Minh',
          now: fixedNow,
        }),
      /Không thể truyền đồng thời/
    );
    assert.throws(
      () =>
        resolveUsageDateRange({
          from: '2026-12-20',
          to: '2026-12-10',
          timeZone: 'Asia/Ho_Chi_Minh',
          now: fixedNow,
        }),
      /không được lớn hơn/
    );
    assert.throws(
      () =>
        resolveUsageDateRange({
          from: '2026-01-01',
          to: '2026-06-01',
          timeZone: 'Asia/Ho_Chi_Minh',
          now: fixedNow,
        }),
      /tối đa 90 ngày/
    );
    assert.throws(
      () =>
        resolveUsageDateRange({
          from: '2099-01-01',
          to: '2099-01-10',
          timeZone: 'Asia/Ho_Chi_Minh',
          now: fixedNow,
        }),
      /Khoảng ngày phải nằm trong/
    );
  });
});

describe('audit redaction and Date preservation', () => {
  it('preserves Date as ISO string, redacts Buffers/ArrayBuffer & sensitive keys (snake + camelCase) recursively', () => {
    const ts = new Date('2026-12-20T11:22:33.000Z');
    const clean = sanitizeAuditPayload({
      display_name: 'Minh Anh',
      created_at: ts,
      raw_buf: Buffer.from('secret-bytes'),
      raw_ab: new ArrayBuffer(8),
      token_hash: 'abc123',
      apiKey: 'k-123',
      privateKey: 'pk-123',
      encryptionKey: 'ek-123',
      codeVerifier: 'cv-123',
      nested: {
        cookie: 'kds_session=xyz',
        code_verifier: 'secret-verifier',
        csrf_token: 'hmac-value',
        dedupe_key: 'daily_limit_exceeded:1:2:2026-12-20',
      },
    });
    assert.equal(clean.display_name, 'Minh Anh');
    assert.equal(clean.created_at, '2026-12-20T11:22:33.000Z');
    assert.equal(clean.raw_buf, '[REDACTED]');
    assert.equal(clean.raw_ab, '[REDACTED]');
    assert.equal(clean.token_hash, '[REDACTED]');
    assert.equal(clean.apiKey, '[REDACTED]');
    assert.equal(clean.privateKey, '[REDACTED]');
    assert.equal(clean.encryptionKey, '[REDACTED]');
    assert.equal(clean.codeVerifier, '[REDACTED]');
    assert.equal(clean.nested.cookie, '[REDACTED]');
    assert.equal(clean.nested.code_verifier, '[REDACTED]');
    assert.equal(clean.nested.csrf_token, '[REDACTED]');
    assert.equal(clean.nested.dedupe_key, 'daily_limit_exceeded:1:2:2026-12-20');
  });
});

describe('Google OIDC ID token verification', () => {
  const nowSec = 1_800_000_000;
  const basePayload = {
    iss: 'https://accounts.google.com',
    aud: 'google-client-id',
    sub: 'sub-123',
    email: 'parent@example.com',
    email_verified: true,
    name: 'Phụ huynh A',
    nonce: 'nonce-abc',
    iat: nowSec - 60,
    exp: nowSec + 600,
  };

  it('validates good claims (both Google issuers) and rejects bad iss/aud/exp/iat/nonce/email_verified', () => {
    const profile = validateIdTokenClaims(basePayload, {
      clientId: 'google-client-id',
      expectedNonce: 'nonce-abc',
      nowSeconds: nowSec,
    });
    assert.equal(profile.googleSub, 'sub-123');

    const bareIssuerProfile = validateIdTokenClaims(
      { ...basePayload, iss: 'accounts.google.com' },
      {
        clientId: 'google-client-id',
        expectedNonce: 'nonce-abc',
        nowSeconds: nowSec,
      }
    );
    assert.equal(bareIssuerProfile.googleSub, 'sub-123');

    for (const mutated of [
      { ...basePayload, iss: 'https://evil.example' },
      { ...basePayload, aud: 'other-client' },
      { ...basePayload, exp: nowSec - 1 },
      { ...basePayload, exp: Number.NaN },
      { ...basePayload, exp: Number.POSITIVE_INFINITY },
      { ...basePayload, iat: Number.NaN },
      { ...basePayload, iat: Number.POSITIVE_INFINITY },
      { ...basePayload, iat: Number.NEGATIVE_INFINITY },
      { ...basePayload, nonce: 'wrong' },
      { ...basePayload, email_verified: false },
    ]) {
      assert.throws(
        () =>
          validateIdTokenClaims(mutated, {
            clientId: 'google-client-id',
            expectedNonce: 'nonce-abc',
            nowSeconds: nowSec,
          }),
        (err) => err.statusCode === 401
      );
    }
  });

  it('verifies RS256 signature against JWKS, rejects tampered token and null JWT header (401, never 500)', async () => {
    const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
    const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'kid-test-1', alg: 'RS256', use: 'sig' };

    const headerSeg = Buffer.from(JSON.stringify({ alg: 'RS256', kid: 'kid-test-1', typ: 'JWT' })).toString('base64url');
    const payloadSeg = Buffer.from(JSON.stringify(basePayload)).toString('base64url');
    const signingInput = `${headerSeg}.${payloadSeg}`;
    const sigSeg = crypto.sign('RSA-SHA256', Buffer.from(signingInput, 'ascii'), privateKey).toString('base64url');
    const token = `${signingInput}.${sigSeg}`;

    const client = createGoogleOAuthClient(
      {
        googleClientId: 'google-client-id',
        googleClientSecret: 'secret',
        googleRedirectUri: 'http://localhost:5173/api/auth/google/callback',
      },
      {
        fetchImpl: async () => ({
          ok: true,
          headers: new Map([['cache-control', 'max-age=300']]),
          json: async () => ({ keys: [jwk] }),
        }),
      }
    );

    const verified = await client.verifyIdToken(token, {
      expectedNonce: 'nonce-abc',
      nowSeconds: nowSec,
    });
    assert.equal(verified.email, 'parent@example.com');

    // JSON null header (`bnVsbA`) must return 401 INVALID_ID_TOKEN, never TypeError 500
    await assert.rejects(
      client.verifyIdToken(`bnVsbA.${payloadSeg}.${sigSeg}`, {
        expectedNonce: 'nonce-abc',
        nowSeconds: nowSec,
      }),
      (err) => err.statusCode === 401 && err.code === 'INVALID_ID_TOKEN'
    );

    // Tampered payload rejected
    const tamperedPayload = Buffer.from(
      JSON.stringify({ ...basePayload, email: 'attacker@example.com' })
    ).toString('base64url');
    await assert.rejects(
      client.verifyIdToken(`${headerSeg}.${tamperedPayload}.${sigSeg}`, {
        expectedNonce: 'nonce-abc',
        nowSeconds: nowSec,
      }),
      (err) => err.statusCode === 401 && err.code === 'INVALID_ID_TOKEN'
    );
  });

  it('rejects empty clientId and future/non-finite nbf, and sanitizes non-HTTP or oversized picture URLs', () => {
    assert.throws(
      () =>
        validateIdTokenClaims(
          { ...basePayload, aud: '' },
          { clientId: '', expectedNonce: 'nonce-abc', nowSeconds: nowSec }
        ),
      (err) => err.statusCode === 401 && err.code === 'INVALID_ID_TOKEN'
    );

    for (const badNbf of [nowSec + 301, Number.NaN, Number.POSITIVE_INFINITY, '123', null]) {
      assert.throws(
        () =>
          validateIdTokenClaims(
            { ...basePayload, nbf: badNbf },
            { clientId: 'google-client-id', expectedNonce: 'nonce-abc', nowSeconds: nowSec }
          ),
        (err) => err.statusCode === 401 && err.code === 'INVALID_ID_TOKEN'
      );
    }

    const okWithNbf = validateIdTokenClaims(
      {
        ...basePayload,
        nbf: nowSec + 250,
        picture: 'https://lh3.googleusercontent.com/a/valid-avatar',
      },
      { clientId: 'google-client-id', expectedNonce: 'nonce-abc', nowSeconds: nowSec }
    );
    assert.equal(okWithNbf.avatarUrl, 'https://lh3.googleusercontent.com/a/valid-avatar');

    for (const badPic of [
      'javascript:alert(1)',
      'data:image/png;base64,AAAA',
      `https://example.com/${'a'.repeat(500)}`,
    ]) {
      const sanitized = validateIdTokenClaims(
        { ...basePayload, picture: badPic },
        { clientId: 'google-client-id', expectedNonce: 'nonce-abc', nowSeconds: nowSec }
      );
      assert.equal(sanitized.avatarUrl, null);
    }
  });

  it('handles JWKS key rotation, cooldown without stamping failed refreshes, empty-keyset preservation, and token exchange errors', async () => {
    const pair1 = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
    const pair2 = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
    const jwk1 = { ...pair1.publicKey.export({ format: 'jwk' }), kid: 'kid-rot-1', alg: 'RS256', use: 'sig' };
    const jwk2 = { ...pair2.publicKey.export({ format: 'jwk' }), kid: 'kid-rot-2', alg: 'RS256', use: 'sig' };

    const signToken = (kid, privateKey) => {
      const h = Buffer.from(JSON.stringify({ alg: 'RS256', kid, typ: 'JWT' })).toString('base64url');
      const p = Buffer.from(JSON.stringify(basePayload)).toString('base64url');
      const input = `${h}.${p}`;
      const s = crypto.sign('RSA-SHA256', Buffer.from(input, 'ascii'), privateKey).toString('base64url');
      return `${input}.${s}`;
    };

    const token1 = signToken('kid-rot-1', pair1.privateKey);
    const token2 = signToken('kid-rot-2', pair2.privateKey);
    const tokenUnknown = signToken('kid-unknown', pair2.privateKey);

    let jwksCalls = 0;
    const jwksResponses = [
      // 1. Initial load: only jwk1
      () => ({ ok: true, headers: new Map([['cache-control', 'max-age=300']]), json: async () => ({ keys: [jwk1] }) }),
      // 2. Forced refresh returns empty RSA keyset -> must throw 502 and NOT overwrite valid cache or stamp cooldown
      () => ({ ok: true, headers: new Map([['cache-control', 'max-age=300']]), json: async () => ({ keys: [{ kty: 'EC', kid: 'bad' }] }) }),
      // 3. Immediate next forced refresh succeeds (proving failed fetch did NOT stamp cooldown) and delivers jwk2
      () => ({ ok: true, headers: new Map([['cache-control', 'max-age=300']]), json: async () => ({ keys: [jwk1, jwk2] }) }),
    ];

    let tokenResponse = { ok: true, status: 200, json: async () => ({ id_token: token1 }) };

    const client = createGoogleOAuthClient(
      {
        googleClientId: 'google-client-id',
        googleClientSecret: 'secret',
        googleRedirectUri: 'http://localhost:5173/api/auth/google/callback',
      },
      {
        fetchImpl: async (url) => {
          if (String(url).includes('certs')) {
            const idx = jwksCalls;
            jwksCalls += 1;
            const factory = jwksResponses[idx] || jwksResponses[jwksResponses.length - 1];
            return factory();
          }
          return tokenResponse;
        },
      }
    );

    // Initial verify uses jwk1
    const v1 = await client.verifyIdToken(token1, { expectedNonce: 'nonce-abc', nowSeconds: nowSec });
    assert.equal(v1.googleSub, 'sub-123');
    assert.equal(jwksCalls, 1);

    // Unknown kid triggers forced refresh #2 which returns empty RSA keyset -> 502 GOOGLE_JWKS_ERROR
    await assert.rejects(
      client.verifyIdToken(token2, { expectedNonce: 'nonce-abc', nowSeconds: nowSec }),
      (err) => err.statusCode === 502 && err.code === 'GOOGLE_JWKS_ERROR'
    );
    assert.equal(jwksCalls, 2);

    // Existing valid cache (jwk1) must still work without fetching!
    const v1Cached = await client.verifyIdToken(token1, { expectedNonce: 'nonce-abc', nowSeconds: nowSec });
    assert.equal(v1Cached.googleSub, 'sub-123');
    assert.equal(jwksCalls, 2);

    // Failed forced refresh must NOT have stamped cooldown, so token2 retries immediately and succeeds via jwk2
    const v2 = await client.verifyIdToken(token2, { expectedNonce: 'nonce-abc', nowSeconds: nowSec });
    assert.equal(v2.googleSub, 'sub-123');
    assert.equal(jwksCalls, 3);

    // Now that forced refresh succeeded, another unknown kid within 30s cooldown must NOT trigger fetch #4
    await assert.rejects(
      client.verifyIdToken(tokenUnknown, { expectedNonce: 'nonce-abc', nowSeconds: nowSec }),
      (err) => err.statusCode === 401 && err.code === 'INVALID_ID_TOKEN'
    );
    assert.equal(jwksCalls, 3);

    // exchangeCodeForIdToken error mapping: 5xx -> 502, 4xx -> 401, missing id_token -> 401
    tokenResponse = { ok: false, status: 503, body: { cancel: async () => {} } };
    await assert.rejects(
      client.exchangeCodeForIdToken({ code: 'c', codeVerifier: 'v' }),
      (err) => err.statusCode === 502 && err.code === 'OAUTH_UPSTREAM_ERROR'
    );

    tokenResponse = { ok: false, status: 400, body: { cancel: async () => {} } };
    await assert.rejects(
      client.exchangeCodeForIdToken({ code: 'c', codeVerifier: 'v' }),
      (err) => err.statusCode === 401 && err.code === 'OAUTH_EXCHANGE_FAILED'
    );

    tokenResponse = { ok: true, status: 200, json: async () => ({ access_token: 'discarded' }) };
    await assert.rejects(
      client.exchangeCodeForIdToken({ code: 'c', codeVerifier: 'v' }),
      (err) => err.statusCode === 401 && err.code === 'OAUTH_EXCHANGE_FAILED'
    );
  });
});

describe('withTransaction error & rollback safety', () => {
  function createMockPool({ failBegin = false, failRollback = false } = {}) {
    const client = new EventEmitter();
    const released = [];
    const queries = [];
    client.query = async (sql) => {
      queries.push(sql);
      if (sql === 'BEGIN' && failBegin) throw new Error('begin timeout');
      if (sql === 'ROLLBACK' && failRollback) throw new Error('rollback broken socket');
      return { rows: [], rowCount: 0 };
    };
    client.release = (destroy) => {
      released.push(Boolean(destroy));
    };
    return {
      pool: { connect: async () => client },
      client,
      released,
      queries,
    };
  }

  it('destroys client (release(true)) when ROLLBACK throws and cleans up error listener', async () => {
    const { pool, client, released } = createMockPool({ failRollback: true });
    await assert.rejects(
      withTransaction(pool, async () => {
        throw new Error('business error');
      }),
      /business error/
    );
    assert.deepEqual(released, [true]);
    assert.equal(client.listenerCount('error'), 0);
  });

  it('catches mid-transaction client error events without crashing and calls release(true)', async () => {
    const { pool, client, released, queries } = createMockPool();
    await assert.rejects(
      withTransaction(pool, async () => {
        client.emit('error', new Error('mid-tx TCP reset'));
        throw new Error('socket closed');
      }),
      /socket closed/
    );
    assert.deepEqual(released, [true]);
    assert.equal(queries.includes('ROLLBACK'), false);
    assert.equal(client.listenerCount('error'), 0);
  });

  it('calls release(true) if BEGIN fails and release(false) on clean commit', async () => {
    const broken = createMockPool({ failBegin: true });
    await assert.rejects(
      withTransaction(broken.pool, async () => 'never'),
      /begin timeout/
    );
    assert.deepEqual(broken.released, [true]);
    assert.equal(broken.queries.includes('ROLLBACK'), false);

    const healthy = createMockPool();
    const res = await withTransaction(healthy.pool, async () => 'ok');
    assert.equal(res, 'ok');
    assert.deepEqual(healthy.released, [false]);
    assert.equal(healthy.client.listenerCount('error'), 0);
  });
});

describe('rule schema validation & rule evaluator (MVP)', () => {
  it('enforces target_package as single source of truth and immutable on PATCH', () => {
    assert.equal('target_package' in updateRuleBodySchema.properties, false);
    assert.throws(
      () =>
        validateAndNormalizeRulePayload({
          type: 'app_block',
          target_package: 'com.tiktok',
          config: { package_name: 'com.tiktok' },
        }),
      /không được phép/
    );
    assert.throws(
      () =>
        validateAndNormalizeRulePayload({
          type: 'app_limit',
          target_package: null,
          config: { minutes: 30 },
        }),
      /target_package là bắt buộc/
    );
    assert.throws(
      () =>
        validateAndNormalizeRulePayload({
          type: 'daily_limit',
          target_package: 'com.should.fail',
          config: { minutes: 60, days: [1, 2, 3] },
        }),
      /không được có target_package/
    );
  });

  it('validates bedtime and school_time schedules (start === end, invalid HH:MM, empty days)', () => {
    const normalized = validateAndNormalizeRulePayload({
      type: 'bedtime',
      target_package: null,
      config: { start: '21:30', end: '06:30', days: [7, 1, 1] },
    });
    assert.deepEqual(normalized, {
      target_package: null,
      config: { start: '21:30', end: '06:30', days: [1, 7] },
    });

    assert.throws(
      () =>
        validateAndNormalizeRulePayload({
          type: 'bedtime',
          target_package: null,
          config: { start: '21:30', end: '21:30', days: [1, 2, 3] },
        }),
      (err) => err.code === 'VALIDATION_ERROR' && err.details.some((d) => d.field === 'config.end')
    );

    for (const badConfig of [
      { start: '24:00', end: '06:30', days: [1] },
      { start: '07:30', end: '9:30', days: [1] },
      { start: '07:30', end: '12:60', days: [1] },
    ]) {
      assert.throws(
        () =>
          validateAndNormalizeRulePayload({
            type: 'school_time',
            target_package: null,
            config: badConfig,
          }),
        (err) => err.code === 'VALIDATION_ERROR' && /HH:MM/.test(err.message)
      );
    }

    assert.throws(
      () =>
        validateAndNormalizeRulePayload({
          type: 'school_time',
          target_package: null,
          config: { start: '07:30', end: '11:30', days: [] },
        }),
      (err) => err.code === 'VALIDATION_ERROR' && err.details.some((d) => d.field === 'config.days')
    );
  });

  it('does not trigger on exact limit boundary (usedSeconds === limitMinutes * 60) and skips disabled rules', () => {
    const child = { id: '10', parent_id: '1', display_name: 'Minh Anh' };
    const boundaryRules = [
      { id: '201', type: 'daily_limit', target_package: null, config: { minutes: 60, days: [7] }, enabled: true },
      { id: '202', type: 'app_limit', target_package: 'com.youtube', config: { minutes: 60 }, enabled: true },
    ];
    const exactBoundaryUsage = [
      { device_id: '55', package_name: 'com.youtube', app_name: 'YouTube', foreground_seconds: 3600 },
    ];

    // Exact boundary: 3600 === 60 * 60 -> 0 alerts
    assert.deepEqual(
      evaluateRulesForDate({
        child,
        rules: boundaryRules,
        usageRows: exactBoundaryUsage,
        date: '2026-12-20',
      }),
      []
    );

    // 1 second over boundary triggers both rules
    const overByOne = evaluateRulesForDate({
      child,
      rules: boundaryRules,
      usageRows: [
        { device_id: '55', package_name: 'com.youtube', app_name: 'YouTube', foreground_seconds: 3601 },
      ],
      date: '2026-12-20',
    });
    assert.equal(overByOne.length, 2);

    // Disabled rules are skipped even when usage exceeds every threshold
    const disabledRules = [
      { id: '301', type: 'daily_limit', target_package: null, config: { minutes: 10, days: [7] }, enabled: false },
      { id: '302', type: 'app_limit', target_package: 'com.youtube', config: { minutes: 10 }, enabled: false },
      { id: '303', type: 'app_block', target_package: 'com.youtube', config: {}, enabled: false },
    ];
    assert.deepEqual(
      evaluateRulesForDate({
        child,
        rules: disabledRules,
        usageRows: [
          { device_id: '55', package_name: 'com.youtube', app_name: 'YouTube', foreground_seconds: 7200 },
        ],
        date: '2026-12-20',
      }),
      []
    );
  });

  it('evaluates daily_limit, app_limit, app_block, formats <1 min cleanly, attributes multi-device as null, and skips bedtime/school_time', () => {
    const child = { id: '10', parent_id: '1', display_name: 'Minh Anh' };
    const rules = [
      { id: '101', type: 'daily_limit', target_package: null, config: { minutes: 60, days: [7] }, enabled: true },
      { id: '102', type: 'app_limit', target_package: 'com.youtube', config: { minutes: 30 }, enabled: true },
      { id: '103', type: 'app_block', target_package: 'com.tiktok', config: {}, enabled: true },
      { id: '104', type: 'bedtime', target_package: null, config: { start: '21:30', end: '06:30', days: [1, 2, 3, 4, 5, 6, 7] }, enabled: true },
      { id: '105', type: 'school_time', target_package: null, config: { start: '07:30', end: '11:30', days: [1, 2, 3, 4, 5, 6, 7] }, enabled: true },
    ];
    const usageRows = [
      { device_id: '55', package_name: 'com.youtube', app_name: 'YouTube', foreground_seconds: 2400 },
      { device_id: '56', package_name: 'com.youtube', app_name: 'YouTube', foreground_seconds: 1500 },
      { device_id: '55', package_name: 'com.tiktok', app_name: 'TikTok', foreground_seconds: 20 },
    ];

    // 2026-12-20 is Sunday (ISO weekday 7)
    const alerts = evaluateRulesForDate({ child, rules, usageRows, date: '2026-12-20' });
    assert.equal(alerts.length, 3);
    assert.deepEqual(
      alerts.map((a) => a.dedupe_key),
      [
        'daily_limit_exceeded:10:101:2026-12-20',
        'app_limit_exceeded:10:102:2026-12-20',
        'blocked_app_used:10:103:2026-12-20',
      ]
    );
    // Multi-device usage sets device_id = null; single-device TikTok attributes device 55 and says "< 1 phút"
    assert.equal(alerts[0].device_id, null);
    assert.equal(alerts[1].device_id, null);
    assert.equal(alerts[2].device_id, '55');
    assert.match(alerts[2].message, /< 1 phút/);

    // 2026-12-21 is Monday (ISO weekday 1): daily_limit only on [7] does NOT fire
    const mondayAlerts = evaluateRulesForDate({ child, rules, usageRows, date: '2026-12-21' });
    assert.equal(mondayAlerts.length, 2);
    assert.equal(mondayAlerts.some((a) => a.type === 'daily_limit_exceeded'), false);
  });

  it('validates child birth_year dynamically, rejects NUL bytes, and computes real ISO weekend boost in demo dataset', () => {
    const nextYear = new Date().getUTCFullYear() + 1;
    assert.throws(
      () => validateChildInput({ display_name: 'Test', birth_year: 1989 }),
      (err) => err.code === 'VALIDATION_ERROR' && err.details.some((d) => d.field === 'birth_year')
    );
    assert.throws(
      () => validateChildInput({ display_name: 'Test', birth_year: nextYear }),
      (err) => err.code === 'VALIDATION_ERROR' && err.details.some((d) => d.field === 'birth_year')
    );
    assert.throws(
      () => validateChildInput({ display_name: 'Test', avatar_url: 'javascript:alert(1)' }),
      (err) => err.code === 'VALIDATION_ERROR' && err.details.some((d) => d.field === 'avatar_url')
    );
    assert.throws(
      () => validateChildInput({ display_name: 'Bé\0An', google_email: 'a\0@b.com' }),
      (err) =>
        err.code === 'VALIDATION_ERROR' &&
        err.details.some((d) => d.field === 'display_name') &&
        err.details.some((d) => d.field === 'google_email')
    );
    assert.doesNotThrow(() =>
      validateChildInput({ display_name: 'Test', birth_year: 2015, timezone: 'Asia/Ho_Chi_Minh' })
    );

    // 2026-12-23 is Wednesday: offset=0 is Wed (no boost), offset=3 is Sun (weekend boost)
    const wedDataset = buildDemoSeedDataset('2026-12-23', 7);
    assert.equal(wedDataset.length, 2);
    assert.ok(wedDataset[0].usageRows.some((r) => r.date === '2026-12-20'));
  });
});

describe('001_init.sql MVP schema invariants', () => {
  const rawSql = fs.readFileSync(
    path.resolve(__dirname, '../../database/migrations/001_init.sql'),
    'utf8'
  );
  const sql = rawSql.replace(/--.*$/gm, '');

  it('excludes Phase 2/3 tables and forbidden PostgreSQL types', () => {
    assert.equal(/device_pairing_codes/i.test(sql), false);
    assert.equal(/connector_accounts/i.test(sql), false);
    assert.equal(/device_commands/i.test(sql), false);
    assert.equal(/\bVARCHAR\b/i.test(sql), false);
    assert.equal(/\bCHAR\s*\(/i.test(sql), false);
    assert.equal(/\bSERIAL\b/i.test(sql), false);
    assert.equal(/\bTIMESTAMP\s+(?!WITH)/i.test(sql), false);
  });

  it('contains composite FKs, partial unique indexes, optimized cleanup/covering indexes, and drops unused indexes', () => {
    assert.match(sql, /FOREIGN KEY \(device_id, child_id\)[\s\S]*REFERENCES devices \(id, child_id\)/);
    assert.match(sql, /FOREIGN KEY \(child_id, parent_id\)[\s\S]*REFERENCES children \(id, parent_id\)/);
    assert.match(sql, /ON DELETE SET NULL \(device_id\)/);
    assert.match(sql, /ON DELETE SET NULL \(rule_id\)/);
    assert.match(sql, /children_demo_unique_idx/);
    assert.match(sql, /rules_active_daily_limit_idx/);
    assert.match(sql, /rules_active_app_rule_idx/);
    assert.match(sql, /alerts_dedupe_key_idx/);
    assert.match(sql, /CREATE INDEX app_usage_daily_date_idx ON app_usage_daily \(date\)/);
    assert.match(
      sql,
      /CREATE INDEX alerts_parent_read_created_idx ON alerts \(parent_id, is_read, created_at DESC, id DESC\) INCLUDE \(child_id\)/
    );
    assert.match(
      sql,
      /CREATE INDEX audit_logs_child_created_idx ON audit_logs \(child_id, created_at DESC, id DESC\) WHERE child_id IS NOT NULL/
    );
    assert.equal(/rules_child_type_idx/.test(sql), false);
    assert.equal(/alerts_child_created_idx/.test(sql), false);
    assert.match(sql, /foreground_seconds BETWEEN 0 AND 90000/);
    assert.match(sql, /target_type IN \('parent', 'child', 'device', 'rule'\)/);
  });
});

describe('Phase 2 device pairing & usage ingestion helpers', () => {
  it('generates unambiguous 8-char XXXX-XXXX pairing codes and normalizes user input', () => {
    const allowed = new Set(PAIRING_CODE_ALPHABET);
    assert.equal(allowed.has('0'), false);
    assert.equal(allowed.has('O'), false);
    assert.equal(allowed.has('1'), false);
    assert.equal(allowed.has('I'), false);

    for (let i = 0; i < 20; i += 1) {
      const { raw, formatted } = generatePairingCode();
      assert.equal(raw.length, 8);
      assert.match(formatted, /^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{4}-[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{4}$/);
      assert.equal(normalizePairingCode(`  ${formatted.toLowerCase().replace('-', ' - ')}  `), raw);
    }
  });

  it('extracts valid Bearer tokens and rejects malformed or NUL-byte Authorization headers', () => {
    assert.equal(extractBearerToken('Bearer abc_123-XYZ'), 'abc_123-XYZ');
    assert.equal(extractBearerToken('  bearer   tokenValue  '), 'tokenValue');
    assert.equal(extractBearerToken(undefined), null);
    assert.equal(extractBearerToken('Basic dXNlcjpwYXNz'), null);
    assert.equal(extractBearerToken('Bearer '), null);
    assert.equal(extractBearerToken('Bearer two tokens'), null);
    assert.equal(extractBearerToken('Bearer bad\0token'), null);
    assert.equal(extractBearerToken(`Bearer ${'a'.repeat(513)}`), null);
  });

  it('starts and stops startOfflineCheckScheduler cleanly without timer leaks', async () => {
    const fakeDb = { query: async () => ({ rows: [], rowCount: 0 }) };
    const fakeLogger = { info() {}, error() {} };
    const stop = startOfflineCheckScheduler(fakeDb, fakeLogger, 60_000);
    assert.equal(typeof stop, 'function');
    await stop();
  });

  it('validates reported_at window, snapshot date bounds, NUL bytes, and deduplicates (date, package_name) via MAX', () => {
    const fixedNow = new Date('2026-12-21T05:00:00.000Z'); // 2026-12-21 12:00 Asia/Ho_Chi_Minh

    const normalized = validateAndNormalizeUsageIngestion(
      {
        reported_at: '2026-12-21T04:58:00Z',
        battery_level: 84,
        is_charging: true,
        os_version: '  Android 15  ',
        agent_version: ' adb-bridge/1.0 ',
        snapshots: [
          {
            date: '2026-12-21',
            package_name: ' com.google.android.youtube ',
            app_name: 'YouTube Old',
            foreground_seconds: 1200,
            launch_count: 15,
          },
          {
            date: '2026-12-21',
            package_name: 'com.google.android.youtube',
            app_name: 'YouTube',
            foreground_seconds: 2100,
            launch_count: 9,
          },
          {
            date: '2026-12-22', // childToday + 1 allowed for TZ skew
            package_name: 'com.duolingo',
            app_name: 'Duolingo',
            foreground_seconds: 600,
          },
        ],
      },
      { timeZone: 'Asia/Ho_Chi_Minh', now: fixedNow }
    );

    assert.equal(normalized.reportedAtIso, '2026-12-21T04:58:00.000Z');
    assert.equal(normalized.osVersion, 'Android 15');
    assert.equal(normalized.agentVersion, 'adb-bridge/1.0');
    assert.equal(normalized.childToday, '2026-12-21');
    assert.equal(normalized.snapshots.length, 2);
    const yt = normalized.snapshots.find((s) => s.package_name === 'com.google.android.youtube');
    assert.equal(yt.foreground_seconds, 2100);
    assert.equal(yt.launch_count, 15);
    assert.equal(yt.app_name, 'YouTube');
    const duo = normalized.snapshots.find((s) => s.package_name === 'com.duolingo');
    assert.equal(duo.launch_count, 0);

    // Rejects future (>5m), too old (>30d), and invalid calendar reported_at with INVALID_REPORTED_AT
    for (const badTs of [
      '2026-12-21T05:06:00.000Z',
      '2026-11-20T04:59:59.000Z',
      '2026-02-30T10:00:00Z',
      'not-a-timestamp',
      '2026-12-21',
    ]) {
      assert.throws(
        () =>
          validateAndNormalizeUsageIngestion(
            { reported_at: badTs, snapshots: [] },
            { timeZone: 'Asia/Ho_Chi_Minh', now: fixedNow }
          ),
        (err) => err.statusCode === 400 && err.code === 'INVALID_REPORTED_AT'
      );
    }

    // Rejects snapshot date > childToday + 1 and < MIN_USAGE_DATE
    for (const badDate of ['2026-12-23', '1999-12-31', '2026-02-30']) {
      assert.throws(
        () =>
          validateAndNormalizeUsageIngestion(
            {
              reported_at: '2026-12-21T05:00:00Z',
              snapshots: [
                {
                  date: badDate,
                  package_name: 'com.test',
                  app_name: 'Test',
                  foreground_seconds: 60,
                  launch_count: 1,
                },
              ],
            },
            { timeZone: 'Asia/Ho_Chi_Minh', now: fixedNow }
          ),
        (err) => err.statusCode === 400 && err.code === 'VALIDATION_ERROR'
      );
    }

    // Rejects NUL bytes in header and snapshot strings
    assert.throws(
      () =>
        validateAndNormalizeUsageIngestion(
          { reported_at: '2026-12-21T05:00:00Z', os_version: 'Android\u000015', snapshots: [] },
          { timeZone: 'Asia/Ho_Chi_Minh', now: fixedNow }
        ),
      (err) => err.statusCode === 400 && err.code === 'VALIDATION_ERROR'
    );
    assert.throws(
      () =>
        validateAndNormalizeUsageIngestion(
          {
            reported_at: '2026-12-21T05:00:00Z',
            snapshots: [
              {
                date: '2026-12-21',
                package_name: 'com.bad\u0000pkg',
                app_name: 'Bad',
                foreground_seconds: 10,
                launch_count: 1,
              },
            ],
          },
          { timeZone: 'Asia/Ho_Chi_Minh', now: fixedNow }
        ),
      (err) => err.statusCode === 400 && err.code === 'VALIDATION_ERROR'
    );
  });
});

describe('002_device_pairing.sql Phase 2 schema invariants', () => {
  const rawSql = fs.readFileSync(
    path.resolve(__dirname, '../../database/migrations/002_device_pairing.sql'),
    'utf8'
  );
  const sql = rawSql.replace(/--.*$/gm, '');

  it('uses BIGINT identity, TEXT, TIMESTAMPTZ, composite FK, and required indexes with zero forbidden types', () => {
    assert.match(sql, /CREATE TABLE device_pairing_codes/);
    assert.match(sql, /id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY/);
    assert.match(sql, /code_hash TEXT NOT NULL UNIQUE/);
    assert.match(
      sql,
      /FOREIGN KEY \(child_id, parent_id\)[\s\S]*REFERENCES children \(id, parent_id\)[\s\S]*ON DELETE CASCADE/
    );
    assert.match(
      sql,
      /CREATE INDEX device_pairing_codes_expires_idx ON device_pairing_codes \(expires_at\)/
    );
    assert.match(
      sql,
      /CREATE INDEX device_pairing_codes_child_created_idx ON device_pairing_codes \(child_id, created_at DESC\)/
    );
    assert.equal(/\bVARCHAR\b/i.test(sql), false);
    assert.equal(/\bCHAR\s*\(/i.test(sql), false);
    assert.equal(/\bSERIAL\b/i.test(sql), false);
    assert.equal(/\bTIMESTAMP\s+(?!WITH)/i.test(sql), false);
  });
});
