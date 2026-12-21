import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';

import * as desktop from '../../server/src/scripts/desktop-bridge.js';
import * as ios from '../../server/src/scripts/ios-bridge.js';
import { loadTokenFile, saveTokenFile } from '../../server/src/scripts/lib/bridge-client.js';

async function startMockKidsGuardServer(handler) {
  const requests = [];
  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const rawBody = Buffer.concat(chunks).toString('utf8');
      let jsonBody = null;
      if (rawBody) {
        try {
          jsonBody = JSON.parse(rawBody);
        } catch {
          jsonBody = null;
        }
      }
      const entry = {
        method: req.method,
        url: req.url,
        headers: req.headers,
        rawBody,
        byteLength: Buffer.byteLength(rawBody, 'utf8'),
        body: jsonBody,
      };
      requests.push(entry);

      const outcome = handler(entry, requests);
      const status = outcome?.status ?? 200;
      const payload = outcome?.body ?? {};
      res.writeHead(status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(payload));
    });
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  return {
    baseUrl: `http://127.0.0.1:${port}`,
    requests,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

// ============================================================================
// Security Invariant Check (Zero Shell Interpolation)
// ============================================================================

describe('bridge security invariants (zero shell interpolation)', () => {
  it('desktop-bridge.js and ios-bridge.js use execFile only, never exec/execSync/shell:true', () => {
    const files = [
      path.resolve(desktop.REPO_ROOT, 'server/src/scripts/desktop-bridge.js'),
      path.resolve(desktop.REPO_ROOT, 'server/src/scripts/ios-bridge.js'),
    ];
    for (const filePath of files) {
      const src = fs.readFileSync(filePath, 'utf8');
      assert.equal(/\bexecSync\s*\(/.test(src), false, `${filePath} must not call execSync`);
      assert.equal(/(?<![A-Za-z0-9_.])exec\s*\(/.test(src), false, `${filePath} must not call exec`);
      assert.equal(/\bshell\s*:\s*true\b/.test(src), false, `${filePath} must not set shell: true`);
      const cpImport = src.match(/import\s*\{([^}]*)\}\s*from\s*'node:child_process'/);
      assert.ok(cpImport, `${filePath} should import from node:child_process`);
      assert.equal(cpImport[1].trim(), 'execFile', `${filePath} must only import execFile`);
    }
  });
});

// ============================================================================
// macOS Unit Tests
// ============================================================================

describe('desktop-bridge macOS parsers & collectors', () => {
  const fixedNow = new Date('2026-12-20T08:00:00.000Z'); // 15:00 in Asia/Ho_Chi_Minh

  it('parses sw_vers, sysctl hw.model, and formats device name / OS version', () => {
    const parsed = desktop.parseSwVersOutput(
      'ProductName:\t\tmacOS\nProductVersion:\t\t15.2\nBuildVersion:\t\t24C101\n'
    );
    assert.deepEqual(parsed, {
      productName: 'macOS',
      productVersion: '15.2',
      buildVersion: '24C101',
      osVersion: 'macOS 15.2',
    });

    assert.equal(desktop.formatMacOsVersion('macOS', '14.6.1'), 'macOS 14.6.1');
    assert.equal(desktop.formatMacOsVersion('', '15.1'), 'macOS 15.1');
    assert.equal(desktop.formatMacOsVersion('', ''), null);
    assert.equal(desktop.parseMacModel('MacBookAir10,1\n'), 'MacBookAir10,1');
    assert.equal(
      desktop.formatMacDeviceName('Minh-MacBook-Air.local', 'MacBookAir10,1'),
      'Minh-MacBook-Air (MacBookAir10,1)'
    );
    assert.equal(desktop.formatMacDeviceName('', 'iMac21,1'), 'iMac21,1');
  });

  it('parses pmset -g batt for MacBook charging/discharging/charged/AC-not-charging and returns null on iMac/Mac mini', () => {
    assert.deepEqual(
      desktop.parsePmsetBattery(
        "Now drawing from 'AC Power'\n -InternalBattery-0 (id=999)\t84%; charging; 0:45 remaining present: true\n"
      ),
      { battery_level: 84, is_charging: true }
    );

    assert.deepEqual(
      desktop.parsePmsetBattery(
        "Now drawing from 'Battery Power'\n -InternalBattery-0 (id=999)\t62%; discharging; 5:12 remaining present: true\n"
      ),
      { battery_level: 62, is_charging: false }
    );

    assert.deepEqual(
      desktop.parsePmsetBattery(
        "Now drawing from 'AC Power'\n -InternalBattery-0 (id=999)\t100%; charged; 0:00 remaining present: true\n"
      ),
      { battery_level: 100, is_charging: true }
    );

    assert.deepEqual(
      desktop.parsePmsetBattery(
        "Now drawing from 'AC Power'\n -InternalBattery-0 (id=999)\t80%; AC attached; not charging present: true\n"
      ),
      { battery_level: 80, is_charging: false }
    );

    // iMac / Mac mini without internal battery
    assert.deepEqual(desktop.parsePmsetBattery("Now drawing from 'AC Power'\n"), {
      battery_level: null,
      is_charging: null,
    });
    assert.deepEqual(desktop.parsePmsetBattery(''), { battery_level: null, is_charging: null });
  });

  it('maps curated macOS bundle IDs and filters macOS system daemons', () => {
    assert.equal(desktop.resolveMacAppName('com.apple.Safari'), 'Safari');
    assert.equal(desktop.resolveMacAppName('com.google.Chrome'), 'Google Chrome');
    assert.equal(desktop.resolveMacAppName('com.tinyspeck.slackmacgap'), 'Slack');
    assert.equal(desktop.resolveMacAppName('com.hnc.Discord'), 'Discord');
    assert.equal(desktop.resolveMacAppName('com.roblox.RobloxPlayer'), 'Roblox');
    assert.equal(desktop.resolveMacAppName('us.zoom.xos'), 'Zoom');
    assert.equal(desktop.resolveMacAppName('com.microsoft.VSCode'), 'VS Code');
    assert.equal(desktop.resolveMacAppName('com.example.StudyBuddy'), 'Study Buddy');

    assert.equal(desktop.isMacSystemBundle('com.apple.loginwindow'), true);
    assert.equal(desktop.isMacSystemBundle('com.apple.finder'), true);
    assert.equal(desktop.isMacSystemBundle('com.apple.dock'), true);
    assert.equal(desktop.isMacSystemBundle('com.apple.controlcenter'), true);
    assert.equal(desktop.isMacSystemBundle('com.google.Chrome.helper.renderer'), true);
    assert.equal(desktop.isMacSystemBundle('com.apple.Safari'), false);
    assert.equal(desktop.isMacSystemBundle('com.apple.Notes'), false);
    assert.equal(desktop.isMacSystemBundle('com.roblox.RobloxPlayer'), false);
  });

  it('parses osascript active app output including missing bundle ID and handles Accessibility permission error', async () => {
    assert.deepEqual(desktop.parseMacActiveApp('com.apple.Safari\tSafari\n'), {
      package_name: 'com.apple.Safari',
      app_name: 'Safari',
    });
    assert.deepEqual(desktop.parseMacActiveApp('missing value\tMy Study Tool\n'), {
      package_name: 'macos.app.my-study-tool',
      app_name: 'My Study Tool',
    });
    assert.deepEqual(desktop.parseMacActiveApp('\tNode.js\n'), {
      package_name: 'macos.app.node.js',
      app_name: 'Node.js',
    });

    const permDenied = await desktop.sampleMacActiveApp({
      execFileImpl: (_cmd, _args, _opts, cb) => {
        const err = new Error('osascript failed');
        cb(err, '', 'execution error: System Events got an error: osascript is not allowed assistive access. (-1719)');
      },
    });
    assert.equal(permDenied.app, null);
    assert.equal(permDenied.permissionDenied, true);
    assert.match(permDenied.error, /Accessibility/i);
  });

  it('parses macOS Screen Time knowledgeC.db JSON rows with Cocoa epoch, midnight split, clamping, and daemon filter', () => {
    const toCocoa = (iso) => Math.floor(Date.parse(iso) / 1000) - desktop.APPLE_COCOA_EPOCH_OFFSET_SECONDS;
    const rows = [
      // Same-day Safari sessions on 2026-12-20 (+07:00)
      {
        bundle_id: 'com.apple.Safari',
        start_date: toCocoa('2026-12-20T01:00:00Z'), // 08:00 +07
        end_date: toCocoa('2026-12-20T01:30:00Z'), // 08:30 +07 (1800s)
      },
      {
        ZVALUESTRING: 'com.apple.safari', // case-insensitive canonicalization
        ZSTARTDATE: toCocoa('2026-12-20T03:00:00Z'),
        ZENDDATE: toCocoa('2026-12-20T03:15:00Z'), // +900s => 2700s, 2 launches
      },
      // Midnight-spanning Roblox session: 2026-12-19 23:50+07 -> 2026-12-20 00:20+07
      {
        bundle_id: 'com.roblox.RobloxPlayer',
        start_date: toCocoa('2026-12-19T16:50:00Z'),
        end_date: toCocoa('2026-12-19T17:20:00Z'),
      },
      // System daemon (filtered by default)
      {
        bundle_id: 'com.apple.loginwindow',
        start_date: toCocoa('2026-12-20T02:00:00Z'),
        end_date: toCocoa('2026-12-20T02:10:00Z'),
      },
      // Out of 7-day window (ignored)
      {
        bundle_id: 'com.hnc.Discord',
        start_date: toCocoa('2026-12-05T02:00:00Z'),
        end_date: toCocoa('2026-12-05T03:00:00Z'),
      },
    ];

    const snaps = desktop.parseKnowledgeCRows(JSON.stringify(rows), {
      timeZone: 'Asia/Ho_Chi_Minh',
      days: 7,
      now: fixedNow,
    });

    assert.equal(snaps.length, 3);
    const dec19Roblox = snaps.find((s) => s.date === '2026-12-19' && s.package_name === 'com.roblox.RobloxPlayer');
    const dec20Roblox = snaps.find((s) => s.date === '2026-12-20' && s.package_name === 'com.roblox.RobloxPlayer');
    const dec20Safari = snaps.find((s) => s.date === '2026-12-20' && s.package_name === 'com.apple.Safari');

    assert.equal(dec19Roblox.app_name, 'Roblox');
    assert.ok(Math.abs(dec19Roblox.foreground_seconds - 600) <= 2);
    assert.equal(dec19Roblox.launch_count, 1);

    assert.ok(Math.abs(dec20Roblox.foreground_seconds - 1200) <= 2);
    assert.equal(dec20Roblox.launch_count, 0);

    assert.deepEqual(dec20Safari, {
      date: '2026-12-20',
      package_name: 'com.apple.Safari',
      app_name: 'Safari',
      foreground_seconds: 2700,
      launch_count: 2,
    });

    // Empty sqlite3 -json stdout returns [] cleanly
    assert.deepEqual(desktop.parseKnowledgeCRows('', { now: fixedNow }), []);

    // includeSystem keeps loginwindow
    const withSystem = desktop.parseKnowledgeCRows(rows, {
      timeZone: 'Asia/Ho_Chi_Minh',
      days: 7,
      now: fixedNow,
      includeSystem: true,
    });
    assert.equal(withSystem.some((s) => s.package_name === 'com.apple.loginwindow'), true);
  });

  it('gives clear Full Disk Access guidance when knowledgeC.db returns permission denied', async () => {
    const res = await desktop.readMacKnowledgeCUsage({
      dbPath: '/Users/kid/Library/Application Support/Knowledge/knowledgeC.db',
      existsSyncImpl: () => true,
      execFileImpl: (_cmd, _args, _opts, cb) => {
        const err = new Error('sqlite3 failed');
        cb(err, '', 'Error: unable to open database: authorization denied');
      },
    });
    assert.equal(res.available, false);
    assert.equal(res.reason, 'permission_denied');
    assert.match(res.guidance, /Full Disk Access/i);
    assert.deepEqual(res.snapshots, []);
  });
});

// ============================================================================
// Linux Unit Tests
// ============================================================================

describe('desktop-bridge Linux parsers, collectors & monotonic accumulator', () => {
  it('parses /etc/os-release PRETTY_NAME and fallback NAME+VERSION_ID', () => {
    const ubuntu = [
      '# Ubuntu release',
      'NAME="Ubuntu"',
      'VERSION_ID="24.04"',
      'PRETTY_NAME="Ubuntu 24.04.1 LTS"',
    ].join('\n');
    assert.equal(desktop.parseLinuxOsRelease(ubuntu), 'Ubuntu 24.04.1 LTS');

    assert.equal(
      desktop.parseLinuxOsRelease("PRETTY_NAME='Arch Linux'\n"),
      'Arch Linux'
    );
    assert.equal(
      desktop.parseLinuxOsRelease('NAME="Fedora Linux"\nVERSION_ID=41\n'),
      'Fedora Linux 41'
    );
    assert.equal(desktop.parseLinuxOsRelease(''), null);
  });

  it('reads Linux /sys/class/power_supply/BAT* (single, dual, desktop PC without BAT, ignores HID mouse battery)', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kg-linux-batt-'));
    try {
      // Desktop with AC + wireless mouse battery only -> null
      const desktopPs = path.join(tmpDir, 'desktop');
      fs.mkdirSync(path.join(desktopPs, 'AC'), { recursive: true });
      fs.writeFileSync(path.join(desktopPs, 'AC', 'type'), 'Mains\n');
      fs.mkdirSync(path.join(desktopPs, 'hidpp_battery_0'), { recursive: true });
      fs.writeFileSync(path.join(desktopPs, 'hidpp_battery_0', 'type'), 'Battery\n');
      fs.writeFileSync(path.join(desktopPs, 'hidpp_battery_0', 'scope'), 'Device\n');
      fs.writeFileSync(path.join(desktopPs, 'hidpp_battery_0', 'capacity'), '90\n');
      fs.writeFileSync(path.join(desktopPs, 'hidpp_battery_0', 'status'), 'Discharging\n');
      assert.deepEqual(desktop.readLinuxBattery({ powerSupplyDir: desktopPs }), {
        battery_level: null,
        is_charging: null,
      });

      // Dual-battery ThinkPad laptop (BAT0 charging 80%, BAT1 full 100%)
      const laptopPs = path.join(tmpDir, 'laptop');
      fs.mkdirSync(path.join(laptopPs, 'BAT0'), { recursive: true });
      fs.writeFileSync(path.join(laptopPs, 'BAT0', 'capacity'), '80\n');
      fs.writeFileSync(path.join(laptopPs, 'BAT0', 'status'), 'Charging\n');
      fs.mkdirSync(path.join(laptopPs, 'BAT1'), { recursive: true });
      fs.writeFileSync(path.join(laptopPs, 'BAT1', 'capacity'), '100\n');
      fs.writeFileSync(path.join(laptopPs, 'BAT1', 'status'), 'Full\n');
      assert.deepEqual(desktop.readLinuxBattery({ powerSupplyDir: laptopPs }), {
        battery_level: 90,
        is_charging: true,
      });
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('collects active Linux window via xdotool + /proc/<pid>/comm and falls back to xprop', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kg-linux-proc-'));
    try {
      fs.mkdirSync(path.join(tmpDir, '4321'), { recursive: true });
      fs.writeFileSync(path.join(tmpDir, '4321', 'comm'), 'firefox-esr\n');

      // Primary xdotool path
      const viaXdotool = await desktop.sampleLinuxActiveWindow({
        procDir: tmpDir,
        execFileImpl: (cmd, args, _opts, cb) => {
          assert.equal(cmd, 'xdotool');
          assert.deepEqual(args, ['getactivewindow', 'getwindowpid']);
          cb(null, '4321\n', '');
        },
      });
      assert.equal(viaXdotool.method, 'xdotool');
      assert.deepEqual(viaXdotool.app, { package_name: 'firefox', app_name: 'Firefox' });

      // Fallback xprop path when xdotool is ENOENT
      fs.mkdirSync(path.join(tmpDir, '9001'), { recursive: true });
      fs.writeFileSync(path.join(tmpDir, '9001', 'comm'), 'soffice.bin\n');
      const viaXprop = await desktop.sampleLinuxActiveWindow({
        procDir: tmpDir,
        execFileImpl: (cmd, args, _opts, cb) => {
          if (cmd === 'xdotool') {
            const err = new Error('spawn xdotool ENOENT');
            err.code = 'ENOENT';
            cb(err, '', '');
            return;
          }
          if (cmd === 'xprop' && args[0] === '-root') {
            cb(null, '_NET_ACTIVE_WINDOW(WINDOW): window id # 0x3a00007\n', '');
            return;
          }
          if (cmd === 'xprop' && args[0] === '-id' && args[1] === '0x3a00007') {
            cb(null, '_NET_WM_PID(CARDINAL) = 9001\nWM_CLASS(STRING) = "libreoffice-writer", "libreoffice"\n', '');
            return;
          }
          cb(new Error(`Unexpected command: ${cmd} ${args.join(' ')}`));
        },
      });
      assert.equal(viaXprop.method, 'xprop');
      assert.deepEqual(viaXprop.app, { package_name: 'libreoffice', app_name: 'LibreOffice' });
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('maps curated Linux apps, filters system shells, and accumulates monotonic daily state cleanly', () => {
    assert.equal(desktop.resolveLinuxAppName('google-chrome-stable'), 'Google Chrome');
    assert.equal(desktop.resolveLinuxAppName('chromium-browser'), 'Chromium');
    assert.equal(desktop.resolveLinuxAppName('code-oss'), 'VS Code');
    assert.equal(desktop.resolveLinuxAppName('Discord'), 'Discord');
    assert.equal(desktop.resolveLinuxAppName('steamwebhelper'), 'Steam');
    assert.equal(desktop.isLinuxSystemApp('gnome-shell'), true);
    assert.equal(desktop.isLinuxSystemApp('plasmashell'), true);
    assert.equal(desktop.isLinuxSystemApp('xdg-desktop-portal-gtk'), true);
    assert.equal(desktop.isLinuxSystemApp('firefox'), false);

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kg-linux-state-'));
    const stateFile = path.join(tmpDir, 'state.json');
    try {
      const state = desktop.createEmptyUsageState('linux');
      // Same app sampled twice within gap -> launch_count stays 1, seconds accumulate
      desktop.recordUsageSample(state, {
        date: '2026-12-20',
        packageName: 'firefox',
        appName: 'Firefox',
        deltaSeconds: 15,
        now: new Date('2026-12-20T08:00:00Z'),
      });
      desktop.recordUsageSample(state, {
        date: '2026-12-20',
        packageName: 'firefox',
        appName: 'Firefox',
        deltaSeconds: 15,
        now: new Date('2026-12-20T08:00:15Z'),
      });
      // Switch to code -> launch_count = 1
      desktop.recordUsageSample(state, {
        date: '2026-12-20',
        packageName: 'code',
        appName: 'VS Code',
        deltaSeconds: 30,
        now: new Date('2026-12-20T08:00:45Z'),
      });
      // Switch back to firefox -> launch_count increments to 2
      desktop.recordUsageSample(state, {
        date: '2026-12-20',
        packageName: 'firefox',
        appName: 'Firefox',
        deltaSeconds: 86_500, // clamped to 86400
        now: new Date('2026-12-20T08:01:00Z'),
      });
      // Old date pruned (>14 days)
      state.days['2026-12-01'] = { steam: { app_name: 'Steam', foreground_seconds: 600, launch_count: 1 } };
      desktop.recordUsageSample(state, {
        date: '2026-12-20',
        packageName: 'code',
        appName: 'VS Code',
        deltaSeconds: 15,
        now: new Date('2026-12-20T08:01:15Z'),
      });
      assert.equal(state.days['2026-12-01'], undefined);

      desktop.saveUsageState(stateFile, state);
      const reloaded = desktop.loadUsageState(stateFile, 'linux');
      const snaps = desktop.stateToSnapshots(reloaded, {
        platform: 'linux',
        timeZone: 'Asia/Ho_Chi_Minh',
        days: 7,
        now: new Date('2026-12-20T08:05:00Z'),
      });
      assert.deepEqual(snaps, [
        {
          date: '2026-12-20',
          package_name: 'firefox',
          app_name: 'Firefox',
          foreground_seconds: 86400,
          launch_count: 2,
        },
        {
          date: '2026-12-20',
          package_name: 'code',
          app_name: 'VS Code',
          foreground_seconds: 45,
          launch_count: 2,
        },
      ]);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});

// ============================================================================
// Desktop CLI, Diagnose, Watch & Real HTTP Integration Tests
// ============================================================================

describe('desktop-bridge CLI, diagnose, byte-aware chunked HTTP sync & watch loop', () => {
  it('validates CLI arguments and platform detection cleanly', () => {
    assert.equal(desktop.detectDesktopPlatform('darwin', null), 'macos');
    assert.equal(desktop.detectDesktopPlatform('linux', null), 'linux');
    assert.equal(desktop.detectDesktopPlatform('win32', null), null);
    assert.equal(desktop.detectDesktopPlatform('win32', 'macos'), 'macos');
    assert.throws(() => desktop.detectDesktopPlatform('win32', 'freebsd'), /macos.*linux/i);

    const parsed = desktop.parseCliArgs([
      '--platform',
      'macos',
      '--pair-code',
      'abcd efgh',
      '--api=http://127.0.0.1:3000/',
      '--watch',
      '60',
      '--sample',
      '10',
      '--days',
      '7',
      '--dry-run',
      '--diagnose',
      '--include-system',
    ]);
    assert.equal(parsed.platform, 'macos');
    assert.equal(parsed.pairCode, 'ABCD-EFGH');
    assert.equal(parsed.apiUrl, 'http://127.0.0.1:3000');
    assert.equal(parsed.watchSeconds, 60);
    assert.equal(parsed.sampleSeconds, 10);
    assert.equal(parsed.dryRun, true);
    assert.equal(parsed.diagnose, true);
    assert.equal(parsed.includeSystem, true);

    assert.throws(() => desktop.parseCliArgs(['--unknown']), /Cờ không được hỗ trợ/);
    assert.throws(() => desktop.parseCliArgs(['--sample', '2']), /--sample/);
    assert.throws(() => desktop.parseCliArgs(['--watch', '10']), /--watch/);
    assert.throws(() => desktop.parseCliArgs(['--dry-run=true']), /không nhận giá trị/);
    assert.throws(() => desktop.parseCliArgs(['--api', 'http://127.0.0.1\0']), /Thiếu giá trị/);
  });

  it('runs --diagnose cleanly on Windows without crashing, plus live HTTP /api/health & token probe', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kg-diag-'));
    const tokenFile = path.join(tmpDir, 'token.json');
    const server = await startMockKidsGuardServer((req) => {
      if (req.url === '/api/health') {
        return { status: 200, body: { status: 'ok', db: 'connected' } };
      }
      if (req.url === '/api/usage' && req.headers.authorization === 'Bearer valid-tok') {
        return { status: 400, body: { error: { code: 'VALIDATION_ERROR', message: 'empty body' } } };
      }
      return { status: 401, body: { error: { code: 'INVALID_AGENT_TOKEN', message: 'revoked' } } };
    });

    try {
      saveTokenFile(tokenFile, {
        apiUrl: server.baseUrl,
        deviceId: '9',
        childId: '2',
        deviceName: 'Test Mac',
        platform: 'macos',
        agentToken: 'valid-tok',
      });
      const logs = [];
      const report = await desktop.runDiagnose(
        desktop.parseCliArgs(['--api', server.baseUrl, '--token-file', tokenFile, '--diagnose']),
        {
          nodePlatform: 'win32',
          log: (l) => logs.push(l),
        }
      );
      assert.equal(report.supportedHost, false);
      assert.equal(report.health.ok, true);
      assert.equal(report.token.valid, true);
      assert.equal(logs.some((l) => /windows:sync/.test(l)), true);
    } finally {
      await server.close();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('pairs macOS, chunks >500 snapshots under 48 KiB per POST /api/usage, retries 503, and handles 403/401', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kg-mac-http-'));
    const tokenFile = path.join(tmpDir, 'mac-token.json');
    const importFile = path.join(tmpDir, 'mac-import.json');

    // Generate 560 realistic UTF-8 snapshots (~95+ KiB total, guaranteed > 48 KiB and > 500 items)
    const manySnaps = Array.from({ length: 560 }, (_, idx) => ({
      date: idx < 280 ? '2026-12-19' : '2026-12-20',
      package_name: `com.vendor.study.module.number_${String(idx).padStart(4, '0')}.desktop`,
      app_name: `Ứng dụng Học tập & Luyện thi Tiếng Việt #${idx}`,
      foreground_seconds: 120 + idx,
      launch_count: 1 + (idx % 5),
    }));
    fs.writeFileSync(
      importFile,
      JSON.stringify({
        device_name: 'MacBook Air của Minh',
        os_version: 'macOS 15.2',
        battery_level: 77,
        is_charging: false,
        snapshots: manySnaps,
      })
    );

    let mode = 'normal';
    let firstUsageHit = false;
    const server = await startMockKidsGuardServer((req) => {
      if (req.url === '/api/devices/pair') {
        return {
          status: 201,
          body: {
            device: { id: '51', child_id: '11', name: req.body.device_name },
            agent_token: 'mac-secret-token-123',
          },
        };
      }
      if (req.url === '/api/usage') {
        if (mode === 'paused') {
          return {
            status: 403,
            body: { error: { code: 'CHILD_PAUSED', message: 'Hồ sơ trẻ đang tạm dừng.' } },
          };
        }
        if (mode === 'revoked') {
          return {
            status: 401,
            body: { error: { code: 'INVALID_AGENT_TOKEN', message: 'Token đã thu hồi.' } },
          };
        }
        if (!firstUsageHit) {
          firstUsageHit = true;
          return { status: 503, body: { error: { code: 'UNAVAILABLE', message: 'Retry me' } } };
        }
        return {
          status: 200,
          body: {
            accepted: req.body.snapshots.length,
            ignored_stale: 0,
            alerts_created: 0,
            source_switched: true,
            device_id: '51',
            child_id: '11',
          },
        };
      }
      return { status: 404, body: {} };
    });

    try {
      const now = new Date('2026-12-20T09:00:00Z');

      // 1. Dry-run makes 0 HTTP requests and writes no token file
      const dryRes = await desktop.runSyncOnce(
        desktop.parseCliArgs([
          '--platform',
          'macos',
          '--import',
          importFile,
          '--token-file',
          tokenFile,
          '--dry-run',
        ]),
        { now, log: () => {} }
      );
      assert.equal(dryRes.dryRun, true);
      assert.equal(dryRes.payload.snapshots.length, 560);
      assert.equal(server.requests.length, 0);
      assert.equal(fs.existsSync(tokenFile), false);

      // 2. Pair + byte-aware chunked push with 503 retry
      const syncRes = await desktop.runSyncOnce(
        desktop.parseCliArgs([
          '--platform',
          'macos',
          '--pair-code',
          'ABCD-EFGH',
          '--api',
          server.baseUrl,
          '--import',
          importFile,
          '--token-file',
          tokenFile,
        ]),
        {
          hasExplicitApi: true,
          now,
          sleepImpl: async () => {},
          log: () => {},
        }
      );

      assert.equal(syncRes.result.accepted, 560);
      assert.equal(syncRes.result.snapshots_sent, 560);
      assert.ok(syncRes.result.batches_sent >= 2);
      assert.equal(syncRes.result.source_switched, true);

      const pairReq = server.requests.find((r) => r.url === '/api/devices/pair');
      assert.equal(pairReq.body.platform, 'macos');
      assert.equal(pairReq.body.device_name, 'MacBook Air của Minh');
      assert.equal(pairReq.body.os_version, 'macOS 15.2');

      const usageReqs = server.requests.filter((r) => r.url === '/api/usage');
      // At least 1 retry (503) + >=2 successful byte-bounded batches
      assert.ok(usageReqs.length >= 3);
      for (const req of usageReqs) {
        assert.equal(req.headers.authorization, 'Bearer mac-secret-token-123');
        assert.ok(
          req.byteLength <= desktop.MAX_PAYLOAD_BYTES,
          `Payload ${req.byteLength} exceeded 48 KiB limit`
        );
        assert.ok(req.body.snapshots.length <= 500);
      }

      // 3. 403 CHILD_PAUSED preserves saved token file intact
      mode = 'paused';
      await assert.rejects(
        () =>
          desktop.runSyncOnce(
            desktop.parseCliArgs([
              '--platform',
              'macos',
              '--import',
              importFile,
              '--token-file',
              tokenFile,
            ]),
            { now, sleepImpl: async () => {}, log: () => {} }
          ),
        (err) => {
          assert.equal(err.statusCode, 403);
          assert.equal(err.apiCode, 'CHILD_PAUSED');
          assert.match(err.message, /giữ nguyên/);
          return true;
        }
      );
      assert.equal(loadTokenFile(tokenFile).agentToken, 'mac-secret-token-123');

      // 4. 401 INVALID_AGENT_TOKEN surfaces clear Vietnamese re-pair error
      mode = 'revoked';
      await assert.rejects(
        () =>
          desktop.runSyncOnce(
            desktop.parseCliArgs([
              '--platform',
              'macos',
              '--import',
              importFile,
              '--token-file',
              tokenFile,
            ]),
            { now, sleepImpl: async () => {}, log: () => {} }
          ),
        (err) => {
          assert.equal(err.statusCode, 401);
          assert.equal(err.apiCode, 'INVALID_AGENT_TOKEN');
          assert.match(err.message, /--pair-code/);
          return true;
        }
      );
    } finally {
      await server.close();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('runs Linux --watch + --sample loop accumulating active windows and syncing over HTTP', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kg-linux-watch-'));
    const tokenFile = path.join(tmpDir, 'linux-token.json');
    const stateFile = path.join(tmpDir, 'linux-state.json');
    const osReleaseFile = path.join(tmpDir, 'os-release');
    const psDir = path.join(tmpDir, 'power_supply');
    const procDir = path.join(tmpDir, 'proc');

    fs.writeFileSync(osReleaseFile, 'PRETTY_NAME="Ubuntu 24.04 LTS"\n');
    fs.mkdirSync(path.join(psDir, 'BAT0'), { recursive: true });
    fs.writeFileSync(path.join(psDir, 'BAT0', 'capacity'), '65\n');
    fs.writeFileSync(path.join(psDir, 'BAT0', 'status'), 'Discharging\n');
    fs.mkdirSync(path.join(procDir, '111'), { recursive: true });
    fs.writeFileSync(path.join(procDir, '111', 'comm'), 'firefox\n');
    fs.mkdirSync(path.join(procDir, '222'), { recursive: true });
    fs.writeFileSync(path.join(procDir, '222', 'comm'), 'code\n');

    const controller = new AbortController();
    let usagePosts = 0;
    const server = await startMockKidsGuardServer((req) => {
      if (req.url === '/api/devices/pair') {
        return {
          status: 201,
          body: {
            device: { id: '77', child_id: '3', name: req.body.device_name },
            agent_token: 'linux-tok-abc',
          },
        };
      }
      if (req.url === '/api/usage') {
        usagePosts += 1;
        if (usagePosts >= 2) {
          controller.abort();
        }
        return {
          status: 200,
          body: {
            accepted: req.body.snapshots.length,
            ignored_stale: 0,
            alerts_created: 0,
            source_switched: false,
            device_id: '77',
            child_id: '3',
          },
        };
      }
      return { status: 404, body: {} };
    });

    try {
      let tick = 0;
      const pids = ['111', '111', '222'];
      const baseMs = Date.parse('2026-12-20T09:00:00Z');
      await desktop.runWatchLoop(
        desktop.parseCliArgs([
          '--platform',
          'linux',
          '--pair-code',
          'WXYZ-2345',
          '--api',
          server.baseUrl,
          '--token-file',
          tokenFile,
          '--state-file',
          stateFile,
          '--watch',
          '30',
          '--sample',
          '15',
          '--timezone',
          'Asia/Ho_Chi_Minh',
        ]),
        {
          hasExplicitApi: true,
          signal: controller.signal,
          nodePlatform: 'linux',
          hostnameImpl: () => 'minh-ubuntu',
          linuxPaths: {
            osReleasePaths: [osReleaseFile],
            powerSupplyDir: psDir,
            procDir,
          },
          execFileImpl: (cmd, _args, _opts, cb) => {
            assert.equal(cmd, 'xdotool');
            const pid = pids[Math.min(tick, pids.length - 1)];
            tick += 1;
            cb(null, `${pid}\n`, '');
          },
          nowProvider: () => new Date(baseMs + tick * 15_000),
          sleepImpl: async () => {},
          log: () => {},
          errorLog: () => {},
        }
      );

      // Pair happened once, usage pushed twice (with accumulated firefox=30s + code=15s on 2nd push)
      assert.equal(server.requests.filter((r) => r.url === '/api/devices/pair').length, 1);
      const usageReqs = server.requests.filter((r) => r.url === '/api/usage');
      assert.equal(usageReqs.length, 2);
      const secondSnaps = usageReqs[1].body.snapshots;
      assert.deepEqual(secondSnaps, [
        {
          date: '2026-12-20',
          package_name: 'firefox',
          app_name: 'Firefox',
          foreground_seconds: 30,
          launch_count: 1,
        },
        {
          date: '2026-12-20',
          package_name: 'code',
          app_name: 'VS Code',
          foreground_seconds: 15,
          launch_count: 1,
        },
      ]);
    } finally {
      await server.close();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('collects live macOS sw_vers + sysctl + pmset + knowledgeC.db + osascript end-to-end and falls back gracefully on Full Disk Access denial', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kg-mac-live-'));
    const tokenFile = path.join(tmpDir, 'mac-live-token.json');
    const stateFile = path.join(tmpDir, 'mac-live-state.json');
    const fakeDb = path.join(tmpDir, 'knowledgeC.db');
    fs.writeFileSync(fakeDb, '');

    const toCocoa = (iso) =>
      Math.floor(Date.parse(iso) / 1000) - desktop.APPLE_COCOA_EPOCH_OFFSET_SECONDS;
    const now = new Date('2026-12-20T08:00:00.000Z');
    let denyFullDiskAccess = false;

    const mockMacExec = (cmd, args, _opts, cb) => {
      if (cmd === 'sw_vers' && args[0] === '-productName') return cb(null, 'macOS\n', '');
      if (cmd === 'sw_vers' && args[0] === '-productVersion') return cb(null, '15.2\n', '');
      if (cmd === 'sysctl') return cb(null, 'MacBookAir10,1\n', '');
      if (cmd === 'pmset') {
        return cb(
          null,
          "Now drawing from 'AC Power'\n -InternalBattery-0 (id=1)\t91%; charging; 0:20 remaining\n",
          ''
        );
      }
      if (cmd === 'osascript') return cb(null, 'com.google.Chrome\tGoogle Chrome\n', '');
      if (cmd === 'sqlite3') {
        if (denyFullDiskAccess) {
          return cb(new Error('sqlite3 failed'), '', 'Error: unable to open database: authorization denied');
        }
        return cb(
          null,
          JSON.stringify([
            {
              bundle_id: 'com.apple.Safari',
              start_date: toCocoa('2026-12-20T02:00:00Z'),
              end_date: toCocoa('2026-12-20T02:45:00Z'),
            },
          ]),
          ''
        );
      }
      cb(new Error(`Unexpected cmd: ${cmd}`));
    };

    const server = await startMockKidsGuardServer((req) => {
      if (req.url === '/api/devices/pair') {
        return {
          status: 201,
          body: {
            device: { id: '91', child_id: '8', name: req.body.device_name },
            agent_token: 'mac-live-tok',
          },
        };
      }
      if (req.url === '/api/usage') {
        return {
          status: 200,
          body: {
            accepted: req.body.snapshots.length,
            ignored_stale: 0,
            alerts_created: 0,
            source_switched: true,
            device_id: '91',
            child_id: '8',
          },
        };
      }
      return { status: 404, body: {} };
    });

    try {
      const res1 = await desktop.runSyncOnce(
        desktop.parseCliArgs([
          '--pair-code',
          'MAC1-2345',
          '--api',
          server.baseUrl,
          '--token-file',
          tokenFile,
          '--state-file',
          stateFile,
          '--timezone',
          'Asia/Ho_Chi_Minh',
        ]),
        {
          hasExplicitApi: true,
          nodePlatform: 'darwin',
          hostnameImpl: () => 'An-MacBook-Air.local',
          knowledgeCDbPath: fakeDb,
          execFileImpl: mockMacExec,
          now,
          log: () => {},
        }
      );

      assert.equal(res1.collected.sourceMode, 'knowledgeC+sample');
      assert.equal(res1.result.accepted, 2);
      const usage1 = server.requests.find((r) => r.url === '/api/usage');
      assert.equal(usage1.body.os_version, 'macOS 15.2');
      assert.equal(usage1.body.battery_level, 91);
      assert.equal(usage1.body.is_charging, true);
      assert.equal(usage1.body.snapshots.some((s) => s.package_name === 'com.apple.Safari' && s.foreground_seconds === 2700), true);
      assert.equal(usage1.body.snapshots.some((s) => s.package_name === 'com.google.Chrome' && s.foreground_seconds === 15), true);

      // Full Disk Access denied -> prints guidance and gracefully falls back to osascript sampling
      denyFullDiskAccess = true;
      const logs = [];
      const res2 = await desktop.runSyncOnce(
        desktop.parseCliArgs([
          '--token-file',
          tokenFile,
          '--state-file',
          stateFile,
          '--timezone',
          'Asia/Ho_Chi_Minh',
        ]),
        {
          nodePlatform: 'darwin',
          hostnameImpl: () => 'An-MacBook-Air.local',
          knowledgeCDbPath: fakeDb,
          execFileImpl: mockMacExec,
          now: new Date(now.getTime() + 15_000),
          log: (l) => logs.push(l),
        }
      );
      assert.equal(res2.collected.sourceMode, 'osascript-sample');
      assert.equal(logs.some((l) => /Full Disk Access/i.test(l)), true);
      assert.equal(res2.result.accepted, 1);
    } finally {
      await server.close();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});

// ============================================================================
// iOS Bridge Unit & Real HTTP Integration Tests
// ============================================================================

describe('ios-bridge ideviceinfo, Shortcuts JSON, CSV, --print-shortcut & HTTP sync', () => {
  const fixedNow = new Date('2026-12-20T08:00:00.000Z');

  it('parses ideviceinfo & battery and gracefully skips when ideviceinfo is absent (ENOENT)', async () => {
    const iphoneInfo = [
      'DeviceName: iPhone của Minh',
      'ProductType: iPhone15,2',
      'ProductVersion: 18.2',
      'TimeZone: Asia/Ho_Chi_Minh',
    ].join('\n');
    assert.deepEqual(ios.parseIdeviceInfo(iphoneInfo), {
      deviceName: 'iPhone của Minh',
      productType: 'iPhone15,2',
      productVersion: '18.2',
      osVersion: 'iOS 18.2',
      timeZone: 'Asia/Ho_Chi_Minh',
    });

    const ipadInfo = 'ProductType: iPad14,3\nProductVersion: 18.1\n';
    assert.deepEqual(ios.parseIdeviceInfo(ipadInfo), {
      deviceName: 'iPad (iPad14,3)',
      productType: 'iPad14,3',
      productVersion: '18.1',
      osVersion: 'iPadOS 18.1',
      timeZone: null,
    });

    assert.deepEqual(
      ios.parseIdeviceBattery('BatteryCurrentCapacity: 78\nBatteryIsCharging: true\n'),
      { battery_level: 78, is_charging: true }
    );

    // Connected USB device
    const connected = await ios.detectIosUsbDevice({
      execFileImpl: (cmd, args, _opts, cb) => {
        assert.equal(cmd, 'ideviceinfo');
        if (args.length === 0) {
          cb(null, iphoneInfo, '');
        } else {
          assert.deepEqual(args, ['-q', 'com.apple.mobile.battery']);
          cb(null, 'BatteryCurrentCapacity: 82\nBatteryIsCharging: false\n', '');
        }
      },
    });
    assert.equal(connected.available, true);
    assert.equal(connected.deviceName, 'iPhone của Minh');
    assert.equal(connected.osVersion, 'iOS 18.2');
    assert.deepEqual(connected.battery, { battery_level: 82, is_charging: false });

    // Missing binary ENOENT -> graceful skip with clear message
    const missing = await ios.detectIosUsbDevice({
      execFileImpl: (_cmd, _args, _opts, cb) => {
        const err = new Error('spawn ideviceinfo ENOENT');
        err.code = 'ENOENT';
        cb(err, '', '');
      },
    });
    assert.equal(missing.available, false);
    assert.equal(missing.reason, 'missing_binary');
    assert.match(missing.message, /ideviceinfo/i);
  });

  it('normalizes iOS bundle IDs & display names and filters system bundles', () => {
    assert.deepEqual(ios.normalizeIosAppEntry('com.google.ios.youtube'), {
      package_name: 'com.google.ios.youtube',
      app_name: 'YouTube',
    });
    assert.deepEqual(ios.normalizeIosAppEntry('com.zhiliaoapp.musically'), {
      package_name: 'com.zhiliaoapp.musically',
      app_name: 'TikTok',
    });
    assert.deepEqual(ios.normalizeIosAppEntry('com.apple.mobilesafari'), {
      package_name: 'com.apple.mobilesafari',
      app_name: 'Safari',
    });
    assert.deepEqual(ios.normalizeIosAppEntry('com.roblox.robloxmobile'), {
      package_name: 'com.roblox.robloxmobile',
      app_name: 'Roblox',
    });
    assert.deepEqual(ios.normalizeIosAppEntry('com.facebook.facebook'), {
      package_name: 'com.facebook.Facebook',
      app_name: 'Facebook',
    });
    assert.deepEqual(ios.normalizeIosAppEntry('com.atebits.Tweetie2'), {
      package_name: 'com.atebits.Tweetie2',
      app_name: 'X',
    });
    assert.deepEqual(ios.normalizeIosAppEntry('com.vn.zalo'), {
      package_name: 'com.vn.zalo',
      app_name: 'Zalo',
    });

    // Display-name-only reverse lookup
    assert.deepEqual(ios.normalizeIosAppEntry('', 'TikTok'), {
      package_name: 'com.zhiliaoapp.musically',
      app_name: 'TikTok',
    });
    assert.deepEqual(ios.normalizeIosAppEntry('', 'Twitter'), {
      package_name: 'com.atebits.Tweetie2',
      app_name: 'X',
    });
    assert.deepEqual(ios.normalizeIosAppEntry('', 'Đọc Sách Thiếu Nhi'), {
      package_name: 'ios.app.doc-sach-thieu-nhi',
      app_name: 'Đọc Sách Thiếu Nhi',
    });

    assert.equal(ios.isIosSystemBundle('com.apple.springboard'), true);
    assert.equal(ios.isIosSystemBundle('com.apple.preferences'), true);
    assert.equal(ios.isIosSystemBundle('com.apple.mobilesafari'), false);
  });

  it('imports Apple Shortcuts JSON with MAX-dedupe across bundle ID & display name and 0..86400 clamping', () => {
    const shortcutExport = {
      device_name: 'iPhone 15 của An',
      os_version: '18.2',
      battery: 0.74,
      charging: 'Đang sạc',
      date: '2026-12-20',
      apps: [
        { bundle_id: 'com.google.ios.youtube', minutes: 40, launches: 5 },
        { app: 'YouTube', duration: '1h 10m', opens: 3 }, // MAX -> 4200s, 5 launches
        { app: 'TikTok', duration: '25h 00m', launches: 9 }, // clamped to 86400s
        { bundle_id: 'com.apple.springboard', foreground_seconds: 600 }, // filtered system
        { bundle_id: 'com.vn.zalo', foreground_seconds: 900, launch_count: 12 },
      ],
    };

    const { snapshots, metadata } = ios.parseIosShortcutsJson(shortcutExport, {
      timeZone: 'Asia/Ho_Chi_Minh',
      now: fixedNow,
    });

    assert.equal(metadata.deviceName, 'iPhone 15 của An');
    assert.equal(metadata.osVersion, 'iOS 18.2');
    assert.deepEqual(metadata.battery, { battery_level: 74, is_charging: true });
    assert.deepEqual(snapshots, [
      {
        date: '2026-12-20',
        package_name: 'com.zhiliaoapp.musically',
        app_name: 'TikTok',
        foreground_seconds: 86400,
        launch_count: 9,
      },
      {
        date: '2026-12-20',
        package_name: 'com.google.ios.youtube',
        app_name: 'YouTube',
        foreground_seconds: 4200,
        launch_count: 5,
      },
      {
        date: '2026-12-20',
        package_name: 'com.vn.zalo',
        app_name: 'Zalo',
        foreground_seconds: 900,
        launch_count: 12,
      },
    ]);
  });

  it('imports Screen Time CSV (UTF-8 BOM, CRLF, quoted commas, VN headers, semicolon delimiter, MAX-dedupe, clamp)', () => {
    const csv = [
      '\uFEFFNgày,Ứng dụng,bundle_id,Thời lượng,Số lần mở',
      '20/12/2026,YouTube,com.google.ios.youtube,"1h 15m",6',
      '2026-12-20,YouTube,,45 phút,8',
      '2026-12-20,"Roblox, Mobile",com.roblox.robloxmobile,01:05:30,4',
      '2026-12-19,Safari,,30:00,2',
      '2026-12-20,X,,95000,1',
      '2026-12-20,SpringBoard,com.apple.springboard,10m,1',
    ].join('\r\n');

    const snaps = ios.parseIosScreenTimeCsv(csv, {
      timeZone: 'Asia/Ho_Chi_Minh',
      now: fixedNow,
    });

    assert.deepEqual(snaps, [
      {
        date: '2026-12-19',
        package_name: 'com.apple.mobilesafari',
        app_name: 'Safari',
        foreground_seconds: 1800,
        launch_count: 2,
      },
      {
        date: '2026-12-20',
        package_name: 'com.atebits.Tweetie2',
        app_name: 'X',
        foreground_seconds: 86400,
        launch_count: 1,
      },
      {
        date: '2026-12-20',
        package_name: 'com.google.ios.youtube',
        app_name: 'YouTube',
        foreground_seconds: 4500, // MAX(4500, 2700)
        launch_count: 8, // MAX(6, 8)
      },
      {
        date: '2026-12-20',
        package_name: 'com.roblox.robloxmobile',
        app_name: 'Roblox',
        foreground_seconds: 3930,
        launch_count: 4,
      },
    ]);

    // Semicolon-delimited Excel CSV
    const semiCsv = 'date;app;minutes;launches\n2026-12-20;Facebook;25;3\n';
    const semiSnaps = ios.parseIosScreenTimeCsv(semiCsv, { now: fixedNow });
    assert.deepEqual(semiSnaps, [
      {
        date: '2026-12-20',
        package_name: 'com.facebook.Facebook',
        app_name: 'Facebook',
        foreground_seconds: 1500,
        launch_count: 3,
      },
    ]);

    // Missing required columns throws clear Vietnamese error
    assert.throws(() => ios.parseIosScreenTimeCsv('date,other\n2026-12-20,foo\n'), /thiếu cột nhận diện/);
    assert.throws(() => ios.parseIosScreenTimeCsv('date,app\n2026-12-20,YouTube\n'), /thiếu cột thời lượng/);
  });

  it('generates ready-to-configure Apple Shortcuts recipe via --print-shortcut', () => {
    const recipe = ios.buildAppleShortcutRecipe({
      apiUrl: 'https://kidsguard.example.com/',
      deviceName: 'iPhone của Bảo',
    });
    assert.match(recipe, /POST https:\/\/kidsguard\.example\.com\/api\/usage/);
    assert.match(recipe, /Authorization:\s*Bearer <AGENT_TOKEN>/);
    assert.match(recipe, /Content-Type:\s*application\/json/);

    // Extract JSON block from recipe and verify it parses cleanly and contains required schema keys
    const jsonStart = recipe.indexOf('{\n');
    const jsonEnd = recipe.indexOf('\n}\n', jsonStart) + 2;
    const template = JSON.parse(recipe.slice(jsonStart, jsonEnd));
    assert.equal(typeof template.reported_at, 'string');
    assert.equal(Array.isArray(template.snapshots), true);
    assert.equal(template.snapshots[0].package_name, 'com.google.ios.youtube');
    assert.equal(typeof template.snapshots[0].foreground_seconds, 'number');
  });

  it('pairs iOS device, pushes chunked >500 CSV snapshots under 48 KiB, supports dry-run, diagnose, 403 & 401', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kg-ios-http-'));
    const tokenFile = path.join(tmpDir, 'ios-token.json');
    const csvFile = path.join(tmpDir, 'screentime.csv');

    const csvLines = ['date,package_name,app_name,foreground_seconds,launch_count'];
    for (let i = 0; i < 530; i += 1) {
      csvLines.push(
        `2026-12-20,com.ios.learning.subject_${String(i).padStart(4, '0')},"Bài học Toán & Tiếng Việt số ${i}",${60 + i},${1 + (i % 4)}`
      );
    }
    fs.writeFileSync(csvFile, csvLines.join('\n'), 'utf8');

    let mode = 'normal';
    const server = await startMockKidsGuardServer((req) => {
      if (req.url === '/api/health') {
        return { status: 200, body: { status: 'ok', db: 'connected' } };
      }
      if (req.url === '/api/devices/pair') {
        return {
          status: 201,
          body: {
            device: { id: '88', child_id: '5', name: req.body.device_name },
            agent_token: 'ios-secret-token-789',
          },
        };
      }
      if (req.url === '/api/usage') {
        if (req.rawBody === '{}') {
          return req.headers.authorization === 'Bearer ios-secret-token-789'
            ? { status: 400, body: { error: { code: 'VALIDATION_ERROR' } } }
            : { status: 401, body: { error: { code: 'INVALID_AGENT_TOKEN' } } };
        }
        if (mode === 'paused') {
          return {
            status: 403,
            body: { error: { code: 'CHILD_PAUSED', message: 'Paused' } },
          };
        }
        if (mode === 'revoked') {
          return {
            status: 401,
            body: { error: { code: 'INVALID_AGENT_TOKEN', message: 'Revoked' } },
          };
        }
        return {
          status: 200,
          body: {
            accepted: req.body.snapshots.length,
            ignored_stale: 0,
            alerts_created: 1,
            source_switched: true,
            device_id: '88',
            child_id: '5',
          },
        };
      }
      return { status: 404, body: {} };
    });

    const missingIdeviceExec = (_cmd, _args, _opts, cb) => {
      const err = new Error('spawn ideviceinfo ENOENT');
      err.code = 'ENOENT';
      cb(err, '', '');
    };

    try {
      // 1. Pair + chunked CSV push (with ideviceinfo absent -> graceful skip)
      const syncRes = await ios.runSyncOnce(
        ios.parseCliArgs([
          '--pair-code',
          'PQRS-6789',
          '--device-name',
          'iPhone của Lan',
          '--os-version',
          '18.2',
          '--api',
          server.baseUrl,
          '--token-file',
          tokenFile,
          '--import-csv',
          csvFile,
        ]),
        {
          hasExplicitApi: true,
          execFileImpl: missingIdeviceExec,
          now: fixedNow,
          sleepImpl: async () => {},
          log: () => {},
        }
      );

      assert.equal(syncRes.result.accepted, 530);
      assert.ok(syncRes.result.batches_sent >= 2);
      const pairReq = server.requests.find((r) => r.url === '/api/devices/pair');
      assert.deepEqual(pairReq.body, {
        code: 'PQRS-6789',
        device_name: 'iPhone của Lan',
        platform: 'ios',
        os_version: 'iOS 18.2',
        agent_version: ios.AGENT_VERSION,
      });

      const usageReqs = server.requests.filter((r) => r.url === '/api/usage');
      for (const req of usageReqs) {
        assert.equal(req.headers.authorization, 'Bearer ios-secret-token-789');
        assert.ok(req.byteLength <= ios.MAX_PAYLOAD_BYTES);
        assert.ok(req.body.snapshots.length <= 500);
      }

      // 2. --diagnose with missing ideviceinfo succeeds cleanly & validates saved token
      const diag = await ios.runDiagnose(
        ios.parseCliArgs(['--api', server.baseUrl, '--token-file', tokenFile, '--diagnose']),
        { execFileImpl: missingIdeviceExec, log: () => {} }
      );
      assert.equal(diag.usb.available, false);
      assert.equal(diag.health.ok, true);
      assert.equal(diag.token.valid, true);

      // 3. Pairing-only (0 snapshots heartbeat) without --import succeeds
      const tokenFile2 = path.join(tmpDir, 'ios-token-2.json');
      const hbRes = await ios.runSyncOnce(
        ios.parseCliArgs([
          '--pair-code',
          'ABCD-2345',
          '--device-name',
          'iPad của Lan',
          '--api',
          server.baseUrl,
          '--token-file',
          tokenFile2,
        ]),
        {
          hasExplicitApi: true,
          execFileImpl: missingIdeviceExec,
          now: fixedNow,
          log: () => {},
        }
      );
      assert.equal(hbRes.result.snapshots_sent, 0);
      assert.equal(hbRes.result.batches_sent, 1);

      // 4. 403 CHILD_PAUSED preserves saved token file
      mode = 'paused';
      await assert.rejects(
        () =>
          ios.runSyncOnce(
            ios.parseCliArgs(['--token-file', tokenFile, '--import-csv', csvFile]),
            { execFileImpl: missingIdeviceExec, now: fixedNow, sleepImpl: async () => {}, log: () => {} }
          ),
        (err) => {
          assert.equal(err.statusCode, 403);
          assert.equal(err.apiCode, 'CHILD_PAUSED');
          return true;
        }
      );
      assert.equal(loadTokenFile(tokenFile).agentToken, 'ios-secret-token-789');

      // 5. 401 INVALID_AGENT_TOKEN surfaces clear Vietnamese re-pair error
      mode = 'revoked';
      await assert.rejects(
        () =>
          ios.runSyncOnce(
            ios.parseCliArgs(['--token-file', tokenFile, '--import-csv', csvFile]),
            { execFileImpl: missingIdeviceExec, now: fixedNow, sleepImpl: async () => {}, log: () => {} }
          ),
        (err) => {
          assert.equal(err.statusCode, 401);
          assert.equal(err.apiCode, 'INVALID_AGENT_TOKEN');
          assert.match(err.message, /--pair-code/);
          return true;
        }
      );
    } finally {
      await server.close();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('validates iOS CLI flags and handles --import JSON + --dry-run + USB metadata end-to-end', async () => {
    assert.throws(() => ios.parseCliArgs(['--unknown']), /Cờ không được hỗ trợ/);
    assert.throws(() => ios.parseCliArgs(['--print-shortcut=true']), /không nhận giá trị/);
    assert.throws(() => ios.parseCliArgs(['--timezone', '+07:00']), /IANA/);
    assert.throws(() => ios.parseCliArgs(['--pair-code', 'BAD']), /8 ký tự/);
    assert.throws(() => ios.parseCliArgs(['--device-name', 'bad\0name']), /Thiếu giá trị/);

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kg-ios-json-'));
    const jsonFile = path.join(tmpDir, 'shortcut.json');
    const tokenFile = path.join(tmpDir, 'tok.json');
    fs.writeFileSync(
      jsonFile,
      JSON.stringify({
        date: '2026-12-20',
        apps: [
          { app: 'YouTube', minutes: 30, launches: 4 },
          { bundle_id: 'com.vn.zalo', duration: '15m', opens: 7 },
        ],
      })
    );

    try {
      const usbExec = (_cmd, args, _opts, cb) => {
        if (args.length === 0) {
          cb(null, 'DeviceName: iPhone USB\nProductType: iPhone16,1\nProductVersion: 18.2\n', '');
        } else {
          cb(null, 'BatteryCurrentCapacity: 66\nBatteryIsCharging: true\n', '');
        }
      };

      let fetchCalled = false;
      const dryRes = await ios.runSyncOnce(
        ios.parseCliArgs(['--import', jsonFile, '--token-file', tokenFile, '--dry-run']),
        {
          execFileImpl: usbExec,
          fetchImpl: async () => {
            fetchCalled = true;
            throw new Error('must not fetch on dry-run');
          },
          now: fixedNow,
          log: () => {},
        }
      );

      assert.equal(dryRes.dryRun, true);
      assert.equal(fetchCalled, false);
      assert.equal(fs.existsSync(tokenFile), false);
      assert.equal(dryRes.collected.metadata.deviceName, 'iPhone USB');
      assert.equal(dryRes.collected.metadata.osVersion, 'iOS 18.2');
      assert.equal(dryRes.payload.battery_level, 66);
      assert.equal(dryRes.payload.is_charging, true);
      assert.equal(dryRes.payload.snapshots.length, 2);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
