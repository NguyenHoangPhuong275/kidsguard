import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

import {
  crc32,
  isJunkEntry,
  parseZipBuffer,
} from '../../scripts/package-extension.mjs';
import {
  BANNED_PARENT_JARGON,
  runStaticGates,
} from '../../scripts/verify-static-gates.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '../..');
const GATES_SCRIPT = path.join(REPO_ROOT, 'scripts', 'verify-static-gates.mjs');
const PACKAGE_SCRIPT = path.join(REPO_ROOT, 'scripts', 'package-extension.mjs');
const EXT_DIR = path.join(REPO_ROOT, 'extensions', 'browser-tracker');
const WORKFLOWS_DIR = path.join(REPO_ROOT, '.github', 'workflows');

const EXPECTED_GATE_IDS = [
  'backend.no-prehandler-guards',
  'backend.no-bridge-shell-exec',
  'frontend.no-native-select',
  'frontend.kds-tokens-live',
  'frontend.guarded-hover-rules',
  'frontend.font-weight-ceiling',
  'frontend.integer-px-font-sizes',
  'frontend.no-css-at-import',
  'frontend.no-100vw',
  'frontend.no-600px-breakpoints',
  'frontend.no-svg-height-auto',
  'frontend.forms-require-novalidate',
  'frontend.no-banned-jargon',
  'extension.mv3-manifest-and-icons',
  'extension.mv3-csp-and-xss-hygiene',
];

/**
 * Lightweight strict YAML structural validator & extractor for GitHub Actions workflows.
 * Verifies indentation hygiene (no tabs, consistent nesting) and extracts top-level keys,
 * job blocks, `uses:` actions, and `run:` script bodies accurately (including block scalars).
 */
function parseWorkflowYaml(raw, fileName) {
  const lines = raw.split(/\r?\n/);
  const topKeys = new Map();
  const jobs = new Map();
  const usesList = [];
  const runBlocks = [];

  let i = 0;
  let inJobs = false;
  let currentJob = null;

  while (i < lines.length) {
    const line = lines[i];
    const lineNo = i + 1;

    // Skip blank lines and comment-only lines
    if (/^\s*$/.test(line) || /^\s*#/.test(line)) {
      i += 1;
      continue;
    }

    assert.equal(
      /^\t|^\s+\t/.test(line),
      false,
      `${fileName}:${lineNo} must not use tabs for YAML indentation`
    );

    const indent = /^ */.exec(line)[0].length;
    const trimmed = line.slice(indent);

    // Track top-level keys
    if (indent === 0) {
      const m = /^([A-Za-z0-9_-]+)\s*:(.*)$/.exec(trimmed);
      assert.ok(m, `${fileName}:${lineNo} invalid top-level YAML mapping: "${trimmed}"`);
      topKeys.set(m[1], m[2].trim());
      inJobs = m[1] === 'jobs';
      currentJob = null;
      i += 1;
      continue;
    }

    // Track jobs (indent === 2 under `jobs:`)
    if (inJobs && indent === 2) {
      const m = /^([A-Za-z0-9_-]+)\s*:(.*)$/.exec(trimmed);
      assert.ok(m, `${fileName}:${lineNo} invalid job key: "${trimmed}"`);
      currentJob = {
        name: m[1],
        startLine: lineNo,
        lines: [],
        hasPermissions: false,
        permissionsValue: [],
      };
      jobs.set(m[1], currentJob);
      i += 1;
      continue;
    }

    if (currentJob) {
      currentJob.lines.push({ lineNo, indent, text: trimmed, raw: line });
      if (indent === 4 && /^permissions\s*:/.test(trimmed)) {
        currentJob.hasPermissions = true;
      }
    }

    // Capture `uses:` references
    const usesMatch = /^(?:-\s+)?uses\s*:\s*([^\s#]+)/.exec(trimmed);
    if (usesMatch) {
      usesList.push({
        lineNo,
        job: currentJob?.name || null,
        action: usesMatch[1].replace(/^['"]|['"]$/g, ''),
      });
    }

    // Capture `run:` inline or block scalar (`|`, `|-`, `>`, `>-`)
    const runMatch = /^(?:-\s+)?run\s*:\s*(.*)$/.exec(trimmed);
    if (runMatch) {
      const rhs = runMatch[1].trim();
      const baseIndent = trimmed.startsWith('- ') ? indent + 2 : indent;
      if (/^[|>][+-]?$/.test(rhs)) {
        const blockLines = [];
        const startLine = lineNo;
        i += 1;
        while (i < lines.length) {
          const bLine = lines[i];
          if (/^\s*$/.test(bLine)) {
            blockLines.push('');
            i += 1;
            continue;
          }
          const bIndent = /^ */.exec(bLine)[0].length;
          if (bIndent <= baseIndent) break;
          blockLines.push(bLine.slice(bIndent));
          i += 1;
        }
        runBlocks.push({
          lineNo: startLine,
          job: currentJob?.name || null,
          script: blockLines.join('\n'),
        });
        continue;
      } else {
        runBlocks.push({
          lineNo,
          job: currentJob?.name || null,
          script: rhs,
        });
      }
    }

    // Skip non-run block scalars so embedded JS/YAML lines aren't misread as YAML keys
    const anyBlockScalar = /^[A-Za-z0-9_-]+\s*:\s*[|>][+-]?\s*$/.exec(trimmed);
    if (anyBlockScalar) {
      const baseIndent = indent;
      i += 1;
      while (i < lines.length) {
        const bLine = lines[i];
        if (/^\s*$/.test(bLine)) {
          i += 1;
          continue;
        }
        const bIndent = /^ */.exec(bLine)[0].length;
        if (bIndent <= baseIndent) break;
        i += 1;
      }
      continue;
    }

    // Basic YAML key or list-item syntax sanity check
    assert.equal(
      /^(?:-\s|$|[A-Za-z0-9_.'"-]+\s*:)/.test(trimmed),
      true,
      `${fileName}:${lineNo} unexpected YAML line: "${trimmed}"`
    );

    i += 1;
  }

  return { topKeys, jobs, usesList, runBlocks };
}

describe('scripts/verify-static-gates.mjs — live & negative verification', () => {
  it('passes syntax checks on both CI scripts', () => {
    execFileSync(process.execPath, ['--check', GATES_SCRIPT], { stdio: 'pipe' });
    execFileSync(process.execPath, ['--check', PACKAGE_SCRIPT], { stdio: 'pipe' });
  });

  it('executes verify-static-gates.mjs --json live against KidsGuard repo with 0 violations', () => {
    const stdout = execFileSync(process.execPath, [GATES_SCRIPT, '--json'], {
      cwd: REPO_ROOT,
      encoding: 'utf8',
    });
    const report = JSON.parse(stdout);

    assert.equal(report.ok, true, `Static gates failed: ${JSON.stringify(report.gates.filter((g) => !g.ok), null, 2)}`);
    assert.equal(report.summary.totalGates, EXPECTED_GATE_IDS.length);
    assert.equal(report.summary.passedGates, EXPECTED_GATE_IDS.length);
    assert.equal(report.summary.failedGates, 0);
    assert.equal(report.summary.totalViolations, 0);

    const gateIds = report.gates.map((g) => g.id);
    assert.deepEqual(gateIds, EXPECTED_GATE_IDS);

    const tokenGate = report.gates.find((g) => g.id === 'frontend.kds-tokens-live');
    assert.equal(tokenGate.stats.unusedCount, 0);
    assert.equal(tokenGate.stats.undefinedCount, 0);
    assert.ok(tokenGate.stats.definedTokens >= 100);
  });

  it('detects every forbidden security, CSS, UX, jargon, and MV3 violation in a synthetic fixture repo', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kg-gates-neg-'));
    try {
      const write = (rel, content) => {
        const abs = path.join(tmpDir, rel);
        fs.mkdirSync(path.dirname(abs), { recursive: true });
        fs.writeFileSync(abs, content, typeof content === 'string' ? 'utf8' : undefined);
      };

      // 1. Backend violations
      write(
        'server/src/routes/bad.js',
        'export function reg(app) { app.get("/api/x", { preHandler: guard }, () => {}); }\n'
      );
      write(
        'server/src/scripts/bad-bridge.js',
        [
          "import { execSync } from 'node:child_process';",
          "const re = /abc/.exec('abc');", // allowed RegExp.exec
          "execSync('echo bad', { shell: true });",
        ].join('\n')
      );

      // 2. Frontend violations
      write(
        'client/src/styles/tokens.css',
        ':root {\n  --kds-used: #fff;\n  --kds-unused: #000;\n}\n'
      );
      write(
        'client/src/styles/fonts.css',
        '@font-face { font-family: "Test"; font-weight: 700; }\n'
      );
      write(
        'client/src/styles/bad.css',
        [
          '@import "./other.css";',
          '.box { color: var(--kds-used); background: var(--kds-missing); width: 100vw; font-weight: 700; font-size: 13.5px; }',
          '.box:hover { opacity: 0.9; }',
          '@media (max-width: 600px) { .box { display: block; } }',
        ].join('\n')
      );
      write(
        'client/src/pages/BadPage.jsx',
        [
          'export function BadPage() {',
          '  return (',
          '    <div>',
          '      <select><option>One</option></select>',
          '      <svg width="16" height="auto"></svg>',
          '      <form onSubmit={(e) => e.preventDefault()}><input placeholder="target_package" /></form>',
          '      <p>Coming in Phase 2 dashboard via POST /api/usage with HMAC</p>',
          '    </div>',
          '  );',
          '}',
        ].join('\n')
      );

      // 3. Extension MV3 violations
      write(
        'extensions/browser-tracker/manifest.json',
        JSON.stringify({
          manifest_version: 2,
          name: 'Bad Ext',
          version: '1.0.0',
          background: { service_worker: 'background.js' },
          action: {
            default_popup: 'popup.html',
            default_icon: { 16: 'icons/icon-16.png' },
          },
          icons: { 16: 'icons/icon-16.png' },
        })
      );
      write('extensions/browser-tracker/icons/icon-16.png', Buffer.from('not-a-real-png'));
      write(
        'extensions/browser-tracker/popup.html',
        '<!doctype html><button onclick="bad()">x</button><script>alert(1)</script>'
      );
      write('extensions/browser-tracker/popup.js', 'document.body.innerHTML = "<b>x</b>";\n');
      write('extensions/browser-tracker/background.js', 'const fn = new Function("return 1");\n');
      write('extensions/browser-tracker/lib/tracker.js', 'export const ok = true;\n');

      const report = runStaticGates({ repoRoot: tmpDir });
      assert.equal(report.ok, false);
      assert.equal(report.summary.failedGates, EXPECTED_GATE_IDS.length);

      for (const gate of report.gates) {
        assert.equal(gate.ok, false, `Expected gate ${gate.id} to fail on negative fixture`);
        assert.ok(gate.violations.length >= 1, `Expected >= 1 violation for ${gate.id}`);
      }

      // Ensure RegExp.exec was NOT falsely flagged while execSync and shell: true WERE flagged
      const bridgeGate = report.gates.find((g) => g.id === 'backend.no-bridge-shell-exec');
      assert.equal(
        bridgeGate.violations.some((v) => v.line === 2),
        false,
        'RegExp.prototype.exec() should not trigger shell-exec violation'
      );

      // Verify CLI exits non-zero on failing repo
      let exitCode = 0;
      try {
        execFileSync(process.execPath, [GATES_SCRIPT, '--root', tmpDir, '--json'], {
          stdio: 'pipe',
          encoding: 'utf8',
        });
      } catch (err) {
        exitCode = err.status;
      }
      assert.equal(exitCode, 1);

      // Ensure all 20 documented banned jargon terms are configured
      assert.equal(BANNED_PARENT_JARGON.length, 20);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});

describe('scripts/package-extension.mjs — deterministic PKZIP packaging & extraction', () => {
  it('excludes OS/editor junk entries and keeps valid extension paths', () => {
    assert.equal(isJunkEntry('.DS_Store'), true);
    assert.equal(isJunkEntry('icons/.DS_Store'), true);
    assert.equal(isJunkEntry('Thumbs.db'), true);
    assert.equal(isJunkEntry('__MACOSX/manifest.json'), true);
    assert.equal(isJunkEntry('popup.js.swp'), true);
    assert.equal(isJunkEntry('popup.js~'), true);
    assert.equal(isJunkEntry('.git/HEAD'), true);
    assert.equal(isJunkEntry('manifest.json'), false);
    assert.equal(isJunkEntry('lib/tracker.js'), false);
    assert.equal(isJunkEntry('icons/icon-128.png'), false);
  });

  it('packages extensions/browser-tracker deterministically with valid PKZIP structure, CRC-32, SHA-256, and clean extraction', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kg-ext-pkg-'));
    try {
      const zipPath1 = path.join(tmpDir, 'tracker-1.zip');
      const zipPath2 = path.join(tmpDir, 'tracker-2.zip');

      const out1 = execFileSync(
        process.execPath,
        [PACKAGE_SCRIPT, '--out', zipPath1, '--json'],
        { cwd: REPO_ROOT, encoding: 'utf8' }
      );
      const out2 = execFileSync(
        process.execPath,
        [PACKAGE_SCRIPT, '--out', zipPath2, '--json'],
        { cwd: REPO_ROOT, encoding: 'utf8' }
      );

      const meta1 = JSON.parse(out1);
      const meta2 = JSON.parse(out2);

      assert.equal(fs.existsSync(zipPath1), true);
      assert.equal(fs.existsSync(`${zipPath1}.sha256`), true);
      assert.equal(meta1.version, '1.0.0');
      assert.ok(meta1.fileCount >= 9);
      assert.match(meta1.sha256, /^[0-9a-f]{64}$/);

      // Deterministic across repeated runs (byte-for-byte identical ZIP & SHA-256)
      const buf1 = fs.readFileSync(zipPath1);
      const buf2 = fs.readFileSync(zipPath2);
      assert.equal(meta1.sha256, meta2.sha256);
      assert.equal(buf1.equals(buf2), true, 'Packaged ZIP must be deterministic byte-for-byte');
      assert.equal(buf1.length, meta1.bytes);

      // Verify .sha256 checksum file format and digest
      const actualSha = crypto.createHash('sha256').update(buf1).digest('hex');
      assert.equal(actualSha, meta1.sha256);
      const shaFileContent = fs.readFileSync(`${zipPath1}.sha256`, 'utf8');
      assert.equal(shaFileContent, `${actualSha}  tracker-1.zip\n`);

      // Full PKZIP structure, sorted POSIX paths, decompression & CRC-32 verification
      const entries = parseZipBuffer(buf1);
      assert.equal(entries.length, meta1.fileCount);

      const names = entries.map((e) => e.name);
      const sortedNames = [...names].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
      assert.deepEqual(names, sortedNames, 'ZIP entries must be sorted deterministically');

      for (const required of [
        'manifest.json',
        'background.js',
        'popup.html',
        'popup.js',
        'popup.css',
        'lib/tracker.js',
        'icons/icon-16.png',
        'icons/icon-48.png',
        'icons/icon-128.png',
      ]) {
        assert.equal(names.includes(required), true, `ZIP missing required file: ${required}`);
      }

      for (const entry of entries) {
        assert.equal(entry.name.includes('\\'), false, `Backslash in ZIP path: ${entry.name}`);
        assert.equal(isJunkEntry(entry.name), false, `Junk file leaked into ZIP: ${entry.name}`);
        const diskBytes = fs.readFileSync(path.join(EXT_DIR, entry.name));
        assert.equal(entry.data.equals(diskBytes), true, `Content mismatch for ${entry.name}`);
        assert.equal(entry.crc32, crc32(diskBytes));
      }

      // Platform-native extraction verification (PowerShell Expand-Archive on Windows)
      if (process.platform === 'win32') {
        const unpackDir = path.join(tmpDir, 'unpacked');
        execFileSync(
          'powershell.exe',
          [
            '-NoProfile',
            '-NonInteractive',
            '-Command',
            `Expand-Archive -LiteralPath '${zipPath1.replace(/'/g, "''")}' -DestinationPath '${unpackDir.replace(/'/g, "''")}' -Force`,
          ],
          { stdio: 'pipe' }
        );
        for (const entry of entries) {
          const extractedPath = path.join(unpackDir, ...entry.name.split('/'));
          assert.equal(fs.existsSync(extractedPath), true, `Expand-Archive missed ${entry.name}`);
          assert.equal(
            fs.readFileSync(extractedPath).equals(entry.data),
            true,
            `Expand-Archive corrupted ${entry.name}`
          );
        }
      }
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});

describe('.github/workflows/*.yml — YAML validity, least-privilege & CI wiring audit', () => {
  const workflowFiles = ['ci.yml', 'release-extension.yml', 'security-audit.yml'];

  it('has valid YAML structure, explicit least-privilege permissions, concurrency, pinned actions, and zero script injection across all 3 workflows', () => {
    for (const fileName of workflowFiles) {
      const fullPath = path.join(WORKFLOWS_DIR, fileName);
      assert.equal(fs.existsSync(fullPath), true, `Missing workflow: ${fileName}`);
      const raw = fs.readFileSync(fullPath, 'utf8');
      const parsed = parseWorkflowYaml(raw, fileName);

      // Required top-level keys
      for (const key of ['name', 'on', 'permissions', 'concurrency', 'jobs']) {
        assert.equal(parsed.topKeys.has(key), true, `${fileName} missing top-level "${key}:"`);
      }

      // Top-level permissions must be read-only (never write-all or top-level contents: write)
      assert.equal(/\bwrite-all\b/.test(raw), false, `${fileName} uses forbidden write-all permissions`);
      assert.match(raw, /^permissions:\r?\n  contents:\s*read\b/m, `${fileName} must set top-level contents: read`);

      // Concurrency cancel-in-progress
      assert.match(raw, /^concurrency:\r?\n  group:/m, `${fileName} must configure concurrency.group`);
      assert.match(raw, /cancel-in-progress:\s*true/, `${fileName} must set cancel-in-progress: true`);

      // Forbidden dangerous trigger
      assert.equal(/\bpull_request_target\b/.test(raw), false, `${fileName} must not use pull_request_target`);

      // Every action reference must be pinned (tag @v* or 40-hex SHA; never @main/@master/@latest)
      assert.ok(parsed.usesList.length >= 2, `${fileName} should use pinned GitHub Actions`);
      for (const ref of parsed.usesList) {
        assert.match(
          ref.action,
          /^[^@\s]+@(?:v\d+(?:\.\d+)*|[0-9a-f]{40})$/,
          `${fileName}:${ref.lineNo} action must be version/SHA pinned: ${ref.action}`
        );
      }

      // Zero untrusted GitHub expression interpolation inside shell run: blocks
      for (const block of parsed.runBlocks) {
        assert.equal(
          /\$\{\{\s*(?:github\.event\.|inputs\.|github\.head_ref|github\.ref_name)/.test(block.script),
          false,
          `${fileName}:${block.lineNo} must not interpolate GitHub event/input expressions directly in run: (use env:)`
        );
      }

      // Node.js 22 configured
      assert.match(raw, /node-version:\s*['"]?22['"]?/, `${fileName} must configure Node.js 22`);
    }
  });

  it('wires all required CI jobs, PG16 service, MVP.md PR guard, static gates, extension packaging & Docker builds in ci.yml', () => {
    const raw = fs.readFileSync(path.join(WORKFLOWS_DIR, 'ci.yml'), 'utf8');
    const parsed = parseWorkflowYaml(raw, 'ci.yml');

    assert.deepEqual([...parsed.jobs.keys()], [
      'static-gates',
      'backend-pg16',
      'frontend',
      'extension-package',
      'docker-build',
    ]);

    // No job in ci.yml should escalate to write permissions
    assert.equal(/contents:\s*write/.test(raw), false, 'ci.yml must never request contents: write');

    // Triggers
    assert.match(raw, /\bpush:/);
    assert.match(raw, /\bpull_request:/);
    assert.match(raw, /\bworkflow_dispatch:/);

    // static-gates job: verify-static-gates.mjs + MVP.md guard
    assert.match(raw, /node scripts\/verify-static-gates\.mjs/);
    assert.match(raw, /git diff --name-only/);
    assert.match(raw, /MVP\.md/);

    // backend-pg16 job: postgres:16-alpine service with healthcheck, npm cache, check, migrate, TEST_DATABASE_URL
    assert.match(raw, /image:\s*postgres:16-alpine/);
    assert.match(raw, /pg_isready/);
    assert.match(raw, /cache-dependency-path:\s*server\/package-lock\.json/);
    assert.match(raw, /npm run check/);
    assert.match(raw, /npm run migrate/);
    assert.match(raw, /TEST_DATABASE_URL:/);

    // frontend job: npm cache, test, build, manifest.webmanifest, 7 woff2 files
    assert.match(raw, /cache-dependency-path:\s*client\/package-lock\.json/);
    assert.match(raw, /npm test/);
    assert.match(raw, /npm run build/);
    assert.match(raw, /client\/dist\/manifest\.webmanifest/);
    assert.match(raw, /\.woff2/);

    // extension-package job: package-extension.mjs, unzip -t, upload-artifact
    assert.match(raw, /node scripts\/package-extension\.mjs/);
    assert.match(raw, /unzip -t/);
    assert.match(raw, /name:\s*kidsguard-browser-tracker\b/);

    // docker-build job: docker compose config + build-push-action push: false for server & client
    assert.match(raw, /docker compose config/);
    assert.match(raw, /docker\/build-push-action@v\d+/);
    assert.match(raw, /file:\s*server\/Dockerfile/);
    assert.match(raw, /file:\s*client\/Dockerfile/);
    assert.match(raw, /push:\s*false/);
  });

  it('scopes contents: write strictly to the release job in release-extension.yml', () => {
    const raw = fs.readFileSync(path.join(WORKFLOWS_DIR, 'release-extension.yml'), 'utf8');
    const parsed = parseWorkflowYaml(raw, 'release-extension.yml');

    assert.deepEqual([...parsed.jobs.keys()], ['build-and-verify', 'release']);
    assert.equal(parsed.jobs.get('build-and-verify').hasPermissions, false);
    assert.equal(parsed.jobs.get('release').hasPermissions, true);

    const writeMatches = raw.match(/contents:\s*write/g) || [];
    assert.equal(writeMatches.length, 1, 'contents: write must appear ONLY on the release job');

    assert.match(raw, /tags:\r?\n\s*-\s*['"]v\*['"]/);
    assert.match(raw, /\bworkflow_dispatch:/);
    assert.match(raw, /\btag:/);
    assert.match(raw, /node scripts\/verify-static-gates\.mjs/);
    assert.match(raw, /browser-extension\.test\.js/);
    assert.match(raw, /node scripts\/package-extension\.mjs/);
    assert.match(raw, /gh release/);
  });

  it('configures weekly cron, server/client production npm audit & static gates in security-audit.yml', () => {
    const raw = fs.readFileSync(path.join(WORKFLOWS_DIR, 'security-audit.yml'), 'utf8');
    const parsed = parseWorkflowYaml(raw, 'security-audit.yml');

    assert.equal(/contents:\s*write/.test(raw), false);
    assert.match(raw, /cron:\s*['"]0 2 \* \* 1['"]/);
    assert.match(raw, /\bworkflow_dispatch:/);
    assert.match(raw, /node scripts\/verify-static-gates\.mjs/);
    assert.match(raw, /cache-dependency-path:\s*server\/package-lock\.json/);
    assert.match(raw, /cache-dependency-path:\s*client\/package-lock\.json/);

    const auditMatches = raw.match(/npm audit --omit=dev --audit-level=high/g) || [];
    assert.equal(auditMatches.length, 2, 'security-audit.yml must audit both server/ and client/');
    assert.ok(parsed.jobs.size >= 2);
  });
});
