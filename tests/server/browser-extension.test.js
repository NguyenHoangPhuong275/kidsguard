import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import { createRequire } from 'node:module';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import zlib from 'node:zlib';

import {
  AGENT_VERSION,
  CURATED_WEB_APPS,
  DEFAULT_API_BASE,
  MAX_HISTORY_DAYS,
  MAX_PAYLOAD_BYTES,
  MAX_SNAPSHOTS_PER_BATCH,
  PRESERVED_SUBDOMAIN_APPS,
  buildUsagePayloads,
  createEmptyTrackerState,
  detectBrowserInfo,
  formatDurationVi,
  formatPairingCode,
  getTodaySummary,
  isValidPairingCode,
  normalizeApiBase,
  normalizePairingCode,
  normalizeTrackedUrl,
  pairBrowserDevice,
  pauseTracking,
  recordElapsedSegment,
  syncUsageWithServer,
  utf8ByteLength,
} from '../../extensions/browser-tracker/lib/tracker.js';

import { pairDeviceBodySchema } from '../../server/src/schemas/devices.js';
import { ingestUsageBodySchema } from '../../server/src/schemas/usage.js';
import { validateAndNormalizeUsageIngestion } from '../../server/src/services/usage.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '../..');
const EXT_DIR = path.join(REPO_ROOT, 'extensions', 'browser-tracker');

// Use Fastify's exact AJV validator compiler (coerceTypes: false, removeAdditional: false)
const serverRequire = createRequire(path.join(REPO_ROOT, 'server', 'package.json'));
const AjvCompiler = serverRequire('@fastify/ajv-compiler');
const compileBodyValidator = AjvCompiler()(
  {},
  {
    customOptions: {
      coerceTypes: false,
      removeAdditional: false,
    },
  }
);
const validatePairBody = compileBodyValidator({ schema: pairDeviceBodySchema });
const validateUsageBody = compileBodyValidator({ schema: ingestUsageBodySchema });

const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

const CRC_TABLE = new Uint32Array(256);
for (let i = 0; i < 256; i += 1) {
  let c = i;
  for (let k = 0; k < 8; k += 1) {
    c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  CRC_TABLE[i] = c >>> 0;
}

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function inspectPngFile(filePath) {
  const buf = fs.readFileSync(filePath);
  assert.ok(buf.length > 64, `PNG ${filePath} is unexpectedly small`);
  assert.equal(buf.subarray(0, 8).equals(PNG_MAGIC), true, `Invalid PNG signature in ${filePath}`);

  let offset = 8;
  let width = 0;
  let height = 0;
  let bitDepth = 0;
  let colorType = 0;
  let sawIend = false;
  const idatParts = [];

  while (offset < buf.length) {
    const length = buf.readUInt32BE(offset);
    const type = buf.subarray(offset + 4, offset + 8).toString('ascii');
    const data = buf.subarray(offset + 8, offset + 8 + length);
    const expectedCrc = buf.readUInt32BE(offset + 8 + length);
    const actualCrc = crc32(buf.subarray(offset + 4, offset + 8 + length));
    assert.equal(actualCrc, expectedCrc, `CRC32 mismatch in chunk ${type} of ${filePath}`);

    if (type === 'IHDR') {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      bitDepth = data[8];
      colorType = data[9];
    } else if (type === 'IDAT') {
      idatParts.push(data);
    } else if (type === 'IEND') {
      sawIend = true;
    }
    offset += 12 + length;
  }

  assert.equal(sawIend, true, `Missing IEND chunk in ${filePath}`);
  assert.ok(idatParts.length > 0, `Missing IDAT chunk in ${filePath}`);

  // Verify zlib stream decompresses to exact expected scanline bytes (colorType 2 = 3 bytes/px)
  const raw = zlib.inflateSync(Buffer.concat(idatParts));
  assert.equal(raw.length, height * (width * 3 + 1), `Unexpected decoded pixel buffer for ${filePath}`);

  return { width, height, bitDepth, colorType, bytes: buf.length };
}

async function startMockKidsGuardServer() {
  const state = {
    validPairCode: 'ABCD2345',
    issuedToken: 'ext-agent-token-0123456789abcdef0123456789abcdef',
    tokenRevoked: false,
    childPaused: false,
    pairRequests: [],
    usageRequests: [],
  };

  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (chunk) => chunks.push(chunk));
    req.on('end', () => {
      const rawBody = Buffer.concat(chunks);
      let body = null;
      try {
        body = JSON.parse(rawBody.toString('utf8'));
      } catch {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: { code: 'BAD_JSON', message: 'Invalid JSON' } }));
        return;
      }

      // Enforce KidsGuard Fastify 64 KiB bodyLimit
      if (rawBody.length > 64 * 1024) {
        res.writeHead(413, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            error: { code: 'FST_ERR_CTP_BODY_TOO_LARGE', message: 'Payload exceeds 64 KiB' },
          })
        );
        return;
      }

      if (req.method === 'POST' && req.url === '/api/devices/pair') {
        state.pairRequests.push({ body, rawBytes: rawBody.length });
        if (!validatePairBody(body)) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(
            JSON.stringify({
              error: {
                code: 'VALIDATION_ERROR',
                message: 'Pair schema validation failed',
                details: validatePairBody.errors,
              },
            })
          );
          return;
        }
        const cleanCode = normalizePairingCode(body.code);
        if (cleanCode !== state.validPairCode) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(
            JSON.stringify({
              error: { code: 'INVALID_PAIRING_CODE', message: 'Mã ghép nối không hợp lệ.' },
            })
          );
          return;
        }
        res.writeHead(201, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            device: {
              id: '99',
              child_id: '12',
              name: body.device_name,
              platform: body.platform,
              os_version: body.os_version ?? null,
              agent_version: body.agent_version ?? null,
              status: 'active',
            },
            agent_token: state.issuedToken,
          })
        );
        return;
      }

      if (req.method === 'POST' && req.url === '/api/usage') {
        const auth = req.headers.authorization || '';
        if (state.tokenRevoked || auth !== `Bearer ${state.issuedToken}`) {
          res.writeHead(401, { 'Content-Type': 'application/json' });
          res.end(
            JSON.stringify({
              error: {
                code: 'INVALID_AGENT_TOKEN',
                message: 'Token thiết bị không hợp lệ hoặc đã bị thu hồi.',
              },
            })
          );
          return;
        }
        if (state.childPaused) {
          res.writeHead(403, { 'Content-Type': 'application/json' });
          res.end(
            JSON.stringify({
              error: {
                code: 'CHILD_PAUSED',
                message: 'Hồ sơ trẻ đang tạm dừng theo dõi.',
              },
            })
          );
          return;
        }

        if (!validateUsageBody(body)) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(
            JSON.stringify({
              error: {
                code: 'VALIDATION_ERROR',
                message: 'Usage schema validation failed',
                details: validateUsageBody.errors,
              },
            })
          );
          return;
        }

        // Also run KidsGuard's real service-layer validator!
        let normalized;
        try {
          normalized = validateAndNormalizeUsageIngestion(body, {
            timeZone: 'Asia/Ho_Chi_Minh',
            now: new Date(body.reported_at),
          });
        } catch (err) {
          res.writeHead(err.statusCode || 400, { 'Content-Type': 'application/json' });
          res.end(
            JSON.stringify({
              error: { code: err.code || 'VALIDATION_ERROR', message: err.message },
            })
          );
          return;
        }

        state.usageRequests.push({
          body,
          rawBytes: rawBody.length,
          accepted: normalized.snapshots.length,
        });

        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            accepted: normalized.snapshots.length,
            ignored_stale: 0,
            source_switched: state.usageRequests.length === 1 && normalized.snapshots.length > 0,
            alerts_created: 0,
            device_id: '99',
            child_id: '12',
          })
        );
        return;
      }

      res.writeHead(404, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: { code: 'NOT_FOUND', message: 'Not found' } }));
    });
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  return {
    baseUrl: `http://127.0.0.1:${port}`,
    state,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

describe('browser-extension manifest, assets, icons & MV3 CSP compliance', () => {
  it('has valid Manifest V3 structure, minimal permissions, module SW, and all referenced files on disk', () => {
    const manifestPath = path.join(EXT_DIR, 'manifest.json');
    assert.equal(fs.existsSync(manifestPath), true);
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));

    assert.equal(manifest.manifest_version, 3);
    assert.equal(manifest.name, 'KidsGuard Web Tracker');
    assert.equal(typeof manifest.description, 'string');
    assert.ok(manifest.description.length > 15);
    assert.deepEqual([...manifest.permissions].sort(), ['alarms', 'idle', 'storage', 'tabs']);
    assert.equal(manifest.host_permissions.includes('http://127.0.0.1/*'), true);
    assert.equal(manifest.host_permissions.includes('http://localhost/*'), true);
    assert.equal(manifest.host_permissions.includes('https://*/*'), true);
    assert.equal(manifest.background.service_worker, 'background.js');
    assert.equal(manifest.background.type, 'module');
    assert.equal(manifest.action.default_popup, 'popup.html');

    for (const rel of [
      manifest.background.service_worker,
      manifest.action.default_popup,
      'popup.js',
      'popup.css',
      'lib/tracker.js',
      'README.md',
      ...Object.values(manifest.icons),
      ...Object.values(manifest.action.default_icon),
    ]) {
      assert.equal(fs.existsSync(path.join(EXT_DIR, rel)), true, `Missing referenced file: ${rel}`);
    }
  });

  it('ships real opaque RGB PNG icons (16x16, 48x48, 128x128) with valid headers and CRC32', () => {
    for (const size of [16, 48, 128]) {
      const info = inspectPngFile(path.join(EXT_DIR, 'icons', `icon-${size}.png`));
      assert.equal(info.width, size);
      assert.equal(info.height, size);
      assert.equal(info.bitDepth, 8);
      assert.equal(info.colorType, 2); // opaque RGB
    }
  });

  it('passes strict MV3 CSP, XSS safety, syntax checks, and KidsGuard v6 CSS invariants', () => {
    const popupHtml = fs.readFileSync(path.join(EXT_DIR, 'popup.html'), 'utf8');
    const popupJs = fs.readFileSync(path.join(EXT_DIR, 'popup.js'), 'utf8');
    const popupCss = fs.readFileSync(path.join(EXT_DIR, 'popup.css'), 'utf8');

    // No inline <script> blocks: every <script> must have external src and empty body
    const scriptMatches = [...popupHtml.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)];
    assert.equal(scriptMatches.length, 1);
    assert.match(scriptMatches[0][1], /\bsrc="popup\.js"/);
    assert.equal(scriptMatches[0][2].trim(), '');

    // No inline event handlers, javascript: URLs, or native <select>
    assert.equal(/\son[a-z]+\s*=/i.test(popupHtml), false);
    assert.equal(/javascript:/i.test(popupHtml), false);
    assert.equal(/<select\b/i.test(popupHtml), false);

    // No innerHTML or eval in popup.js
    assert.equal(/\.innerHTML\b|\beval\s*\(|new\s+Function\b/.test(popupJs), false);

    // KidsGuard v6 CSS discipline: weight <= 600, >= 44px controls, no @import, no unguarded :hover
    assert.equal(/font-weight\s*:\s*(?:700|800|900|bold)\b/i.test(popupCss), false);
    assert.equal(/@import\b/i.test(popupCss), false);
    assert.match(popupCss, /min-height:\s*44px/);

    // Verify every :hover selector in popup.css is inside @media (hover: hover)
    const beforeHoverMedia = popupCss.split('@media (hover: hover) and (pointer: fine)')[0];
    assert.equal(/:hover\b/.test(beforeHoverMedia), false);

    // Node syntax validation on all JS modules
    for (const rel of ['lib/tracker.js', 'background.js', 'popup.js']) {
      execFileSync(process.execPath, ['--check', path.join(EXT_DIR, rel)], { stdio: 'pipe' });
    }
  });
});

describe('browser-extension lib/tracker.js URL & API normalization', () => {
  it('normalizes curated global & Vietnamese URLs, subdomains, query strings, and IDN hosts', () => {
    assert.deepEqual(
      normalizeTrackedUrl('https://www.youtube.com/watch?v=dQw4w9WgXcQ&list=PL123&t=42s#comments'),
      { packageName: 'web:youtube.com', appName: 'YouTube' }
    );
    assert.deepEqual(normalizeTrackedUrl('https://m.youtube.com/shorts/abc123'), {
      packageName: 'web:youtube.com',
      appName: 'YouTube',
    });
    assert.deepEqual(normalizeTrackedUrl('https://music.youtube.com/watch?v=1'), {
      packageName: 'web:music.youtube.com',
      appName: 'YouTube Music',
    });
    assert.deepEqual(normalizeTrackedUrl('https://kids.youtube.com/'), {
      packageName: 'web:kids.youtube.com',
      appName: 'YouTube Kids',
    });
    assert.deepEqual(normalizeTrackedUrl('https://www.tiktok.com/@creator/video/123456'), {
      packageName: 'web:tiktok.com',
      appName: 'TikTok',
    });
    assert.deepEqual(normalizeTrackedUrl('https://m.facebook.com/groups/study?ref=share'), {
      packageName: 'web:facebook.com',
      appName: 'Facebook',
    });
    assert.deepEqual(normalizeTrackedUrl('https://www.instagram.com/reels/xyz/'), {
      packageName: 'web:instagram.com',
      appName: 'Instagram',
    });
    assert.deepEqual(normalizeTrackedUrl('https://www.roblox.com/games/123/obby'), {
      packageName: 'web:roblox.com',
      appName: 'Roblox',
    });
    assert.deepEqual(normalizeTrackedUrl('https://poki.com/vi/g/subway-surfers'), {
      packageName: 'web:poki.com',
      appName: 'Poki Games',
    });
    assert.deepEqual(normalizeTrackedUrl('https://www.netflix.com/watch/80057281'), {
      packageName: 'web:netflix.com',
      appName: 'Netflix',
    });
    assert.deepEqual(normalizeTrackedUrl('https://vi.wikipedia.org/wiki/Hà_Nội'), {
      packageName: 'web:wikipedia.org',
      appName: 'Wikipedia',
    });
    assert.deepEqual(
      normalizeTrackedUrl('https://docs.google.com/document/d/1abcDEF/edit?usp=sharing'),
      { packageName: 'web:docs.google.com', appName: 'Google Docs' }
    );
    assert.deepEqual(normalizeTrackedUrl('https://classroom.google.com/u/0/h'), {
      packageName: 'web:classroom.google.com',
      appName: 'Google Classroom',
    });
    assert.deepEqual(normalizeTrackedUrl('https://www.duolingo.com/lesson'), {
      packageName: 'web:duolingo.com',
      appName: 'Duolingo',
    });
    assert.deepEqual(normalizeTrackedUrl('https://chatgpt.com/c/abc-123'), {
      packageName: 'web:chatgpt.com',
      appName: 'ChatGPT',
    });
    assert.deepEqual(normalizeTrackedUrl('https://old.reddit.com/r/learnprogramming'), {
      packageName: 'web:reddit.com',
      appName: 'Reddit',
    });
    assert.deepEqual(normalizeTrackedUrl('https://www.twitch.tv/directory'), {
      packageName: 'web:twitch.tv',
      appName: 'Twitch',
    });
    assert.deepEqual(normalizeTrackedUrl('https://chat.zalo.me/'), {
      packageName: 'web:zalo.me',
      appName: 'Zalo Web',
    });

    // Multi-part Vietnamese public suffixes (.edu.vn, .com.vn) & uncurated domains
    assert.deepEqual(
      normalizeTrackedUrl('https://thi.vio.edu.vn/student/practice?grade=5&topic=math'),
      { packageName: 'web:vio.edu.vn', appName: 'VioEdu' }
    );
    assert.deepEqual(normalizeTrackedUrl('https://lms.hcmut.edu.vn/my/courses.php'), {
      packageName: 'web:hcmut.edu.vn',
      appName: 'hcmut.edu.vn',
    });
    assert.deepEqual(normalizeTrackedUrl('https://video.vnexpress.net/tin-tuc/khoa-hoc'), {
      packageName: 'web:vnexpress.net',
      appName: 'VnExpress',
    });
    assert.deepEqual(normalizeTrackedUrl('https://dantri.com.vn/giao-duc.htm'), {
      packageName: 'web:dantri.com.vn',
      appName: 'Dân Trí',
    });
    assert.deepEqual(normalizeTrackedUrl('https://news.bbc.co.uk/world'), {
      packageName: 'web:bbc.co.uk',
      appName: 'bbc.co.uk',
    });
    assert.deepEqual(
      normalizeTrackedUrl('https://www.google.com.vn/search?q=to%C3%A1n+l%E1%BB%9Bp+5'),
      { packageName: 'web:google.com.vn', appName: 'Google' }
    );
    assert.deepEqual(normalizeTrackedUrl('https://scratch.mit.edu/projects/12345/editor'), {
      packageName: 'web:scratch.mit.edu',
      appName: 'Scratch',
    });
    assert.deepEqual(normalizeTrackedUrl('https://www.youtube.com./watch?v=trailingdot'), {
      packageName: 'web:youtube.com',
      appName: 'YouTube',
    });

    // Vietnamese Unicode IDN converts cleanly to ASCII punycode package_name
    const idn = normalizeTrackedUrl('https://giáo-dục.vn/bài-học?id=7');
    assert.ok(idn);
    assert.match(idn.packageName, /^web:xn--[a-z0-9-]+\.vn$/);

    // Ensure required curated maps remain populated
    assert.ok(Object.keys(CURATED_WEB_APPS).length >= 40);
    assert.ok(Object.keys(PRESERVED_SUBDOMAIN_APPS).length >= 10);
  });

  it('ignores internal browser schemes, empty/malformed/NUL URLs, and KidsGuard own origin', () => {
    const ignored = [
      '',
      '   ',
      null,
      undefined,
      'not-a-url',
      'https://youtube.com/\0bad',
      'chrome://extensions/',
      'chrome://newtab/',
      'edge://settings/profiles',
      'brave://wallet/',
      'coccoc://settings/',
      'about:blank',
      'chrome-extension://abcdefghijklmnop/popup.html',
      'moz-extension://1234/popup.html',
      'file:///C:/Users/child/homework.pdf',
      'data:text/html,<h1>hi</h1>',
      'javascript:void(0)',
      'view-source:https://youtube.com',
    ];
    for (const raw of ignored) {
      assert.equal(normalizeTrackedUrl(raw), null, `Expected null for ${String(raw)}`);
    }

    // KidsGuard local server origin (including localhost <-> 127.0.0.1 same-port equivalence)
    assert.equal(
      normalizeTrackedUrl('http://127.0.0.1:3000/children/5', {
        ignoreOrigin: 'http://127.0.0.1:3000',
      }),
      null
    );
    assert.equal(
      normalizeTrackedUrl('http://localhost:3000/settings', {
        ignoreOrigin: 'http://127.0.0.1:3000/',
      }),
      null
    );
    // Different port on localhost is NOT ignored unless explicitly listed
    assert.deepEqual(
      normalizeTrackedUrl('http://localhost:8080/study', {
        ignoreOrigin: 'http://127.0.0.1:3000',
      }),
      { packageName: 'web:localhost', appName: 'localhost' }
    );
    // Production HTTPS KidsGuard origin ignored
    assert.equal(
      normalizeTrackedUrl('https://kidsguard.family.vn/overview', {
        ignoreOrigin: 'https://kidsguard.family.vn/',
      }),
      null
    );
    assert.deepEqual(
      normalizeTrackedUrl('https://www.youtube.com/watch?v=1', {
        ignoreOrigin: 'https://kidsguard.family.vn',
      }),
      { packageName: 'web:youtube.com', appName: 'YouTube' }
    );
  });

  it('validates normalizeApiBase and pairing code formatting strictly', () => {
    assert.equal(normalizeApiBase('http://127.0.0.1:3000/'), 'http://127.0.0.1:3000');
    assert.equal(normalizeApiBase('http://localhost:5173///'), 'http://localhost:5173');
    assert.equal(normalizeApiBase('http://[::1]:3000/'), 'http://[::1]:3000');
    assert.equal(normalizeApiBase('https://kidsguard.example.com/'), 'https://kidsguard.example.com');
    assert.equal(
      normalizeApiBase('https://kidsguard.example.com/app/'),
      'https://kidsguard.example.com/app'
    );
    assert.equal(DEFAULT_API_BASE, 'http://127.0.0.1:3000');

    assert.throws(() => normalizeApiBase(''), /nhập địa chỉ/);
    assert.throws(() => normalizeApiBase('http://example.com'), /cục bộ/);
    assert.throws(() => normalizeApiBase('http://192.168.1.5:3000'), /cục bộ/);
    assert.throws(() => normalizeApiBase('ftp://127.0.0.1:3000'), /giao thức/);
    assert.throws(() => normalizeApiBase('https://kidsguard.example.com\0'), /không hợp lệ/);
    assert.throws(() => normalizeApiBase('https://user:pass@kidsguard.example.com'), /đăng nhập/);
    assert.throws(() => normalizeApiBase('https://kidsguard.example.com/?a=1'), /truy vấn/);

    assert.equal(formatPairingCode('abcd efgh'), 'ABCD-EFGH');
    assert.equal(isValidPairingCode('ABCD-2345'), true);
    assert.equal(isValidPairingCode('abcd2345'), true);
    assert.equal(isValidPairingCode('ABCD-0000'), false); // 0 excluded from server alphabet
    assert.equal(isValidPairingCode('ABCD-1IOL'), false); // 1, I, O excluded
    assert.equal(isValidPairingCode('SHORT'), false);
    assert.equal(isValidPairingCode('ABCD-2345\0'), false);
  });
});

describe('browser-extension segment splitting, idle pause, launches & pruning', () => {
  it('splits segments cleanly across local midnight without cross-day leakage (Asia/Ho_Chi_Minh)', () => {
    const state = createEmptyTrackerState();
    // 2026-12-20 23:55:00+07:00 -> 2026-12-21 00:10:00+07:00 (5m on Dec 20, 10m on Dec 21)
    const startMs = Date.parse('2026-12-20T23:55:00+07:00');
    const endMs = Date.parse('2026-12-21T00:10:00+07:00');

    recordElapsedSegment(state, {
      url: 'https://www.youtube.com/watch?v=midnight',
      startMs,
      endMs,
      timeZone: 'Asia/Ho_Chi_Minh',
      ignoreOrigin: 'http://127.0.0.1:3000',
    });

    assert.equal(state.daily['2026-12-20']['web:youtube.com'].foreground_seconds, 300);
    assert.equal(state.daily['2026-12-20']['web:youtube.com'].launch_count, 1);
    assert.equal(state.daily['2026-12-21']['web:youtube.com'].foreground_seconds, 600);
    assert.equal(state.daily['2026-12-21']['web:youtube.com'].launch_count, 1);
    assert.equal(Object.keys(state.daily).length, 2);
  });

  it('handles exact [23:59:59, 00:00:00) boundary and America/New_York DST spring-forward/fall-back', () => {
    const state = createEmptyTrackerState();
    // Exact boundary stays entirely on Dec 20
    recordElapsedSegment(state, {
      url: 'https://www.duolingo.com/practice',
      startMs: Date.parse('2026-12-20T23:59:59+07:00'),
      endMs: Date.parse('2026-12-21T00:00:00+07:00'),
      timeZone: 'Asia/Ho_Chi_Minh',
    });
    assert.equal(state.daily['2026-12-20']['web:duolingo.com'].foreground_seconds, 1);
    assert.equal(state.daily['2026-12-21'], undefined);

    // DST fall-back in America/New_York (2026-11-01 is a 25-hour local day)
    // 2026-10-31 23:30 EDT (-04:00) -> 2026-11-01 01:30 EST (-05:00) = 30m on Oct 31 + 2h30m (9000s) on Nov 1
    const dstState = createEmptyTrackerState();
    recordElapsedSegment(dstState, {
      url: 'https://en.wikipedia.org/wiki/Daylight_saving_time',
      startMs: Date.parse('2026-10-31T23:30:00-04:00'),
      endMs: Date.parse('2026-11-01T01:30:00-05:00'),
      timeZone: 'America/New_York',
    });
    assert.equal(dstState.daily['2026-10-31']['web:wikipedia.org'].foreground_seconds, 1800);
    assert.equal(dstState.daily['2026-11-01']['web:wikipedia.org'].foreground_seconds, 9000);
  });

  it('tracks launch_count on domain switches, ignores continuous flushes, respects idle pause, and clamps <= 86400', () => {
    const state = createEmptyTrackerState();
    const tz = 'Asia/Ho_Chi_Minh';
    const base = Date.parse('2026-12-20T10:00:00+07:00');

    // Continuous 2-chunk flush on YouTube -> launch_count stays 1, sub-second ms preserved
    recordElapsedSegment(state, {
      url: 'https://www.youtube.com/watch?v=1',
      startMs: base,
      endMs: base + 60_600,
      timeZone: tz,
    });
    recordElapsedSegment(state, {
      url: 'https://www.youtube.com/watch?v=2',
      startMs: base + 60_600,
      endMs: base + 121_400,
      timeZone: tz,
    });
    assert.equal(state.daily['2026-12-20']['web:youtube.com'].foreground_seconds, 121);
    assert.equal(state.daily['2026-12-20']['web:youtube.com'].launch_count, 1);

    // Switch to Poki Games -> poki launch_count = 1
    recordElapsedSegment(state, {
      url: 'https://poki.com/en/g/chess',
      startMs: base + 121_400,
      endMs: base + 181_400,
      timeZone: tz,
    });
    assert.equal(state.daily['2026-12-20']['web:poki.com'].launch_count, 1);

    // Switch back to YouTube -> launch_count = 2
    recordElapsedSegment(state, {
      url: 'https://www.youtube.com/',
      startMs: base + 181_400,
      endMs: base + 241_400,
      timeZone: tz,
    });
    assert.equal(state.daily['2026-12-20']['web:youtube.com'].launch_count, 2);

    // Idle pause: zero time added during idle, resuming YouTube counts as launch #3
    pauseTracking(state);
    recordElapsedSegment(state, {
      url: 'https://www.youtube.com/',
      startMs: base + 600_000,
      endMs: base + 660_000,
      timeZone: tz,
    });
    assert.equal(state.daily['2026-12-20']['web:youtube.com'].foreground_seconds, 241);
    assert.equal(state.daily['2026-12-20']['web:youtube.com'].launch_count, 3);

    // Visiting KidsGuard own origin resets active domain and records nothing
    recordElapsedSegment(state, {
      url: 'http://127.0.0.1:3000/overview',
      startMs: base + 660_000,
      endMs: base + 960_000,
      timeZone: tz,
      ignoreOrigin: 'http://127.0.0.1:3000',
    });
    assert.equal(state.daily['2026-12-20']['web:127.0.0.1'], undefined);

    // Clamp > 86400s on a single day
    const clampState = createEmptyTrackerState();
    const d0 = Date.parse('2026-12-20T00:00:00Z');
    recordElapsedSegment(clampState, {
      url: 'https://www.twitch.tv/stream',
      startMs: d0,
      endMs: d0 + 86_400_000,
      timeZone: 'UTC',
    });
    recordElapsedSegment(clampState, {
      url: 'https://www.twitch.tv/stream',
      startMs: d0,
      endMs: d0 + 10_000_000,
      timeZone: 'UTC',
    });
    assert.equal(clampState.daily['2026-12-20']['web:twitch.tv'].foreground_seconds, 86400);
  });

  it('prunes local history older than 14 days automatically', () => {
    const state = createEmptyTrackerState();
    // Seed 20 days from 2026-12-01 to 2026-12-20
    for (let day = 1; day <= 20; day += 1) {
      const dd = String(day).padStart(2, '0');
      const startMs = Date.parse(`2026-12-${dd}T12:00:00+07:00`);
      recordElapsedSegment(state, {
        url: 'https://www.youtube.com/',
        startMs,
        endMs: startMs + 60_000,
        timeZone: 'Asia/Ho_Chi_Minh',
      });
    }

    const dates = Object.keys(state.daily).sort();
    assert.equal(dates.length, MAX_HISTORY_DAYS);
    assert.equal(dates[0], '2026-12-07');
    assert.equal(dates[dates.length - 1], '2026-12-20');
    assert.equal(state.daily['2026-12-06'], undefined);
  });
});

describe('browser-extension buildUsagePayloads, byte-aware chunking & browser detection', () => {
  it('chunks > 500 snapshots under both <= 500 items and <= 48 KiB UTF-8 JSON, schema-valid for POST /api/usage', () => {
    const state = createEmptyTrackerState();
    const now = new Date('2026-12-21T03:00:00.000Z');

    // Populate 1,234 realistic snapshots across 3 days
    let count = 0;
    for (const date of ['2026-12-19', '2026-12-20', '2026-12-21']) {
      state.daily[date] = {};
      const perDay = date === '2026-12-21' ? 434 : 400;
      for (let i = 0; i < perDay; i += 1) {
        const pkg = `web:site-${String(i).padStart(4, '0')}.hoc-tap.edu.vn`;
        state.daily[date][pkg] = {
          package_name: pkg,
          app_name: `Trang Học Tập Số ${i} — Tiếng Việt`,
          foreground_seconds: 60 + (i % 3600),
          launch_count: 1 + (i % 5),
        };
        count += 1;
      }
    }
    assert.equal(count, 1234);

    const payloads = buildUsagePayloads(state, {
      now,
      agentVersion: AGENT_VERSION,
      osVersion: 'Windows · Google Chrome 131',
    });

    assert.ok(payloads.length >= 3, `Expected multiple byte-safe batches, got ${payloads.length}`);

    let totalOut = 0;
    for (const payload of payloads) {
      assert.ok(payload.snapshots.length >= 1 && payload.snapshots.length <= MAX_SNAPSHOTS_PER_BATCH);
      const serializedBytes = utf8ByteLength(JSON.stringify(payload));
      assert.ok(
        serializedBytes <= MAX_PAYLOAD_BYTES,
        `Batch exceeded 48 KiB byte limit: ${serializedBytes} bytes`
      );
      assert.equal(
        validateUsageBody(payload),
        true,
        `AJV schema mismatch: ${JSON.stringify(validateUsageBody.errors)}`
      );

      // Verify deterministic (date ASC, package_name ASC) sorting inside every batch
      for (let i = 1; i < payload.snapshots.length; i += 1) {
        const prev = payload.snapshots[i - 1];
        const curr = payload.snapshots[i];
        const ordered =
          prev.date < curr.date ||
          (prev.date === curr.date && prev.package_name <= curr.package_name);
        assert.equal(ordered, true, 'Snapshots must be deterministically sorted');
      }

      // Verify KidsGuard's real service-layer validator accepts every batch
      const normalized = validateAndNormalizeUsageIngestion(payload, {
        timeZone: 'Asia/Ho_Chi_Minh',
        now,
      });
      assert.equal(normalized.snapshots.length, payload.snapshots.length);
      totalOut += payload.snapshots.length;
    }

    assert.equal(totalOut, 1234);

    // Empty state emits 1 valid heartbeat payload
    const heartbeat = buildUsagePayloads(createEmptyTrackerState(), { now });
    assert.equal(heartbeat.length, 1);
    assert.deepEqual(heartbeat[0].snapshots, []);
    assert.equal(validateUsageBody(heartbeat[0]), true);
  });

  it('detects Chrome, Edge, Brave, and Cốc Cốc across OSes within server schema length limits', () => {
    const chromeWin = detectBrowserInfo(
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
    );
    assert.equal(chromeWin.browserName, 'Google Chrome');
    assert.equal(chromeWin.osName, 'Windows');
    assert.equal(chromeWin.osVersion, 'Windows · Google Chrome 131');
    assert.equal(chromeWin.defaultDeviceName, 'Google Chrome trên Windows');

    const edgeMac = detectBrowserInfo(
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.2903.51'
    );
    assert.equal(edgeMac.browserName, 'Microsoft Edge');
    assert.equal(edgeMac.osName, 'macOS');
    assert.ok(edgeMac.osVersion.length <= 60);

    const braveLinux = detectBrowserInfo(
      'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36',
      null,
      true
    );
    assert.equal(braveLinux.browserName, 'Brave');
    assert.equal(braveLinux.osName, 'Linux');

    const cocCocWin = detectBrowserInfo(
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 coc_coc_browser/122.0.123 Safari/537.36'
    );
    assert.equal(cocCocWin.browserName, 'Cốc Cốc');
    assert.equal(cocCocWin.osVersion, 'Windows · Cốc Cốc 122');

    // Summary and Vietnamese duration formatting
    assert.equal(formatDurationVi(0), '0 giây');
    assert.equal(formatDurationVi(45), '45 giây');
    assert.equal(formatDurationVi(120), '2 phút');
    assert.equal(formatDurationVi(3600), '1 giờ');
    assert.equal(formatDurationVi(5100), '1 giờ 25 phút');

    const st = createEmptyTrackerState();
    const t0 = Date.parse('2026-12-21T08:00:00+07:00');
    recordElapsedSegment(st, {
      url: 'https://www.youtube.com/watch?v=a',
      startMs: t0,
      endMs: t0 + 900_000,
      timeZone: 'Asia/Ho_Chi_Minh',
    });
    recordElapsedSegment(st, {
      url: 'https://docs.google.com/document/d/1',
      startMs: t0 + 900_000,
      endMs: t0 + 1_200_000,
      timeZone: 'Asia/Ho_Chi_Minh',
    });
    const summary = getTodaySummary(st, { now: t0 + 1_200_000, timeZone: 'Asia/Ho_Chi_Minh' });
    assert.equal(summary.date, '2026-12-21');
    assert.equal(summary.totalSeconds, 1200);
    assert.equal(summary.sites[0].appName, 'YouTube');
    assert.equal(summary.sites[0].sharePercent, 75);
    assert.equal(summary.sites[1].appName, 'Google Docs');
  });
});

describe('browser-extension end-to-end HTTP pairing + usage sync round-trip & MV3 background flow', () => {
  it('completes full pairing, multi-batch sync, 403 CHILD_PAUSED preservation, and 401 revocation over HTTP', async () => {
    const mockServer = await startMockKidsGuardServer();
    try {
      // 1. Pair browser device (platform: 'web')
      const paired = await pairBrowserDevice({
        apiBase: `${mockServer.baseUrl}/`,
        pairCode: 'abcd 2345',
        deviceName: 'Google Chrome trên Windows',
        osVersion: 'Windows · Google Chrome 131',
        agentVersion: AGENT_VERSION,
      });

      assert.equal(paired.apiBase, mockServer.baseUrl);
      assert.equal(paired.device.id, '99');
      assert.equal(paired.device.platform, 'web');
      assert.equal(paired.agentToken, mockServer.state.issuedToken);
      assert.equal(mockServer.state.pairRequests.length, 1);
      assert.equal(mockServer.state.pairRequests[0].body.platform, 'web');

      // 2. Build realistic multi-domain + >500 snapshot state (exceeding 64 KiB if unchunked)
      const trackerState = createEmptyTrackerState();
      const now = new Date('2026-12-21T03:00:00.000Z');
      const start = Date.parse('2026-12-20T23:50:00+07:00');
      recordElapsedSegment(trackerState, {
        url: 'https://www.youtube.com/watch?v=real',
        startMs: start,
        endMs: start + 25 * 60_000,
        timeZone: 'Asia/Ho_Chi_Minh',
        ignoreOrigin: mockServer.baseUrl,
      });
      // Ignored KidsGuard origin must never appear
      recordElapsedSegment(trackerState, {
        url: `${mockServer.baseUrl}/overview`,
        startMs: start + 25 * 60_000,
        endMs: start + 35 * 60_000,
        timeZone: 'Asia/Ho_Chi_Minh',
        ignoreOrigin: mockServer.baseUrl,
      });
      // Add 520 extra sites so multi-batch byte-aware chunking runs over real HTTP
      for (let i = 0; i < 520; i += 1) {
        const pkg = `web:extra-${String(i).padStart(4, '0')}.example.edu.vn`;
        trackerState.daily['2026-12-21'][pkg] = {
          package_name: pkg,
          app_name: `Website Học Tập ${i}`,
          foreground_seconds: 120,
          launch_count: 1,
        };
      }

      const syncRes = await syncUsageWithServer({
        apiBase: paired.apiBase,
        agentToken: paired.agentToken,
        state: trackerState,
        now,
        osVersion: 'Windows · Google Chrome 131',
      });

      assert.ok(syncRes.batches >= 2);
      assert.equal(syncRes.accepted, 522); // 1 Dec 20 YouTube + 1 Dec 21 YouTube + 520 extra
      assert.equal(syncRes.sourceSwitched, true);
      assert.equal(mockServer.state.usageRequests.length, syncRes.batches);
      for (const reqLog of mockServer.state.usageRequests) {
        assert.ok(reqLog.rawBytes <= MAX_PAYLOAD_BYTES);
      }

      // 3. Paused child returns 403 CHILD_PAUSED -> paused: true, revoked: false (keep token!)
      mockServer.state.childPaused = true;
      await assert.rejects(
        () =>
          syncUsageWithServer({
            apiBase: paired.apiBase,
            agentToken: paired.agentToken,
            state: trackerState,
            now,
          }),
        (err) => {
          assert.equal(err.statusCode, 403);
          assert.equal(err.apiCode, 'CHILD_PAUSED');
          assert.equal(err.paused, true);
          assert.equal(err.revoked, false);
          return true;
        }
      );

      // 4. Revoked token returns 401 INVALID_AGENT_TOKEN -> revoked: true
      mockServer.state.childPaused = false;
      mockServer.state.tokenRevoked = true;
      await assert.rejects(
        () =>
          syncUsageWithServer({
            apiBase: paired.apiBase,
            agentToken: paired.agentToken,
            state: trackerState,
            now,
          }),
        (err) => {
          assert.equal(err.statusCode, 401);
          assert.equal(err.apiCode, 'INVALID_AGENT_TOKEN');
          assert.equal(err.revoked, true);
          return true;
        }
      );
    } finally {
      await mockServer.close();
    }
  });

  it('exercises background.js MV3 listeners, pairing, idle pause, 403 preservation, 401 token wipe, and unpair', async () => {
    const mockServer = await startMockKidsGuardServer();
    const store = {};
    const alarms = new Map();
    const listeners = {
      onInstalled: [],
      onStartup: [],
      onActivated: [],
      onUpdated: [],
      onRemoved: [],
      onFocusChanged: [],
      onIdleChanged: [],
      onAlarm: [],
      onMessage: [],
    };
    let badgeText = '';
    let idleInterval = null;
    const activeTab = { id: 101, windowId: 1, active: true, url: 'https://www.youtube.com/watch?v=1' };

    const prevChrome = globalThis.chrome;
    globalThis.chrome = {
      storage: {
        local: {
          async get(keys) {
            const out = {};
            for (const k of keys) {
              if (Object.prototype.hasOwnProperty.call(store, k)) {
                out[k] = structuredClone(store[k]);
              }
            }
            return out;
          },
          async set(patch) {
            for (const [k, v] of Object.entries(patch)) {
              store[k] = structuredClone(v);
            }
          },
        },
      },
      alarms: {
        async create(name, info) {
          alarms.set(name, info);
        },
        async clear(name) {
          return alarms.delete(name);
        },
        onAlarm: { addListener: (fn) => listeners.onAlarm.push(fn) },
      },
      idle: {
        setDetectionInterval: (sec) => {
          idleInterval = sec;
        },
        onStateChanged: { addListener: (fn) => listeners.onIdleChanged.push(fn) },
      },
      action: {
        async setBadgeText({ text }) {
          badgeText = text;
        },
        async setBadgeBackgroundColor() {},
      },
      windows: {
        WINDOW_ID_NONE: -1,
        async getLastFocused() {
          return { id: 1, focused: true };
        },
        async get(id) {
          return { id, focused: true };
        },
        onFocusChanged: { addListener: (fn) => listeners.onFocusChanged.push(fn) },
      },
      tabs: {
        async query() {
          return [activeTab];
        },
        async get() {
          return activeTab;
        },
        onActivated: { addListener: (fn) => listeners.onActivated.push(fn) },
        onUpdated: { addListener: (fn) => listeners.onUpdated.push(fn) },
        onRemoved: { addListener: (fn) => listeners.onRemoved.push(fn) },
      },
      runtime: {
        onInstalled: { addListener: (fn) => listeners.onInstalled.push(fn) },
        onStartup: { addListener: (fn) => listeners.onStartup.push(fn) },
        onMessage: { addListener: (fn) => listeners.onMessage.push(fn) },
      },
    };

    const sendMsg = (type, payload) =>
      new Promise((resolve) => {
        const ret = listeners.onMessage[0]({ type, payload }, {}, resolve);
        assert.equal(ret, true, 'onMessage listener must return true for async sendResponse');
      });

    try {
      const bgUrl = `${pathToFileURL(path.join(EXT_DIR, 'background.js')).href}?test=${Date.now()}`;
      await import(bgUrl);

      assert.equal(idleInterval, 60);
      assert.equal(listeners.onMessage.length, 1);
      assert.equal(listeners.onActivated.length, 1);
      assert.equal(listeners.onUpdated.length, 1);
      assert.equal(listeners.onFocusChanged.length, 1);
      assert.equal(listeners.onIdleChanged.length, 1);
      assert.equal(listeners.onAlarm.length, 1);

      // Pair via runtime message
      const pairReply = await sendMsg('PAIR_DEVICE', {
        apiBase: mockServer.baseUrl,
        deviceName: 'Chrome Test',
        pairCode: 'ABCD-2345',
      });
      assert.equal(pairReply.ok, true);
      assert.equal(pairReply.status.config.status, 'paired');
      assert.equal(pairReply.status.config.hasToken, true);
      // Security: raw agentToken must NEVER be leaked to popup status payload
      assert.equal('agentToken' in pairReply.status.config, false);
      assert.equal(alarms.has('kg-sync'), true);
      assert.equal(alarms.get('kg-sync').periodInMinutes, 5);
      assert.equal(alarms.has('kg-flush'), true);

      // Backdate active.startedAt by 90s and simulate idle -> flushes 90s of YouTube and pauses
      store.kg_active.startedAt = Date.now() - 90_000;
      listeners.onIdleChanged[0]('idle');
      const afterIdle = await sendMsg('GET_STATUS');
      assert.equal(afterIdle.ok, true);
      assert.ok(afterIdle.status.today.totalSeconds >= 89);
      assert.equal(afterIdle.status.active.tracking, false);
      assert.equal(afterIdle.status.active.idleState, 'idle');

      // 403 CHILD_PAUSED preserves token and keeps paired status + kg-sync alarm
      mockServer.state.childPaused = true;
      const pausedSync = await sendMsg('SYNC_NOW');
      assert.equal(pausedSync.ok, false);
      assert.equal(pausedSync.paused, true);
      assert.equal(pausedSync.status.config.status, 'paired');
      assert.equal(pausedSync.status.config.hasToken, true);
      assert.equal(store.kg_config.agentToken, mockServer.state.issuedToken);
      assert.equal(alarms.has('kg-sync'), true);

      // 401 INVALID_AGENT_TOKEN wipes token, marks revoked, clears kg-sync alarm, sets '!' badge
      mockServer.state.childPaused = false;
      mockServer.state.tokenRevoked = true;
      const revokedSync = await sendMsg('SYNC_NOW');
      assert.equal(revokedSync.ok, false);
      assert.equal(revokedSync.revoked, true);
      assert.equal(revokedSync.status.config.status, 'revoked');
      assert.equal(revokedSync.status.config.hasToken, false);
      assert.equal(store.kg_config.agentToken, null);
      assert.equal(alarms.has('kg-sync'), false);
      assert.equal(badgeText, '!');

      // Re-pair then explicit UNPAIR clears state cleanly
      mockServer.state.tokenRevoked = false;
      await sendMsg('PAIR_DEVICE', {
        apiBase: mockServer.baseUrl,
        deviceName: 'Chrome Test',
        pairCode: 'ABCD-2345',
      });
      assert.equal(badgeText, '');
      const unpairReply = await sendMsg('UNPAIR');
      assert.equal(unpairReply.ok, true);
      assert.equal(unpairReply.status.config.status, 'unpaired');
      assert.equal(unpairReply.status.config.hasToken, false);
      assert.equal(store.kg_config.agentToken, null);
      assert.equal(alarms.has('kg-sync'), false);
    } finally {
      globalThis.chrome = prevChrome;
      await mockServer.close();
    }
  });
});
