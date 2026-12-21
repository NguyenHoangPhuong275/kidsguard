import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

import {
  OAUTH_STATE_COOKIE_NAME,
  SESSION_COOKIE_NAME,
} from '../../server/src/auth/session.js';
import { loadConfig } from '../../server/src/config.js';
import { applyRuleViaDriver } from '../../server/src/connectors/index.js';
import {
  fetchUsage as fetchNextDnsUsage,
  normalizeDnsDomain,
} from '../../server/src/connectors/nextdns.js';
import {
  assertSafeUrl,
  isMetadataOrLinkLocalIp,
  isPrivateOrReservedIp,
  safeFetch,
  sanitizeErrorMessage,
  validateConnectorUrlSync,
} from '../../server/src/connectors/ssrf.js';
import { computeWebhookSignature } from '../../server/src/connectors/webhook.js';
import { createDbPool } from '../../server/src/db.js';
import { buildApp } from '../../server/src/index.js';
import { runCleanup } from '../../server/src/jobs/cleanup.js';
import { runConnectorSyncJob, startConnectorSyncScheduler } from '../../server/src/jobs/connector-sync.js';
import { runOfflineDeviceCheck } from '../../server/src/jobs/offline-check.js';
import {
  decryptSecret,
  deriveCsrfToken,
  encryptSecret,
  maskSecret,
  sha256Hex,
} from '../../server/src/lib/crypto.js';
import { formatDateInTimeZone } from '../../server/src/lib/timezone.js';
import { isValidPackageIdentifier, PACKAGE_NAME_RE } from '../../server/src/lib/validation.js';
import { REAL_DEVICE_PLATFORMS } from '../../server/src/schemas/devices.js';
import { validateAndNormalizeRulePayload } from '../../server/src/schemas/rules.js';
import { runMigrations } from '../../server/src/scripts/migrate.js';
import { collectWindowsTelemetry } from '../../server/src/scripts/windows-bridge.js';
import { insertAlertsBatch } from '../../server/src/services/rule-evaluator.js';
import { startVirtualPostgres } from './helpers/pg-harness.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '../..');
const TEST_CSRF_SECRET = 'c'.repeat(40);
const TEST_ENC_KEY = 'e'.repeat(48);
const APP_ORIGIN = 'http://localhost:5173';

function extractCookiePair(setCookieHeader, cookieName) {
  const list = Array.isArray(setCookieHeader) ? setCookieHeader : [setCookieHeader].filter(Boolean);
  for (const entry of list) {
    const first = String(entry).split(';')[0];
    if (first.startsWith(`${cookieName}=`)) return first;
  }
  return null;
}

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
      CONNECTOR_ENCRYPTION_KEY: TEST_ENC_KEY,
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

async function startLocalJsonServer(handler) {
  const requests = [];
  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', async () => {
      const rawBody = Buffer.concat(chunks).toString('utf8');
      let json = null;
      if (rawBody) {
        try {
          json = JSON.parse(rawBody);
        } catch {
          json = null;
        }
      }
      const entry = {
        method: req.method,
        url: req.url,
        headers: req.headers,
        rawBody,
        json,
      };
      requests.push(entry);
      try {
        const result = await handler(entry, requests);
        const status = result?.status ?? 200;
        const headers = { 'content-type': 'application/json', ...(result?.headers || {}) };
        res.writeHead(status, headers);
        if (result?.rawResponse !== undefined) {
          res.end(result.rawResponse);
        } else {
          res.end(JSON.stringify(result?.body ?? { ok: true }));
        }
      } catch (err) {
        res.writeHead(500, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ error: err.message }));
      }
    });
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  return {
    baseUrl: `http://127.0.0.1:${port}`,
    requests,
    close: () =>
      new Promise((resolve) => {
        server.closeAllConnections?.();
        server.close(() => resolve());
      }),
  };
}

// ============================================================================
// 1. Migration 003 Schema Invariants, Config & Multi-Platform Identifiers
// ============================================================================

describe('003_multi_platform_connectors.sql schema invariants, config & package IDs', () => {
  const rawSql = fs.readFileSync(
    path.join(REPO_ROOT, 'database', 'migrations', '003_multi_platform_connectors.sql'),
    'utf8'
  );
  const sql = rawSql.replace(/--.*$/gm, '');

  it('uses BIGINT identity, TEXT, TIMESTAMPTZ, composite FKs, required indexes, and zero forbidden types', () => {
    assert.match(sql, /ALTER TABLE devices[\s\S]*devices_platform_check/);
    for (const p of ['android', 'ios', 'windows', 'macos', 'linux', 'web', 'router', 'mock']) {
      assert.match(sql, new RegExp(`'${p}'`), `Missing platform '${p}' in migration 003`);
    }
    assert.match(sql, /ALTER TABLE audit_logs[\s\S]*audit_logs_target_type_check[\s\S]*'connector'/);
    assert.match(sql, /CREATE TABLE platform_connectors/);
    assert.match(sql, /CREATE TABLE connector_deliveries/);
    assert.match(sql, /id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY/);
    assert.match(sql, /FOREIGN KEY \(child_id, parent_id\)[\s\S]*REFERENCES children \(id, parent_id\)[\s\S]*ON DELETE SET NULL \(child_id\)/);
    assert.match(sql, /FOREIGN KEY \(connector_id, parent_id\)[\s\S]*REFERENCES platform_connectors \(id, parent_id\)[\s\S]*ON DELETE CASCADE/);
    assert.match(sql, /platform_connectors_parent_created_idx/);
    assert.match(sql, /platform_connectors_parent_type_enabled_idx/);
    assert.match(sql, /platform_connectors_child_id_idx/);
    assert.match(sql, /connector_deliveries_connector_created_idx/);
    assert.match(sql, /connector_deliveries_created_at_idx/);

    assert.equal(/\bVARCHAR\b/i.test(sql), false);
    assert.equal(/\bCHAR\s*\(/i.test(sql), false);
    assert.equal(/\bSERIAL\b/i.test(sql), false);
    assert.equal(/\bTIMESTAMP\s+(?!WITH)/i.test(sql), false);
  });

  it('enforces config.js connector encryption key, private connector & sync interval fail-fast rules', () => {
    const baseProd = {
      NODE_ENV: 'production',
      DEMO_MODE: 'false',
      TRUST_PROXY: 'loopback, uniquelocal',
      DATABASE_URL: 'postgres://u:p@localhost:5432/kidsguard',
      CSRF_SECRET: TEST_CSRF_SECRET,
      APP_ORIGIN: 'https://kidsguard.example.com',
      GOOGLE_CLIENT_ID: 'cid',
      GOOGLE_CLIENT_SECRET: 'csec',
      GOOGLE_REDIRECT_URI: 'https://kidsguard.example.com/api/auth/google/callback',
    };

    const defCfg = loadConfig(baseProd, { loadDotEnv: false });
    assert.equal(defCfg.connectorEncryptionKey, TEST_CSRF_SECRET);
    assert.equal(defCfg.allowPrivateConnectors, false);
    assert.equal(defCfg.connectorSyncIntervalMinutes, 60);

    const customCfg = loadConfig(
      {
        ...baseProd,
        CONNECTOR_ENCRYPTION_KEY: TEST_ENC_KEY,
        ALLOW_PRIVATE_CONNECTORS: 'true',
        CONNECTOR_SYNC_INTERVAL_MINUTES: '30',
      },
      { loadDotEnv: false }
    );
    assert.equal(customCfg.connectorEncryptionKey, TEST_ENC_KEY);
    assert.equal(customCfg.allowPrivateConnectors, true);
    assert.equal(customCfg.connectorSyncIntervalMinutes, 30);

    assert.throws(
      () => loadConfig({ ...baseProd, CONNECTOR_ENCRYPTION_KEY: 'too-short' }, { loadDotEnv: false }),
      /at least 32 bytes/
    );
    assert.throws(
      () =>
        loadConfig(
          { ...baseProd, CONNECTOR_ENCRYPTION_KEY: `${'a'.repeat(32)}\0` },
          { loadDotEnv: false }
        ),
      /CONNECTOR_ENCRYPTION_KEY/
    );
    assert.throws(
      () =>
        loadConfig(
          {
            ...baseProd,
            CONNECTOR_ENCRYPTION_KEY: 'replace-with-at-least-32-random-bytes-hex-or-base64',
          },
          { loadDotEnv: false }
        ),
      /placeholder/
    );
    assert.throws(
      () => loadConfig({ ...baseProd, CONNECTOR_SYNC_INTERVAL_MINUTES: '4' }, { loadDotEnv: false }),
      /5 and 1440/
    );
    assert.throws(
      () =>
        loadConfig({ ...baseProd, CONNECTOR_SYNC_INTERVAL_MINUTES: '1441' }, { loadDotEnv: false }),
      /5 and 1440/
    );
  });

  it('validates multi-platform PACKAGE_NAME_RE & DNS domain normalization compatibility', () => {
    for (const valid of [
      'com.google.android.youtube',
      'web:youtube.com',
      'web:docs.google.com',
      'win:chrome',
      'win:robloxplayerbeta',
      'mac:com.apple.Safari',
      'linux:firefox',
      'ios:com.google.ios.youtube',
    ]) {
      assert.equal(isValidPackageIdentifier(valid), true, `Expected valid: ${valid}`);
      const res = validateAndNormalizeRulePayload({
        type: 'app_block',
        target_package: valid,
        config: {},
      });
      assert.equal(res.target_package, valid);
    }

    for (const invalid of [':bad', 'bad:', 'a::b', 'a:b:c', 'web:bad/path', 'bad pkg', 'web:a\0b']) {
      assert.equal(isValidPackageIdentifier(invalid), false, `Expected invalid: ${invalid}`);
      assert.throws(
        () =>
          validateAndNormalizeRulePayload({
            type: 'app_block',
            target_package: invalid,
            config: {},
          }),
        (err) => err.code === 'VALIDATION_ERROR'
      );
    }

    // DNS normalization emits PACKAGE_NAME_RE-compatible IDs and drops noise/malformed domains
    assert.deepEqual(normalizeDnsDomain('www.youtube.com.'), {
      domain: 'youtube.com',
      package_name: 'web:youtube.com',
      app_name: 'YouTube',
    });
    assert.deepEqual(normalizeDnsDomain('sub.school.edu.vn'), {
      domain: 'school.edu.vn',
      package_name: 'web:school.edu.vn',
      app_name: 'school.edu.vn',
    });
    assert.equal(normalizeDnsDomain('captive.apple.com'), null);
    assert.equal(normalizeDnsDomain('1.1.168.192.in-addr.arpa'), null);
    assert.equal(normalizeDnsDomain('bad:host.com'), null);
    assert.equal(normalizeDnsDomain('evil/path.com'), null);
    assert.equal(normalizeDnsDomain('bad..example.com'), null);

    const dnsCheck = normalizeDnsDomain('play.roblox.com');
    assert.ok(dnsCheck && PACKAGE_NAME_RE.test(dnsCheck.package_name));
  });

  it('registers ZERO auth/CSRF guards in preHandler across all server/src/routes/*.js files', () => {
    const routesDir = path.join(REPO_ROOT, 'server', 'src', 'routes');
    for (const file of fs.readdirSync(routesDir)) {
      if (!file.endsWith('.js')) continue;
      const src = fs.readFileSync(path.join(routesDir, file), 'utf8');
      assert.equal(
        /\bpreHandler\b/.test(src),
        false,
        `Route file ${file} must use onRequest (never preHandler) for guards`
      );
    }
  });
});

// ============================================================================
// 2. AES-256-GCM Secret Encryption & Masking
// ============================================================================

describe('AES-256-GCM encryptSecret / decryptSecret / maskSecret', () => {
  it('encrypts/decrypts ASCII, Unicode, empty strings, and Buffer keys with random IVs (ciphertext != plaintext)', () => {
    const secret = '123456789:ABCDefGhIjKlMnOpQrStUvWxYz-TiếngViệt!';
    const ct1 = encryptSecret(secret, TEST_ENC_KEY);
    const ct2 = encryptSecret(secret, TEST_ENC_KEY);

    assert.notEqual(ct1, ct2);
    assert.equal(ct1.startsWith('v1:'), true);
    assert.equal(ct1.includes(secret), false);
    assert.equal(decryptSecret(ct1, TEST_ENC_KEY), secret);
    assert.equal(decryptSecret(ct2, TEST_ENC_KEY), secret);

    // Empty string round-trip
    const emptyCt = encryptSecret('', Buffer.from(TEST_ENC_KEY, 'utf8'));
    assert.equal(decryptSecret(emptyCt, Buffer.from(TEST_ENC_KEY, 'utf8')), '');
  });

  it('fails decryption on wrong key, tampered IV/tag/ciphertext, bad version, or malformed format without leaking plaintext', () => {
    const plaintext = 'super-secret-bot-token-99999';
    const ct = encryptSecret(plaintext, TEST_ENC_KEY);
    const [ver, ivB64, tagB64, dataB64] = ct.split(':');

    const flipFirstByte = (b64) => {
      const buf = Buffer.from(b64, 'base64');
      buf[0] ^= 0xff;
      return buf.toString('base64');
    };

    const badCases = [
      () => decryptSecret(ct, 'x'.repeat(48)), // wrong key
      () => decryptSecret(`v2:${ivB64}:${tagB64}:${dataB64}`, TEST_ENC_KEY), // unsupported version
      () => decryptSecret(`${ver}:${flipFirstByte(ivB64)}:${tagB64}:${dataB64}`, TEST_ENC_KEY), // tampered IV
      () => decryptSecret(`${ver}:${ivB64}:${flipFirstByte(tagB64)}:${dataB64}`, TEST_ENC_KEY), // tampered tag
      () => decryptSecret(`${ver}:${ivB64}:${tagB64}:${flipFirstByte(dataB64)}`, TEST_ENC_KEY), // tampered cipher
      () => decryptSecret('v1:not-valid', TEST_ENC_KEY),
      () => decryptSecret('', TEST_ENC_KEY),
      () => encryptSecret(plaintext, '   '),
    ];

    for (const fn of badCases) {
      assert.throws(fn, (err) => {
        assert.equal(String(err.message).includes(plaintext), false);
        return true;
      });
    }
  });

  it('masks secrets safely across short, medium, and long lengths', () => {
    assert.equal(maskSecret(null), '');
    assert.equal(maskSecret(''), '');
    assert.equal(maskSecret('short'), '••••••••');
    assert.equal(maskSecret('12345678'), '••••••••');
    assert.equal(maskSecret('1234567890'), '••••7890');
    assert.equal(maskSecret('1234567890abcdef1234'), '1234••••1234');
  });
});

// ============================================================================
// 3. SSRF Guard, DNS Rebinding, Redirect Blocking & Driver Contracts
// ============================================================================

describe('SSRF guard & connector driver security invariants', () => {
  it('blocks loopback, RFC1918, CGNAT, link-local, metadata, IPv6 private/mapped, embedded creds, and non-HTTPS in prod', () => {
    const blockedUrls = [
      'http://127.0.0.1/hook',
      'https://127.0.0.1:8443/hook',
      'https://127.255.0.1/hook',
      'https://0.0.0.0/hook',
      'http://169.254.169.254/latest/meta-data/',
      'https://169.254.169.254/latest/meta-data/',
      'https://10.0.0.1/hook',
      'https://172.16.5.4/hook',
      'https://192.168.1.10/hook',
      'https://100.64.0.1/hook',
      'https://[::1]/hook',
      'https://[::ffff:127.0.0.1]/hook',
      'https://[::ffff:169.254.169.254]/hook',
      'https://[fe80::1]/hook',
      'https://[fc00::1]/hook',
      'https://[fd00:ec2::254]/latest/meta-data/',
      'https://localhost/hook',
      'https://api.localhost/hook',
      'https://ip6-localhost/hook',
      'https://ip6-loopback/hook',
      'https://[64:ff9b:1::127.0.0.1]/hook',
      'https://[2001:0000:4136:e378:8000:63bf:3fff:fdd2]/hook',
      'https://printer.local/hook',
      'https://metadata.google.internal/computeMetadata/v1/',
      'https://user:pass@hooks.example.com/path',
      'file:///etc/passwd',
      'ftp://hooks.example.com/path',
    ];

    for (const bad of blockedUrls) {
      assert.throws(
        () => validateConnectorUrlSync(bad, { requireHttps: false, allowPrivateNetwork: false }),
        (err) => err.statusCode === 400 && err.code === 'SSRF_BLOCKED',
        `Expected SSRF_BLOCKED for ${bad}`
      );
    }

    // Non-HTTPS blocked when requireHttps: true (production)
    assert.throws(
      () => validateConnectorUrlSync('http://hooks.example.com/alert', { requireHttps: true }),
      (err) => err.statusCode === 400 && err.code === 'SSRF_BLOCKED'
    );

    // Public HTTPS allowed
    const ok = validateConnectorUrlSync('https://hooks.example.com/alert', { requireHttps: true });
    assert.equal(ok.hostname, 'hooks.example.com');

    // AdGuard LAN RFC1918 allowed with allowPrivateNetwork: true, while metadata & prod loopback stay blocked!
    assert.doesNotThrow(() =>
      validateConnectorUrlSync('http://192.168.1.5:3000', {
        requireHttps: false,
        allowPrivateNetwork: true,
        allowLoopback: false,
      })
    );
    for (const blockedEvenInLan of [
      'http://169.254.169.254/latest/meta-data/',
      'http://[fd00:ec2::254]/latest/',
      'http://[fe80::1]/',
      'http://metadata.google.internal/',
      'http://127.0.0.1:3000',
      'http://[::1]:3000',
      'http://localhost:3000',
    ]) {
      assert.throws(
        () =>
          validateConnectorUrlSync(blockedEvenInLan, {
            requireHttps: false,
            allowPrivateNetwork: true,
            allowLoopback: false,
          }),
        (err) => err.statusCode === 400 && err.code === 'SSRF_BLOCKED',
        `Expected SSRF_BLOCKED with allowPrivateNetwork=true, allowLoopback=false for ${blockedEvenInLan}`
      );
    }

    assert.equal(isPrivateOrReservedIp('127.0.0.1'), true);
    assert.equal(isPrivateOrReservedIp('8.8.8.8'), false);
    assert.equal(isMetadataOrLinkLocalIp('169.254.169.254'), true);
    assert.equal(isMetadataOrLinkLocalIp('192.168.1.5'), false);
  });

  it('blocks DNS-rebinding to private/loopback/metadata IPs and blocks HTTP 3xx redirects before fetching', async () => {
    let fetchInvoked = false;
    const neverFetch = async () => {
      fetchInvoked = true;
      throw new Error('fetchImpl must NOT be called when DNS resolves to private IP');
    };

    for (const resolvedIps of [
      [{ address: '127.0.0.1', family: 4 }],
      [{ address: '169.254.169.254', family: 4 }],
      [{ address: '10.0.0.5', family: 4 }],
      [{ address: '::1', family: 6 }],
      [
        { address: '93.184.216.34', family: 4 },
        { address: '192.168.0.10', family: 4 },
      ],
    ]) {
      await assert.rejects(
        () =>
          safeFetch(
            'https://rebind.attacker.example/hook',
            { method: 'POST' },
            {
              requireHttps: true,
              allowPrivateNetwork: false,
              lookupImpl: async () => resolvedIps,
              fetchImpl: neverFetch,
            }
          ),
        (err) => err.statusCode === 400 && err.code === 'SSRF_BLOCKED'
      );
    }
    assert.equal(fetchInvoked, false);

    // 302 redirect response is blocked safely (redirect: 'manual')
    let redirectOpt = null;
    const redirectRes = await safeFetch(
      'https://hooks.example.com/alert',
      { method: 'POST' },
      {
        requireHttps: true,
        lookupImpl: async () => [{ address: '93.184.216.34', family: 4 }],
        fetchImpl: async (_url, init) => {
          redirectOpt = init.redirect;
          return {
            ok: false,
            status: 302,
            body: { cancel: async () => {} },
          };
        },
      }
    );
    assert.equal(redirectOpt, 'manual');
    assert.equal(redirectRes.ok, false);
    assert.equal(redirectRes.httpStatus, 302);
    assert.match(redirectRes.errorMessage, /chuyển hướng|SSRF/i);

    // Direct assertSafeUrl passes for public IP DNS record
    const safe = await assertSafeUrl('https://hooks.example.com/ok', {
      requireHttps: true,
      lookupImpl: async () => [{ address: '93.184.216.34', family: 4 }],
    });
    assert.equal(safe.hostname, 'hooks.example.com');
  });

  it('rejects applyRule with 400 UNSUPPORTED_OPERATION on all connector types and redacts secrets in error messages', async () => {
    for (const type of ['nextdns', 'adguard_home', 'telegram', 'discord', 'webhook']) {
      await assert.rejects(
        () => applyRuleViaDriver({ type, config: {} }, 'secret', { childId: '1' }, { type: 'app_block' }),
        (err) => err.statusCode === 400 && err.code === 'UNSUPPORTED_OPERATION'
      );
    }

    const leaked =
      'POST https://user:secret_pw@api.telegram.org/bot99887766:SECRET_BOT_XYZ/sendMessage?k=my%2Ftoken%2B1 failed with Bearer my_token_123 Basic dXNlcjpwYXNz and /webhooks/1234567/DISCORD_SECRET_999';
    const clean = sanitizeErrorMessage(leaked, ['SECRET_BOT_XYZ', 'my_token_123', 'my/token+1']);
    assert.equal(clean.includes('SECRET_BOT_XYZ'), false);
    assert.equal(clean.includes('my_token_123'), false);
    assert.equal(clean.includes('my%2Ftoken%2B1'), false);
    assert.equal(clean.includes('secret_pw'), false);
    assert.equal(clean.includes('dXNlcjpwYXNz'), false);
    assert.equal(clean.includes('DISCORD_SECRET_999'), false);
  });

  it('pins DNS resolution in default safeFetch transport (single lookup, blocks 302) and runs NextDNS 14-day sync with bounded concurrency & deadline abort', async () => {
    const pinnedSrv = await startLocalJsonServer((req) => {
      if (req.url === '/redirect') {
        return { status: 302, headers: { location: 'http://169.254.169.254/' }, body: {} };
      }
      return { status: 200, body: { ok: true, host: req.headers.host } };
    });

    try {
      const port = new URL(pinnedSrv.baseUrl).port;
      let lookupCalls = 0;
      const singleLookup = async () => {
        lookupCalls += 1;
        return [{ address: '127.0.0.1', family: 4 }];
      };

      const okRes = await safeFetch(
        `http://pinned.test.example:${port}/ok`,
        { method: 'GET' },
        {
          requireHttps: false,
          allowPrivateNetwork: true,
          allowLoopback: true,
          lookupImpl: singleLookup,
        }
      );
      assert.equal(okRes.ok, true);
      assert.equal(okRes.httpStatus, 200);
      assert.equal(lookupCalls, 1, 'Expected single DNS lookup via IP-pinned transport (no TOCTOU)');

      const redirRes = await safeFetch(
        `http://pinned.test.example:${port}/redirect`,
        { method: 'GET' },
        {
          requireHttps: false,
          allowPrivateNetwork: true,
          allowLoopback: true,
          lookupImpl: async () => [{ address: '127.0.0.1', family: 4 }],
        }
      );
      assert.equal(redirRes.ok, false);
      assert.equal(redirRes.httpStatus, 302);
    } finally {
      await pinnedSrv.close();
    }

    // Bounded-concurrency 14-day NextDNS sync + chronological order + deadline abort
    let activeCount = 0;
    let peakConcurrency = 0;
    const fastNextDns = await startLocalJsonServer(async (req) => {
      activeCount += 1;
      peakConcurrency = Math.max(peakConcurrency, activeCount);
      await new Promise((r) => setTimeout(r, 25));
      activeCount -= 1;
      const u = new URL(req.url, 'http://127.0.0.1');
      const day = (u.searchParams.get('from') || '').slice(0, 10);
      return {
        status: 200,
        body: { data: [{ domain: 'www.youtube.com', queries: 4, day }] },
      };
    });

    try {
      const res14 = await fetchNextDnsUsage(
        { config: { profile_id: 'prof14' }, secret: 'nextdns-key-12345678', name: 'ND14' },
        null,
        { from: '2026-12-08', to: '2026-12-21', timeZone: 'Asia/Ho_Chi_Minh' },
        { baseUrl: fastNextDns.baseUrl, concurrency: 4, maxTotalMs: 10_000 }
      );
      assert.equal(res14.snapshots.length, 14);
      assert.ok(peakConcurrency >= 2 && peakConcurrency <= 4, `Unexpected peak concurrency: ${peakConcurrency}`);
      for (let i = 1; i < res14.snapshots.length; i += 1) {
        assert.ok(res14.snapshots[i - 1].date < res14.snapshots[i].date, 'Expected chronological snapshot order');
      }

      // Tight maxTotalMs deadline aborts cleanly with 502 CONNECTOR_SYNC_FAILED
      const slowNextDns = await startLocalJsonServer(async () => {
        await new Promise((r) => setTimeout(r, 180));
        return { status: 200, body: { data: [{ domain: 'www.youtube.com', queries: 2 }] } };
      });
      try {
        await assert.rejects(
          () =>
            fetchNextDnsUsage(
              { config: { profile_id: 'profSlow' }, secret: 'nextdns-key-12345678', name: 'Slow' },
              null,
              { from: '2026-12-08', to: '2026-12-21', timeZone: 'Asia/Ho_Chi_Minh' },
              { baseUrl: slowNextDns.baseUrl, concurrency: 4, maxTotalMs: 220 }
            ),
          (err) => err.statusCode === 502 && err.code === 'CONNECTOR_SYNC_FAILED'
        );
      } finally {
        await slowNextDns.close();
      }
    } finally {
      await fastNextDns.close();
    }
  });
});

// ============================================================================
// 4. Fastify HTTP Security Matrix (onRequest, coerceTypes: false, NUL, Prod SSRF)
// ============================================================================

describe('Fastify HTTP security matrix for /api/connectors/*', () => {
  it('enforces onRequest auth & CSRF before body parsing, strict coerceTypes: false, NUL rejection, and prod SSRF blocks', async (t) => {
    const rawToken = 'conn-http-sec-token';
    const { csrf, db } = createAuthSessionDb(rawToken);
    const prodOrigin = 'https://kidsguard.example.com';
    const prodConfig = createTestConfig({
      NODE_ENV: 'production',
      DEMO_MODE: 'false',
      TRUST_PROXY: 'loopback, uniquelocal',
      APP_ORIGIN: prodOrigin,
      GOOGLE_REDIRECT_URI: `${prodOrigin}/api/auth/google/callback`,
      ALLOW_PRIVATE_CONNECTORS: 'false',
    });

    const app = await buildApp({ config: prodConfig, db, enableScheduler: false, logger: false });
    t.after(() => app.close());

    // 1. ALL 7 routes reject unauthenticated callers in onRequest (even with malformed JSON / invalid body -> 401, never 400)
    const unauthRoutes = [
      { method: 'GET', url: '/api/connectors' },
      { method: 'POST', url: '/api/connectors', payload: '{bad json' },
      { method: 'PATCH', url: '/api/connectors/1', payload: '{bad json' },
      { method: 'DELETE', url: '/api/connectors/1' },
      { method: 'POST', url: '/api/connectors/1/test', payload: '{bad json' },
      { method: 'POST', url: '/api/connectors/1/sync', payload: '{bad json' },
      { method: 'GET', url: '/api/connectors/1/deliveries' },
    ];
    for (const r of unauthRoutes) {
      const res = await app.inject({
        ...r,
        headers: r.payload ? { 'content-type': 'application/json' } : {},
      });
      assert.equal(res.statusCode, 401, `Expected 401 onRequest for ${r.method} ${r.url}`);
      assert.equal(res.json().error.code, 'UNAUTHENTICATED');
    }

    // 2. ALL 5 mutation routes enforce Origin + CSRF in onRequest BEFORE JSON/AJV validation (403, never 400)
    const mutationRoutes = [
      { method: 'POST', url: '/api/connectors', payload: JSON.stringify({ bogus: true }) },
      { method: 'PATCH', url: '/api/connectors/1', payload: JSON.stringify({ bogus: true }) },
      { method: 'DELETE', url: '/api/connectors/1' },
      { method: 'POST', url: '/api/connectors/1/test', payload: JSON.stringify({ bogus: true }) },
      { method: 'POST', url: '/api/connectors/1/sync', payload: JSON.stringify({ bogus: true }) },
    ];
    for (const r of mutationRoutes) {
      const forged = await app.inject({
        ...r,
        headers: {
          cookie: `${SESSION_COOKIE_NAME}=${rawToken}`,
          origin: 'https://evil.example',
          'x-csrf-token': csrf,
          ...(r.payload ? { 'content-type': 'application/json' } : {}),
        },
      });
      assert.equal(forged.statusCode, 403, `Expected 403 FORBIDDEN_ORIGIN for ${r.method} ${r.url}`);
      assert.equal(forged.json().error.code, 'FORBIDDEN_ORIGIN');

      const noCsrf = await app.inject({
        ...r,
        headers: {
          cookie: `${SESSION_COOKIE_NAME}=${rawToken}`,
          origin: prodOrigin,
          ...(r.payload ? { 'content-type': 'application/json' } : {}),
        },
      });
      assert.equal(noCsrf.statusCode, 403, `Expected 403 INVALID_CSRF_TOKEN for ${r.method} ${r.url}`);
      assert.equal(noCsrf.json().error.code, 'INVALID_CSRF_TOKEN');
    }

    const authHeaders = {
      cookie: `${SESSION_COOKIE_NAME}=${rawToken}`,
      origin: prodOrigin,
      'x-csrf-token': csrf,
    };

    // 3. Strict coerceTypes: false on JSON bodies
    for (const badBody of [
      { url: '/api/connectors', payload: { type: 'webhook', name: 123, config: { url: 'https://a.example' } } },
      { url: '/api/connectors', payload: { type: 'webhook', name: 'W', enabled: 'true', config: { url: 'https://a.example' } } },
      { url: '/api/connectors/1/sync', payload: { days: '7' } },
    ]) {
      const res = await app.inject({
        method: 'POST',
        url: badBody.url,
        headers: authHeaders,
        payload: badBody.payload,
      });
      assert.equal(res.statusCode, 400);
      assert.equal(res.json().error.code, 'VALIDATION_ERROR');
    }

    // 4. NUL byte rejection on name, config, and secret
    for (const nulPayload of [
      { type: 'telegram', name: 'Bot\u0000A', config: { chat_id: '12345' }, secret: '123456:ABCDEFGH12345' },
      { type: 'telegram', name: 'Bot A', config: { chat_id: '123\u000045' }, secret: '123456:ABCDEFGH12345' },
      { type: 'telegram', name: 'Bot A', config: { chat_id: '12345' }, secret: '123456:ABCD\u0000EFGH12345' },
    ]) {
      const res = await app.inject({
        method: 'POST',
        url: '/api/connectors',
        headers: authHeaders,
        payload: nulPayload,
      });
      assert.equal(res.statusCode, 400);
      assert.equal(res.json().error.code, 'VALIDATION_ERROR');
    }

    // 5. Production SSRF enforcement across webhook, discord, AND adguard_home loopback/metadata!
    const prodSsrfCases = [
      { type: 'webhook', name: 'HTTP', config: { url: 'http://hooks.example.com/hook' } },
      { type: 'webhook', name: 'Loop4', config: { url: 'https://127.0.0.1/hook' } },
      { type: 'webhook', name: 'Meta', config: { url: 'https://169.254.169.254/latest' } },
      { type: 'webhook', name: 'LAN', config: { url: 'https://10.0.0.1/hook' } },
      { type: 'webhook', name: 'Loop6', config: { url: 'https://[::1]/hook' } },
      {
        type: 'discord',
        name: 'FakeDiscord',
        config: {},
        secret: 'https://evil.example/api/webhooks/123456789/abcdefghijklm',
      },
      {
        type: 'adguard_home',
        name: 'ProdLoopback4',
        child_id: '1',
        config: { base_url: 'http://127.0.0.1:3000' },
      },
      {
        type: 'adguard_home',
        name: 'ProdLoopback6',
        child_id: '1',
        config: { base_url: 'http://[::1]:3000' },
      },
      {
        type: 'adguard_home',
        name: 'ProdLocalhost',
        child_id: '1',
        config: { base_url: 'http://localhost:3000' },
      },
      {
        type: 'adguard_home',
        name: 'ProdMeta',
        child_id: '1',
        config: { base_url: 'http://169.254.169.254' },
      },
    ];
    for (const payload of prodSsrfCases) {
      const res = await app.inject({
        method: 'POST',
        url: '/api/connectors',
        headers: authHeaders,
        payload,
      });
      assert.equal(
        res.statusCode,
        400,
        `Expected 400 SSRF_BLOCKED for ${payload.name}, got ${res.statusCode}: ${res.body}`
      );
      assert.equal(
        res.json().error.code,
        'SSRF_BLOCKED',
        `Expected SSRF_BLOCKED for ${payload.name}, got ${res.json().error.code}`
      );
    }
  });
});

// ============================================================================
// 5. Real Embedded PostgreSQL 16 + 5 Real Mock HTTP Servers + Real Windows Host Telemetry E2E
// ============================================================================

describe('Real PostgreSQL 16 E2E — Multi-Platform Pairing, Live Host Telemetry & All 5 External Connectors', () => {
  let pgEnv;
  let adminPool;
  let mockTelegram;
  let mockDiscord;
  let mockWebhook;
  let mockNextDns;
  let mockAdGuard;

  let webhookShouldFail = false;

  before(async () => {
    pgEnv = await startVirtualPostgres('kidsguard_connectors_e2e');
    adminPool = createDbPool(pgEnv.connectionString, { statementTimeout: 0, queryTimeout: 0 });
    const applied = await runMigrations(adminPool);
    assert.deepEqual(applied, [
      '001_init.sql',
      '002_device_pairing.sql',
      '003_multi_platform_connectors.sql',
    ]);

    mockTelegram = await startLocalJsonServer((req) => {
      if (req.url.endsWith('/getMe')) {
        return { status: 200, body: { ok: true, result: { id: 1001, username: 'kidsguard_test_bot' } } };
      }
      if (req.url.endsWith('/sendMessage')) {
        return { status: 200, body: { ok: true, result: { message_id: 42 } } };
      }
      return { status: 404, body: { ok: false, description: 'Not found' } };
    });

    mockDiscord = await startLocalJsonServer((req) => {
      if (req.method === 'POST' && req.url.startsWith('/api/webhooks/')) {
        return { status: 204, rawResponse: '' };
      }
      return { status: 404, body: { message: 'Unknown webhook' } };
    });

    mockWebhook = await startLocalJsonServer(() => {
      if (webhookShouldFail) {
        return { status: 500, body: { error: 'upstream_failure' } };
      }
      return { status: 200, body: { received: true } };
    });

    mockNextDns = await startLocalJsonServer((req) => {
      if (req.headers['x-api-key'] !== 'nextdns-secret-key-987654') {
        return { status: 401, body: { errors: [{ code: 'unauthorized', detail: 'Invalid API key' }] } };
      }
      return {
        status: 200,
        body: {
          data: [
            { domain: 'www.youtube.com', queries: 20 }, // 300s (5m > 1m app_limit)
            { domain: 'v16.tiktok.com', queries: 8 }, // 120s (triggers app_block web:tiktok.com)
            { domain: 'www.duolingo.com', queries: 6 }, // 90s
            { domain: 'captive.apple.com', queries: 50 }, // noise -> filtered
            { domain: 'bad:malformed.com', queries: 10 }, // invalid domain -> filtered
          ],
        },
      };
    });

    mockAdGuard = await startLocalJsonServer((req) => {
      const expectedAuth = `Basic ${Buffer.from('adguard_admin:AdGuardPass!2026', 'utf8').toString('base64')}`;
      if (req.headers.authorization !== expectedAuth) {
        return { status: 401, body: { error: 'Unauthorized' } };
      }
      if (req.url === '/control/status') {
        return { status: 200, body: { version: '0.107.55', running: true } };
      }
      if (req.url.startsWith('/control/querylog')) {
        const nowIso = new Date().toISOString();
        const oneMinAgo = new Date(Date.now() - 60_000).toISOString();
        return {
          status: 200,
          body: {
            data: [
              // Target child device (matches client_filter: '192.168.1.55')
              {
                client: '192.168.1.55',
                client_info: { name: 'Laptop Minh Anh' },
                question: { name: 'www.khanacademy.org' },
                time: oneMinAgo,
              },
              {
                client: '192.168.1.55',
                client_info: { name: 'Laptop Minh Anh' },
                question: { name: 'www.khanacademy.org' },
                time: nowIso,
              },
              // Parent's own phone -> MUST be excluded by client_filter!
              {
                client: '192.168.1.99',
                client_info: { name: 'Parent Phone' },
                question: { name: 'www.netflix.com' },
                time: nowIso,
              },
            ],
          },
        };
      }
      return { status: 404, body: {} };
    });
  });

  after(async () => {
    await Promise.allSettled([
      mockTelegram?.close(),
      mockDiscord?.close(),
      mockWebhook?.close(),
      mockNextDns?.close(),
      mockAdGuard?.close(),
      adminPool?.end(),
    ]);
    if (pgEnv) await pgEnv.stop();
  });

  it('enforces migration 003 composite FKs, ON DELETE SET NULL (child_id), and ON DELETE CASCADE on deliveries', async () => {
    const p1 = (
      await adminPool.query(
        `INSERT INTO parents (google_sub, email, name) VALUES ('m3-p1', 'm3.p1@example.com', 'P1') RETURNING id`
      )
    ).rows[0].id;
    const p2 = (
      await adminPool.query(
        `INSERT INTO parents (google_sub, email, name) VALUES ('m3-p2', 'm3.p2@example.com', 'P2') RETURNING id`
      )
    ).rows[0].id;
    const c1 = (
      await adminPool.query(
        `INSERT INTO children (parent_id, display_name) VALUES ($1, 'C1') RETURNING id`,
        [p1]
      )
    ).rows[0].id;
    const c2 = (
      await adminPool.query(
        `INSERT INTO children (parent_id, display_name) VALUES ($1, 'C2') RETURNING id`,
        [p2]
      )
    ).rows[0].id;

    // Cross-parent child FK on platform_connectors -> 23503
    await assert.rejects(
      adminPool.query(
        `INSERT INTO platform_connectors (parent_id, child_id, type, name) VALUES ($1, $2, 'telegram', 'Bad')`,
        [p1, c2]
      ),
      (err) => err.code === '23503'
    );

    const connId = (
      await adminPool.query(
        `INSERT INTO platform_connectors (parent_id, child_id, type, name) VALUES ($1, $2, 'telegram', 'OK') RETURNING id`,
        [p1, c1]
      )
    ).rows[0].id;

    // Cross-parent connector FK on connector_deliveries -> 23503
    await assert.rejects(
      adminPool.query(
        `INSERT INTO connector_deliveries (connector_id, parent_id, direction, status) VALUES ($1, $2, 'test', 'success')`,
        [connId, p2]
      ),
      (err) => err.code === '23503'
    );

    await adminPool.query(
      `INSERT INTO connector_deliveries (connector_id, parent_id, direction, status, http_status, latency_ms)
       VALUES ($1, $2, 'test', 'success', 200, 12)`,
      [connId, p1]
    );

    // Deleting child sets platform_connectors.child_id = NULL without deleting connector
    await adminPool.query('DELETE FROM children WHERE id = $1', [c1]);
    const connAfterChildDel = (
      await adminPool.query('SELECT id, child_id FROM platform_connectors WHERE id = $1', [connId])
    ).rows[0];
    assert.ok(connAfterChildDel);
    assert.equal(connAfterChildDel.child_id, null);

    // Deleting connector cascades connector_deliveries
    await adminPool.query('DELETE FROM platform_connectors WHERE id = $1', [connId]);
    const remainingDeliveries = (
      await adminPool.query('SELECT id FROM connector_deliveries WHERE connector_id = $1', [connId])
    ).rows;
    assert.equal(remainingDeliveries.length, 0);
  });

  it('runs complete multi-platform pairing (7 platforms), real Windows host telemetry, zero double-counting, all 5 connectors E2E, HMAC verification, rollback safety & cleanup', async () => {
    const config = createTestConfig({
      DATABASE_URL: pgEnv.connectionString,
      TRUST_PROXY: 'loopback, uniquelocal',
    });

    let nextProfile = {
      googleSub: 'mp-parent-a',
      email: 'mp.a@example.com',
      name: 'Phụ huynh MultiPlatform A',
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
      connectorOptions: {
        allowPrivateNetwork: true,
        baseUrls: {
          telegram: mockTelegram.baseUrl,
          discord: mockDiscord.baseUrl,
          nextdns: mockNextDns.baseUrl,
        },
      },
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
      const me = await app.inject({ method: 'GET', url: '/api/me', headers: { cookie: sessionCookie } });
      return {
        sessionCookie,
        parent: me.json().parent,
        csrf: me.json().csrf_token,
        headers: {
          cookie: sessionCookie,
          origin: APP_ORIGIN,
          'x-csrf-token': me.json().csrf_token,
        },
      };
    }

    async function pairPlatform(authHeaders, childId, platform, name, osVersion = null) {
      const codeRes = await app.inject({
        method: 'POST',
        url: `/api/children/${childId}/pairing-code`,
        headers: authHeaders,
        payload: {},
      });
      assert.equal(codeRes.statusCode, 201);
      const pairRes = await app.inject({
        method: 'POST',
        url: '/api/devices/pair',
        payload: {
          code: codeRes.json().code,
          device_name: name,
          platform,
          os_version: osVersion,
          agent_version: `${platform}-test/1.0`,
        },
      });
      assert.equal(pairRes.statusCode, 201, `Pairing failed for ${platform}: ${pairRes.body}`);
      return pairRes.json();
    }

    try {
      const userA = await signIn({
        googleSub: 'mp-parent-a',
        email: 'mp.a@example.com',
        name: 'Phụ huynh MultiPlatform A',
        avatarUrl: null,
      });
      const userB = await signIn({
        googleSub: 'mp-parent-b',
        email: 'mp.b@example.com',
        name: 'Phụ huynh MultiPlatform B',
        avatarUrl: null,
      });

      const listA = await app.inject({ method: 'GET', url: '/api/children', headers: { cookie: userA.sessionCookie } });
      const demoChild = listA.json().data.find((c) => c.is_demo === true);
      assert.ok(demoChild);

      // Create real child + archived real child
      const realChild = (
        await app.inject({
          method: 'POST',
          url: '/api/children',
          headers: userA.headers,
          payload: { display_name: 'Gia Huy', birth_year: 2014, primary_source: 'mock' },
        })
      ).json().data;

      const archivedChild = (
        await app.inject({
          method: 'POST',
          url: '/api/children',
          headers: userA.headers,
          payload: { display_name: 'Hồ sơ lưu trữ', status: 'archived' },
        })
      ).json().data;

      // --- A. Pair ALL 7 real platforms for ONE child ---
      const pairedByPlatform = {};
      for (const platform of REAL_DEVICE_PLATFORMS) {
        pairedByPlatform[platform] = await pairPlatform(
          userA.headers,
          realChild.id,
          platform,
          `Device ${platform}`,
          platform === 'windows' ? 'Windows 11' : null
        );
        assert.equal(pairedByPlatform[platform].device.platform, platform);
      }

      // --- B. Lock primary_source manually, then UNLOCK via PATCH { primary_source_locked: false } ---
      const lockRes = await app.inject({
        method: 'PATCH',
        url: `/api/children/${realChild.id}`,
        headers: userA.headers,
        payload: { primary_source: 'mock' },
      });
      assert.equal(lockRes.statusCode, 200);
      assert.equal(lockRes.json().data.primary_source_locked, true);

      const unlockRes = await app.inject({
        method: 'PATCH',
        url: `/api/children/${realChild.id}`,
        headers: userA.headers,
        payload: { primary_source_locked: false },
      });
      assert.equal(unlockRes.statusCode, 200);
      assert.equal(unlockRes.json().data.primary_source, 'mock');
      assert.equal(unlockRes.json().data.primary_source_locked, false);

      // --- C. Collect REAL host Windows telemetry (on win32) & ingest CONCURRENTLY across 4 platforms ---
      let liveWinTelemetry = null;
      if (process.platform === 'win32') {
        liveWinTelemetry = await collectWindowsTelemetry();
        assert.ok(liveWinTelemetry.hostname.length > 0);
        assert.match(liveWinTelemetry.osVersion, /^Windows\b/i);
      }

      const now = new Date();
      const today = formatDateInTimeZone(now, userA.parent.timezone);
      const tsIso = new Date(now.getTime() - 10_000).toISOString();

      const winHostSnap = liveWinTelemetry?.foreground && !liveWinTelemetry.foreground.is_system
        ? {
            date: today,
            package_name: liveWinTelemetry.foreground.package_name,
            app_name: liveWinTelemetry.foreground.app_name,
            foreground_seconds: 600,
            launch_count: 2,
          }
        : {
            date: today,
            package_name: 'win:msedge',
            app_name: 'Microsoft Edge',
            foreground_seconds: 600,
            launch_count: 2,
          };

      // Concurrent ingestion across android (1200s), windows (600s real host app + 300s code), web (900s), macos (450s)
      // Total exact foreground_seconds = 1200 + 600 + 300 + 900 + 450 = 3450s, total launches = 4 + 2 + 1 + 5 + 3 = 15
      const [rAndroid, rWindows, rWeb, rMac] = await Promise.all([
        app.inject({
          method: 'POST',
          url: '/api/usage',
          headers: { authorization: `Bearer ${pairedByPlatform.android.agent_token}` },
          payload: {
            reported_at: tsIso,
            battery_level: 72,
            is_charging: false,
            os_version: 'Android 15',
            snapshots: [
              {
                date: today,
                package_name: 'com.google.android.youtube',
                app_name: 'YouTube',
                foreground_seconds: 1200,
                launch_count: 4,
              },
            ],
          },
        }),
        app.inject({
          method: 'POST',
          url: '/api/usage',
          headers: { authorization: `Bearer ${pairedByPlatform.windows.agent_token}` },
          payload: {
            reported_at: tsIso,
            battery_level: liveWinTelemetry ? liveWinTelemetry.battery.battery_level : null,
            is_charging: liveWinTelemetry ? liveWinTelemetry.battery.is_charging : null,
            os_version: liveWinTelemetry ? liveWinTelemetry.osVersion : 'Windows 11 Pro',
            snapshots: [
              winHostSnap,
              {
                date: today,
                package_name: 'win:code',
                app_name: 'VS Code',
                foreground_seconds: 300,
                launch_count: 1,
              },
            ],
          },
        }),
        app.inject({
          method: 'POST',
          url: '/api/usage',
          headers: { authorization: `Bearer ${pairedByPlatform.web.agent_token}` },
          payload: {
            reported_at: tsIso,
            battery_level: null,
            is_charging: null,
            os_version: 'Windows · Google Chrome 131',
            snapshots: [
              {
                date: today,
                package_name: 'web:docs.google.com',
                app_name: 'Google Docs',
                foreground_seconds: 900,
                launch_count: 5,
              },
            ],
          },
        }),
        app.inject({
          method: 'POST',
          url: '/api/usage',
          headers: { authorization: `Bearer ${pairedByPlatform.macos.agent_token}` },
          payload: {
            reported_at: tsIso,
            battery_level: null,
            is_charging: null,
            os_version: 'macOS 15.2',
            snapshots: [
              {
                date: today,
                package_name: 'com.apple.Safari',
                app_name: 'Safari',
                foreground_seconds: 450,
                launch_count: 3,
              },
            ],
          },
        }),
      ]);

      for (const r of [rAndroid, rWindows, rWeb, rMac]) {
        assert.equal(r.statusCode, 200, `Multi-platform ingest failed: ${r.body}`);
      }

      // Verify EXACT totals across Overview, Children list, ChildDetail, Usage, and Apps — ZERO double counting!
      const ovRes = await app.inject({
        method: 'GET',
        url: '/api/overview',
        headers: { cookie: userA.sessionCookie },
      });
      assert.equal(ovRes.statusCode, 200);
      const ov = ovRes.json();
      assert.equal(ov.real_summary.total_foreground_seconds, 3450);
      const ovRealChild = ov.real_children.find((c) => c.id === realChild.id);
      assert.equal(ovRealChild.primary_source, 'agent'); // auto-switched after unlock!
      assert.equal(ovRealChild.today_foreground_seconds, 3450);

      const detailRes = await app.inject({
        method: 'GET',
        url: `/api/children/${realChild.id}`,
        headers: { cookie: userA.sessionCookie },
      });
      assert.equal(detailRes.statusCode, 200);
      const detail = detailRes.json().data;
      assert.equal(detail.today_foreground_seconds, 3450);
      assert.equal(detail.today_launches, 15);
      assert.equal(detail.devices.length, 7);
      assert.equal(detail.devices.every((d) => d.status === 'active' && d.revoked_at === null), true);

      const appsRes = await app.inject({
        method: 'GET',
        url: `/api/children/${realChild.id}/apps?date=${today}`,
        headers: { cookie: userA.sessionCookie },
      });
      assert.equal(appsRes.statusCode, 200);
      assert.equal(appsRes.json().total_foreground_seconds, 3450);

      // --- D. Paused child returns 403 CHILD_PAUSED (keeping agent token valid upon resume!) ---
      await app.inject({
        method: 'PATCH',
        url: `/api/children/${realChild.id}`,
        headers: userA.headers,
        payload: { status: 'paused' },
      });
      const pausedPush = await app.inject({
        method: 'POST',
        url: '/api/usage',
        headers: { authorization: `Bearer ${pairedByPlatform.windows.agent_token}` },
        payload: { reported_at: new Date().toISOString(), snapshots: [] },
      });
      assert.equal(pausedPush.statusCode, 403);
      assert.equal(pausedPush.json().error.code, 'CHILD_PAUSED');

      await app.inject({
        method: 'PATCH',
        url: `/api/children/${realChild.id}`,
        headers: userA.headers,
        payload: { status: 'active' },
      });
      const resumedPush = await app.inject({
        method: 'POST',
        url: '/api/usage',
        headers: { authorization: `Bearer ${pairedByPlatform.windows.agent_token}` },
        payload: { reported_at: new Date().toISOString(), snapshots: [] },
      });
      assert.equal(resumedPush.statusCode, 200);

      // --- E. Connector Demo/Archived Child Binding Blocks ---
      const demoBindRes = await app.inject({
        method: 'POST',
        url: '/api/connectors',
        headers: userA.headers,
        payload: {
          type: 'nextdns',
          name: 'Demo NextDNS',
          child_id: demoChild.id,
          config: { profile_id: 'abc123' },
          secret: 'nextdns-secret-key-987654',
        },
      });
      assert.equal(demoBindRes.statusCode, 400);
      assert.equal(demoBindRes.json().error.code, 'DEMO_CHILD_CONNECTOR_FORBIDDEN');

      const archivedBindRes = await app.inject({
        method: 'POST',
        url: '/api/connectors',
        headers: userA.headers,
        payload: {
          type: 'nextdns',
          name: 'Archived NextDNS',
          child_id: archivedChild.id,
          config: { profile_id: 'abc123' },
          secret: 'nextdns-secret-key-987654',
        },
      });
      assert.equal(archivedBindRes.statusCode, 400);
      assert.equal(archivedBindRes.json().error.code, 'ARCHIVED_CHILD_FORBIDDEN');

      // Pull connector without child_id -> 400 CONNECTOR_CHILD_REQUIRED
      const noChildDns = await app.inject({
        method: 'POST',
        url: '/api/connectors',
        headers: userA.headers,
        payload: {
          type: 'nextdns',
          name: 'Missing Child',
          config: { profile_id: 'abc123' },
          secret: 'nextdns-secret-key-987654',
        },
      });
      assert.equal(noChildDns.statusCode, 400);
      assert.equal(noChildDns.json().error.code, 'CONNECTOR_CHILD_REQUIRED');

      // --- F. Create ALL 5 Connectors & Verify Encryption at Rest, Masking & Audit Redaction ---
      const rawSecrets = {
        telegram: '123456789:TelegramSecretToken_ABCDEF123456',
        discord: 'https://discord.com/api/webhooks/111222333444/DiscordSecretToken_XYZ987654',
        webhookV1: 'whsec_initial_signing_secret_0001',
        webhookV2: 'whsec_rotated_signing_secret_9999',
        nextdns: 'nextdns-secret-key-987654',
        adguard: 'AdGuardPass!2026',
      };

      const tgConn = (
        await app.inject({
          method: 'POST',
          url: '/api/connectors',
          headers: userA.headers,
          payload: {
            type: 'telegram',
            name: 'Telegram Gia Đình',
            child_id: realChild.id,
            config: { chat_id: '-1001234567890' },
            secret: rawSecrets.telegram,
          },
        })
      ).json().connector;
      assert.equal(tgConn.has_secret, true);
      assert.equal('secret_encrypted' in tgConn, false);
      assert.equal(JSON.stringify(tgConn).includes(rawSecrets.telegram), false);

      const dcConn = (
        await app.inject({
          method: 'POST',
          url: '/api/connectors',
          headers: userA.headers,
          payload: {
            type: 'discord',
            name: 'Discord Phụ Huynh',
            config: {},
            secret: rawSecrets.discord,
          },
        })
      ).json().connector;
      assert.equal(dcConn.config.webhook_id, '111222333444');
      assert.equal(JSON.stringify(dcConn).includes('DiscordSecretToken_XYZ987654'), false);

      const whConn = (
        await app.inject({
          method: 'POST',
          url: '/api/connectors',
          headers: userA.headers,
          payload: {
            type: 'webhook',
            name: 'Home Assistant Hook',
            config: { url: `${mockWebhook.baseUrl}/hook` },
            secret: rawSecrets.webhookV1,
          },
        })
      ).json().connector;
      assert.equal(whConn.has_secret, true);
      assert.equal(JSON.stringify(whConn).includes(rawSecrets.webhookV1), false);

      const ndConn = (
        await app.inject({
          method: 'POST',
          url: '/api/connectors',
          headers: userA.headers,
          payload: {
            type: 'nextdns',
            name: 'NextDNS Nhà',
            child_id: realChild.id,
            config: { profile_id: 'prof01' },
            secret: rawSecrets.nextdns,
          },
        })
      ).json().connector;

      const agConn = (
        await app.inject({
          method: 'POST',
          url: '/api/connectors',
          headers: userA.headers,
          payload: {
            type: 'adguard_home',
            name: 'AdGuard Router',
            child_id: realChild.id,
            config: {
              base_url: mockAdGuard.baseUrl,
              username: 'adguard_admin',
              client_filter: '192.168.1.55',
            },
            secret: rawSecrets.adguard,
          },
        })
      ).json().connector;

      // Verify AES-256-GCM ciphertext at rest in PostgreSQL
      const dbConnRows = (
        await adminPool.query(
          'SELECT id, type, secret_encrypted FROM platform_connectors WHERE parent_id = $1',
          [userA.parent.id]
        )
      ).rows;
      assert.equal(dbConnRows.length, 5);
      for (const row of dbConnRows) {
        assert.ok(row.secret_encrypted.startsWith('v1:'));
        const decrypted = decryptSecret(row.secret_encrypted, TEST_ENC_KEY);
        assert.notEqual(row.secret_encrypted, decrypted);
        if (row.type === 'telegram') assert.equal(decrypted, rawSecrets.telegram);
        if (row.type === 'discord') assert.equal(decrypted, rawSecrets.discord);
        if (row.type === 'webhook') assert.equal(decrypted, rawSecrets.webhookV1);
        if (row.type === 'nextdns') assert.equal(decrypted, rawSecrets.nextdns);
        if (row.type === 'adguard_home') assert.equal(decrypted, rawSecrets.adguard);
      }

      // Rotate webhook signing secret via PATCH & verify empty string keeps existing secret
      const oldWhCipher = dbConnRows.find((r) => r.type === 'webhook').secret_encrypted;
      const keepRes = await app.inject({
        method: 'PATCH',
        url: `/api/connectors/${whConn.id}`,
        headers: userA.headers,
        payload: { name: 'Home Assistant Hook v2', secret: '' },
      });
      assert.equal(keepRes.statusCode, 200);
      const afterKeepCipher = (
        await adminPool.query('SELECT secret_encrypted FROM platform_connectors WHERE id = $1', [
          whConn.id,
        ])
      ).rows[0].secret_encrypted;
      assert.equal(afterKeepCipher, oldWhCipher);

      const rotateRes = await app.inject({
        method: 'PATCH',
        url: `/api/connectors/${whConn.id}`,
        headers: userA.headers,
        payload: { secret: rawSecrets.webhookV2 },
      });
      assert.equal(rotateRes.statusCode, 200);
      const rotatedCipher = (
        await adminPool.query('SELECT secret_encrypted FROM platform_connectors WHERE id = $1', [
          whConn.id,
        ])
      ).rows[0].secret_encrypted;
      assert.notEqual(rotatedCipher, oldWhCipher);
      assert.equal(decryptSecret(rotatedCipher, TEST_ENC_KEY), rawSecrets.webhookV2);

      // Verify GET /api/audit-logs?targetType=connector returns 200 and NEVER contains any raw secret
      const connAuditsRes = await app.inject({
        method: 'GET',
        url: '/api/audit-logs?targetType=connector',
        headers: { cookie: userA.sessionCookie },
      });
      assert.equal(connAuditsRes.statusCode, 200);
      assert.ok(connAuditsRes.json().data.length >= 7);
      const serializedAudits = JSON.stringify(connAuditsRes.json().data);
      for (const secretVal of Object.values(rawSecrets)) {
        assert.equal(serializedAudits.includes(secretVal), false, 'Secret leaked into audit_logs!');
      }

      // --- G. Anti-IDOR across all /api/connectors/* endpoints (Parent B -> Parent A) ---
      for (const idorReq of [
        { method: 'GET', url: `/api/connectors?childId=${realChild.id}` },
        { method: 'PATCH', url: `/api/connectors/${tgConn.id}`, payload: { name: 'Stolen' } },
        { method: 'DELETE', url: `/api/connectors/${tgConn.id}` },
        { method: 'POST', url: `/api/connectors/${tgConn.id}/test` },
        { method: 'POST', url: `/api/connectors/${ndConn.id}/sync` },
        { method: 'GET', url: `/api/connectors/${tgConn.id}/deliveries` },
      ]) {
        const res = await app.inject({ ...idorReq, headers: userB.headers });
        assert.equal(res.statusCode, 404, `Expected 404 IDOR for ${idorReq.method} ${idorReq.url}`);
      }

      // --- H. Live POST /api/connectors/:id/test on ALL 5 Connectors + HMAC-SHA256 Verification ---
      for (const c of [tgConn, dcConn, whConn, ndConn, agConn]) {
        const testRes = await app.inject({
          method: 'POST',
          url: `/api/connectors/${c.id}/test`,
          headers: userA.headers,
        });
        assert.equal(testRes.statusCode, 200, `Test endpoint failed for ${c.type}: ${testRes.body}`);
        const body = testRes.json();
        assert.equal(body.ok, true, `Expected ok=true for ${c.type}, got ${JSON.stringify(body)}`);
        assert.ok(body.connector.last_tested_at);
        assert.equal(body.connector.status, 'active');
      }

      // Verify Webhook test HMAC-SHA256 signature cryptographically with rotated secret!
      const whTestReq = mockWebhook.requests.find((r) => r.headers['x-kidsguard-event'] === 'connector.test');
      assert.ok(whTestReq);
      const expectedTestSig = computeWebhookSignature(
        whTestReq.rawBody,
        whTestReq.headers['x-kidsguard-timestamp'],
        rawSecrets.webhookV2
      );
      assert.equal(whTestReq.headers['x-kidsguard-signature'], expectedTestSig);

      // Verify Telegram received getMe + sendMessage with exact chat_id
      assert.equal(mockTelegram.requests.some((r) => r.url.endsWith('/getMe')), true);
      const tgSendTest = mockTelegram.requests.find((r) => r.url.endsWith('/sendMessage'));
      assert.equal(tgSendTest.json.chat_id, '-1001234567890');

      // Verify failed /test marks status = 'error' and records failed delivery without leaking secret
      webhookShouldFail = true;
      const failTestRes = await app.inject({
        method: 'POST',
        url: `/api/connectors/${whConn.id}/test`,
        headers: userA.headers,
      });
      webhookShouldFail = false;
      assert.equal(failTestRes.statusCode, 200);
      assert.equal(failTestRes.json().ok, false);
      assert.equal(failTestRes.json().http_status, 500);
      assert.equal(failTestRes.json().connector.status, 'error');
      assert.equal(JSON.stringify(failTestRes.json()).includes(rawSecrets.webhookV2), false);

      // --- I. Pull Sync (NextDNS + AdGuard) -> Router Device -> Real Multi-Platform Rule Breach -> Outbound Dispatch! ---
      // Outbound-only connectors reject /sync with 400 UNSUPPORTED_OPERATION
      for (const outbound of [tgConn, dcConn, whConn]) {
        const badSync = await app.inject({
          method: 'POST',
          url: `/api/connectors/${outbound.id}/sync`,
          headers: userA.headers,
        });
        assert.equal(badSync.statusCode, 400);
        assert.equal(badSync.json().error.code, 'UNSUPPORTED_OPERATION');
      }

      // Create multi-platform rules on Gia Huy: web:youtube.com limit 1m + web:tiktok.com block
      for (const rulePayload of [
        {
          child_id: realChild.id,
          type: 'app_limit',
          target_package: 'web:youtube.com',
          config: { minutes: 1 },
        },
        {
          child_id: realChild.id,
          type: 'app_block',
          target_package: 'web:tiktok.com',
          config: {},
        },
      ]) {
        const rr = await app.inject({
          method: 'POST',
          url: '/api/rules',
          headers: userA.headers,
          payload: rulePayload,
        });
        assert.equal(rr.statusCode, 201);
      }

      mockTelegram.requests.length = 0;
      mockDiscord.requests.length = 0;
      mockWebhook.requests.length = 0;

      // Sync NextDNS -> creates router device, ingests youtube (300s) + tiktok (120s) + duolingo (90s), fires 2 alerts!
      const ndSyncRes = await app.inject({
        method: 'POST',
        url: `/api/connectors/${ndConn.id}/sync`,
        headers: userA.headers,
        payload: { days: 1 },
      });
      assert.equal(ndSyncRes.statusCode, 200, `NextDNS sync failed: ${ndSyncRes.body}`);
      const ndSync = ndSyncRes.json();
      assert.equal(ndSync.accepted, 3); // youtube, tiktok, duolingo (noise + malformed filtered!)
      assert.equal(ndSync.alerts_created, 2);
      assert.ok(ndSync.device_id);

      // Wait for fire-and-forget outbound alert deliveries to Telegram, Discord, and Webhook!
      await app.waitForConnectorDispatches();

      assert.equal(mockTelegram.requests.length, 2, 'Expected 2 Telegram alert deliveries');
      assert.equal(mockDiscord.requests.length, 2, 'Expected 2 Discord alert deliveries');
      assert.equal(mockWebhook.requests.length, 2, 'Expected 2 Webhook alert deliveries');

      // Verify HMAC-SHA256 on BOTH real alert webhook deliveries
      for (const req of mockWebhook.requests) {
        assert.equal(req.headers['x-kidsguard-event'], 'alert.created');
        const sig = computeWebhookSignature(
          req.rawBody,
          req.headers['x-kidsguard-timestamp'],
          rawSecrets.webhookV2
        );
        assert.equal(req.headers['x-kidsguard-signature'], sig);
        assert.equal(req.json.alert.child_name, 'Gia Huy');
      }

      // Verify Discord PATCH without secret rotation preserves server-derived webhook_id (anti-spoof)
      const spoofDiscordRes = await app.inject({
        method: 'PATCH',
        url: `/api/connectors/${dcConn.id}`,
        headers: userA.headers,
        payload: { config: { webhook_id: '999999999999' } },
      });
      assert.equal(spoofDiscordRes.statusCode, 200);
      assert.equal(spoofDiscordRes.json().connector.config.webhook_id, '111222333444');

      // Verify GET /api/connectors/:id/deliveries lists outbound_alert rows with parent-friendly Vietnamese summaries (zero raw enums)
      const RAW_ALERT_ENUM_RE = /\b(?:daily_limit_exceeded|app_limit_exceeded|blocked_app_used|device_offline)\b/;
      for (const outConn of [tgConn, dcConn, whConn]) {
        const deliveries = (
          await app.inject({
            method: 'GET',
            url: `/api/connectors/${outConn.id}/deliveries`,
            headers: { cookie: userA.sessionCookie },
          })
        ).json().deliveries;
        const outboundRows = deliveries.filter(
          (d) => d.direction === 'outbound_alert' && d.status === 'success'
        );
        assert.equal(outboundRows.length, 2, `Expected 2 outbound deliveries for ${outConn.type}`);
        for (const row of outboundRows) {
          assert.equal(
            RAW_ALERT_ENUM_RE.test(row.summary || ''),
            false,
            `Raw internal alert enum leaked into delivery summary: "${row.summary}"`
          );
          assert.match(row.summary || '', /vượt giới hạn ứng dụng|mở ứng dụng bị chặn/);
        }
      }

      // Sync AdGuard Home -> client_filter ('192.168.1.55') ingests khanacademy.org and excludes parent's netflix.com!
      const agSyncRes = await app.inject({
        method: 'POST',
        url: `/api/connectors/${agConn.id}/sync`,
        headers: userA.headers,
        payload: { days: 1 },
      });
      assert.equal(agSyncRes.statusCode, 200);
      assert.equal(agSyncRes.json().accepted, 1);
      const agUsagePkgs = (
        await adminPool.query(
          'SELECT package_name FROM app_usage_daily WHERE device_id = $1',
          [agSyncRes.json().device_id]
        )
      ).rows.map((r) => r.package_name);
      assert.deepEqual(agUsagePkgs, ['web:khanacademy.org']);

      // --- J. Rolled-back transaction MUST NOT dispatch ghost alerts to outbound connectors ---
      const whBeforeRollback = mockWebhook.requests.length;
      const tgBeforeRollback = mockTelegram.requests.length;
      const rollbackClient = await adminPool.connect();
      try {
        await rollbackClient.query('BEGIN');
        await insertAlertsBatch(rollbackClient, [
          {
            parent_id: userA.parent.id,
            child_id: realChild.id,
            device_id: null,
            rule_id: null,
            type: 'daily_limit_exceeded',
            severity: 'warning',
            message: 'Ghost alert from rolled-back transaction',
            metadata: { test: true },
            dedupe_key: `ghost-rollback-test:${realChild.id}:${Date.now()}`,
          },
        ]);
        await rollbackClient.query('ROLLBACK');
      } finally {
        rollbackClient.release();
      }
      await app.waitForConnectorDispatches();
      assert.equal(mockWebhook.requests.length, whBeforeRollback, 'Rolled-back ghost alert leaked to Webhook!');
      assert.equal(mockTelegram.requests.length, tgBeforeRollback, 'Rolled-back ghost alert leaked to Telegram!');

      // --- K. Disabling NextDNS revokes managed router device & blocks /sync (400 CONNECTOR_DISABLED) ---
      const disableNdRes = await app.inject({
        method: 'PATCH',
        url: `/api/connectors/${ndConn.id}`,
        headers: userA.headers,
        payload: { enabled: false },
      });
      assert.equal(disableNdRes.statusCode, 200);
      assert.equal(disableNdRes.json().connector.status, 'disabled');

      const ndRouterAfterDisable = (
        await adminPool.query('SELECT status, revoked_at FROM devices WHERE id = $1', [
          ndSync.device_id,
        ])
      ).rows[0];
      assert.equal(ndRouterAfterDisable.status, 'revoked');
      assert.ok(ndRouterAfterDisable.revoked_at);

      const syncDisabledRes = await app.inject({
        method: 'POST',
        url: `/api/connectors/${ndConn.id}/sync`,
        headers: userA.headers,
        payload: { days: 1 },
      });
      assert.equal(syncDisabledRes.statusCode, 400);
      assert.equal(syncDisabledRes.json().error.code, 'CONNECTOR_DISABLED');

      // Confirm no orphaned active router device was created for the disabled connector
      const activeNdRouters = (
        await adminPool.query(
          `SELECT id FROM devices WHERE child_id = $1 AND platform = 'router' AND agent_version = $2 AND status = 'active'`,
          [realChild.id, `connector:${ndConn.id}`]
        )
      ).rows;
      assert.equal(activeNdRouters.length, 0);

      // --- L. Scheduled pull sync job + Deleting AdGuard revokes its router device + Offline check + Cleanup 30d ---
      const schedStats = await runConnectorSyncJob(adminPool, {
        encryptionKey: TEST_ENC_KEY,
        runtimeOptions: { allowPrivateNetwork: true },
      });
      assert.equal(schedStats.total, 1); // only enabled AdGuard (NextDNS is disabled)
      assert.equal(schedStats.succeeded, 1);

      const stopSched = startConnectorSyncScheduler(adminPool, { info() {}, warn() {}, error() {} }, 60_000, {
        encryptionKey: TEST_ENC_KEY,
      });
      await stopSched();

      const delAgRes = await app.inject({
        method: 'DELETE',
        url: `/api/connectors/${agConn.id}`,
        headers: userA.headers,
      });
      assert.equal(delAgRes.statusCode, 200);
      assert.deepEqual(delAgRes.json(), { deleted: true, id: agConn.id });

      const agRouterAfterDel = (
        await adminPool.query('SELECT status FROM devices WHERE id = $1', [agSyncRes.json().device_id])
      ).rows[0];
      assert.equal(agRouterAfterDel.status, 'revoked');

      // Manually paired push router device (agent_token_hash IS NOT NULL) must remain untouched/active!
      const manualRouterAfter = (
        await adminPool.query('SELECT status FROM devices WHERE id = $1', [
          pairedByPlatform.router.device.id,
        ])
      ).rows[0];
      assert.equal(manualRouterAfter.status, 'active');

      // Offline check ignores revoked router devices & mock devices, alerts active real Windows device >24h offline
      await adminPool.query(
        `UPDATE devices SET last_seen_at = now() - interval '36 hours' WHERE id IN ($1, $2, $3)`,
        [ndSync.device_id, agSyncRes.json().device_id, pairedByPlatform.windows.device.id]
      );
      const whBeforeOffline = mockWebhook.requests.length;
      const offlineRes = await runOfflineDeviceCheck(adminPool, { offlineHours: 24 });
      assert.equal(offlineRes.checked, 1);
      assert.equal(offlineRes.alertsCreated, 1);
      await app.waitForConnectorDispatches();
      assert.equal(mockWebhook.requests.length, whBeforeOffline + 1);
      assert.equal(mockWebhook.requests[mockWebhook.requests.length - 1].json.alert.type, 'device_offline');

      // Offline alert delivery summary must also use Vietnamese label (zero raw 'device_offline')
      const latestWhDelivery = (
        await app.inject({
          method: 'GET',
          url: `/api/connectors/${whConn.id}/deliveries`,
          headers: { cookie: userA.sessionCookie },
        })
      ).json().deliveries[0];
      assert.equal(RAW_ALERT_ENUM_RE.test(latestWhDelivery.summary || ''), false);
      assert.match(latestWhDelivery.summary || '', /thiết bị ngoại tuyến/);

      // Cleanup job prunes connector_deliveries > 30 days and keeps fresh deliveries
      await adminPool.query(
        `INSERT INTO connector_deliveries (connector_id, parent_id, direction, status, http_status, latency_ms, created_at)
         VALUES ($1, $2, 'test', 'success', 200, 10, now() - interval '35 days'),
                ($1, $2, 'test', 'success', 200, 10, now() - interval '1 day')`,
        [whConn.id, userA.parent.id]
      );
      const cleanStats = await runCleanup(adminPool, { retentionDeliveriesDays: 30 });
      assert.equal(cleanStats.deletedConnectorDeliveries, 1);
    } finally {
      await app.close();
    }
  });
});
