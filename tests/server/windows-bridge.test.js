import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';

import { PACKAGE_NAME_RE } from '../../server/src/lib/validation.js';
import { MAX_PAYLOAD_BYTES } from '../../server/src/scripts/lib/bridge-client.js';
import {
  AGENT_VERSION,
  CURATED_WINDOWS_APPS,
  DEFAULT_API_URL,
  DEFAULT_DAYS,
  DEFAULT_SAMPLE_SECONDS,
  DEFAULT_STATE_FILE,
  DEFAULT_TOKEN_FILE,
  buildUsagePayload,
  collectWindowsTelemetry,
  createEmptyUsageState,
  extractSnapshotsFromState,
  formatWindowsOsVersion,
  isSystemWindowsProcess,
  loadTokenFile,
  loadUsageState,
  mergeSnapshotsIntoState,
  normalizeWindowsPackageName,
  parseCliArgs,
  parseWindowsBattery,
  parseWindowsImportJson,
  parseWindowsTelemetryOutput,
  recordForegroundSample,
  resolveWindowsAppName,
  runDiagnose,
  runSyncOnce,
  runWatchLoop,
  saveTokenFile,
  saveUsageState,
} from '../../server/src/scripts/windows-bridge.js';

describe('windows-bridge OS version, battery, app mapping & process filtering', () => {
  it('formats Windows 11/10 OS versions accurately (fixing Windows 11 registry ProductName quirk)', () => {
    assert.equal(
      formatWindowsOsVersion({
        productName: 'Windows 10 Home Single Language',
        displayVersion: '26H2',
        currentBuild: '26300',
      }),
      'Windows 11 Home Single Language 26H2 (26300)'
    );

    assert.equal(
      formatWindowsOsVersion({
        productName: 'Windows 10 Pro',
        displayVersion: '24H2',
        currentBuild: '26100',
      }),
      'Windows 11 Pro 24H2 (26100)'
    );

    assert.equal(
      formatWindowsOsVersion({
        productName: 'Windows 10 Home',
        displayVersion: '22H2',
        currentBuild: '19045',
      }),
      'Windows 10 Home 22H2 (19045)'
    );

    assert.equal(
      formatWindowsOsVersion({
        productName: '',
        currentBuild: '22631',
        displayVersion: '23H2',
      }),
      'Windows 11 23H2 (22631)'
    );
  });

  it('parses Win32_Battery for charging/discharging/dual-battery laptops and null for desktop PCs', () => {
    assert.deepEqual(
      parseWindowsBattery([{ estimatedChargeRemaining: 90, batteryStatus: 2 }]),
      { battery_level: 90, is_charging: true }
    );
    assert.deepEqual(
      parseWindowsBattery({ EstimatedChargeRemaining: 42, BatteryStatus: 6 }),
      { battery_level: 42, is_charging: true }
    );
    assert.deepEqual(
      parseWindowsBattery([{ estimatedChargeRemaining: 64, batteryStatus: 1 }]),
      { battery_level: 64, is_charging: false }
    );
    assert.deepEqual(
      parseWindowsBattery([
        { estimatedChargeRemaining: 80, batteryStatus: 1 },
        { estimatedChargeRemaining: 60, batteryStatus: 1 },
      ]),
      { battery_level: 70, is_charging: false }
    );
    assert.deepEqual(
      parseWindowsBattery([{ estimatedChargeRemaining: 108, batteryStatus: 3 }]),
      { battery_level: 100, is_charging: true }
    );
    // Desktop PC without battery
    assert.deepEqual(parseWindowsBattery([]), { battery_level: null, is_charging: null });
    assert.deepEqual(parseWindowsBattery(null), { battery_level: null, is_charging: null });
  });

  it('normalizes Windows package names to PACKAGE_NAME_RE-compliant IDs, maps curated apps, and filters system processes', () => {
    assert.equal(normalizeWindowsPackageName('chrome.exe'), 'win:chrome');
    assert.equal(normalizeWindowsPackageName('RobloxPlayerBeta'), 'win:robloxplayerbeta');
    assert.equal(normalizeWindowsPackageName('notepad++'), 'win:notepadplusplus');
    assert.equal(normalizeWindowsPackageName('win:msedge'), 'win:msedge');
    assert.equal(normalizeWindowsPackageName('win.Code.exe'), 'win:code');
    assert.equal(normalizeWindowsPackageName('Minecraft.Windows'), 'win:minecraft.windows');

    // Every curated Windows app must produce a package_name valid for rule creation (PACKAGE_NAME_RE)
    for (const procKey of Object.keys(CURATED_WINDOWS_APPS)) {
      const pkg = normalizeWindowsPackageName(procKey);
      assert.ok(pkg.startsWith('win:'), `Expected win: prefix for ${procKey}, got ${pkg}`);
      assert.ok(
        PACKAGE_NAME_RE.test(pkg),
        `Normalized package "${pkg}" (from "${procKey}") failed PACKAGE_NAME_RE`
      );
    }

    assert.equal(resolveWindowsAppName('chrome'), 'Google Chrome');
    assert.equal(resolveWindowsAppName('msedge'), 'Microsoft Edge');
    assert.equal(resolveWindowsAppName('RobloxPlayerBeta'), 'Roblox');
    assert.equal(resolveWindowsAppName('Discord'), 'Discord');
    assert.equal(resolveWindowsAppName('Zalo'), 'Zalo');
    assert.equal(resolveWindowsAppName('Code'), 'VS Code');
    assert.equal(resolveWindowsAppName('steam'), 'Steam');
    assert.equal(resolveWindowsAppName('Minecraft.Windows'), 'Minecraft');
    assert.equal(resolveWindowsAppName('WINWORD'), 'Microsoft Word');
    assert.equal(resolveWindowsAppName('EXCEL'), 'Microsoft Excel');
    assert.equal(resolveWindowsAppName('firefox'), 'Firefox');
    assert.equal(resolveWindowsAppName('Telegram'), 'Telegram');
    assert.equal(resolveWindowsAppName('notepad++'), 'Notepad++');

    // Context-aware disambiguation
    assert.equal(
      resolveWindowsAppName('browser', { description: 'Cốc Cốc Browser' }),
      'Cốc Cốc'
    );
    assert.equal(
      resolveWindowsAppName('javaw', { windowTitle: 'Minecraft 1.21.4' }),
      'Minecraft'
    );
    // FileDescription fallback & Title-Case fallback
    assert.equal(
      resolveWindowsAppName('studyapp', { description: 'Toán Tư Duy' }),
      'Toán Tư Duy'
    );
    assert.equal(resolveWindowsAppName('my_flashcard_app'), 'My Flashcard App');

    // System process filter
    for (const sys of [
      'explorer',
      'dwm',
      'svchost',
      'LockApp',
      'SearchHost',
      'RuntimeBroker',
      'ApplicationFrameHost',
      'ShellExperienceHost',
      'StartMenuExperienceHost',
      'TextInputHost',
      'conhost',
      'win:explorer',
    ]) {
      assert.equal(isSystemWindowsProcess(sys), true, `Expected ${sys} to be system`);
    }
    for (const userApp of ['chrome', 'msedge', 'RobloxPlayerBeta', 'Code', 'Zalo', 'Discord']) {
      assert.equal(isSystemWindowsProcess(userApp), false, `Expected ${userApp} to be user app`);
    }
  });

  it('parses PowerShell JSON telemetry output (BOM, single-object PowerShell quirk, deduped running apps, locked screen)', () => {
    const stdout = `\uFEFF${JSON.stringify({
      os: {
        productName: 'Windows 10 Pro',
        displayVersion: '24H2',
        currentBuild: '26100',
        hostname: 'KIDS-PC-01',
      },
      batteries: { estimatedChargeRemaining: 78, batteryStatus: 2 },
      foreground: {
        pid: 4012,
        processName: 'RobloxPlayerBeta',
        windowTitle: 'Roblox',
        description: 'Roblox Game Client',
      },
      runningApps: [
        { pid: 4012, processName: 'RobloxPlayerBeta', windowTitle: 'Roblox', description: '' },
        { pid: 1020, processName: 'chrome', windowTitle: 'YouTube - Google Chrome', description: 'Google Chrome' },
        { pid: 1024, processName: 'chrome', windowTitle: 'Duolingo - Google Chrome', description: 'Google Chrome' },
        { pid: 888, processName: 'explorer', windowTitle: '', description: 'Windows Explorer' },
      ],
    })}`;

    const parsed = parseWindowsTelemetryOutput(stdout);
    assert.equal(parsed.hostname, 'KIDS-PC-01');
    assert.equal(parsed.osVersion, 'Windows 11 Pro 24H2 (26100)');
    assert.deepEqual(parsed.battery, { battery_level: 78, is_charging: true });
    assert.equal(parsed.foreground.package_name, 'win:robloxplayerbeta');
    assert.equal(parsed.foreground.app_name, 'Roblox');
    assert.equal(parsed.foreground.is_system, false);
    assert.equal(parsed.runningApps.length, 3); // chrome deduped

    // Locked screen (foreground: null) + desktop PC (empty batteries)
    const locked = parseWindowsTelemetryOutput(
      JSON.stringify({
        os: { productName: 'Windows 11 Home', currentBuild: '22631', hostname: 'DESK-1' },
        batteries: [],
        foreground: null,
        runningApps: [],
      })
    );
    assert.equal(locked.foreground, null);
    assert.deepEqual(locked.battery, { battery_level: null, is_charging: null });
  });
});

describe('windows-bridge monotonic daily accumulator & --import JSON parser', () => {
  const fixedNow = new Date('2026-12-21T03:00:00.000Z'); // 2026-12-21 10:00 Asia/Ho_Chi_Minh

  it('tracks foreground_seconds monotonically, increments launch_count only on app focus switches, prunes >30d, and saves atomically', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kidsguard-win-state-'));
    const stateFile = path.join(tmpDir, 'usage-state.json');
    try {
      const state = createEmptyUsageState();
      // Add an expired day > 30 days old to verify retention pruning
      state.days['2026-11-01'] = {
        'win:chrome': {
          package_name: 'win:chrome',
          app_name: 'Google Chrome',
          foreground_seconds: 600,
          launch_count: 2,
          last_seen_at: '2026-11-01T10:00:00.000Z',
        },
      };

      // Consecutive samples on Chrome -> seconds add up, launch_count stays 1
      recordForegroundSample(state, {
        foreground: { package_name: 'win:chrome', app_name: 'Google Chrome' },
        deltaSeconds: 10,
        timeZone: 'Asia/Ho_Chi_Minh',
        now: fixedNow,
      });
      recordForegroundSample(state, {
        foreground: { package_name: 'win:chrome', app_name: 'Google Chrome' },
        deltaSeconds: 15,
        timeZone: 'Asia/Ho_Chi_Minh',
        now: fixedNow,
      });
      assert.equal(state.days['2026-12-21']['win:chrome'].foreground_seconds, 25);
      assert.equal(state.days['2026-12-21']['win:chrome'].launch_count, 1);

      // Switch to VS Code -> launch_count = 1
      recordForegroundSample(state, {
        foreground: { package_name: 'win:code', app_name: 'VS Code' },
        deltaSeconds: 30,
        timeZone: 'Asia/Ho_Chi_Minh',
        now: fixedNow,
      });
      // Switch back to Chrome -> launch_count increments to 2
      recordForegroundSample(state, {
        foreground: { package_name: 'win:chrome', app_name: 'Google Chrome' },
        deltaSeconds: 20,
        timeZone: 'Asia/Ho_Chi_Minh',
        now: fixedNow,
      });
      assert.equal(state.days['2026-12-21']['win:chrome'].foreground_seconds, 45);
      assert.equal(state.days['2026-12-21']['win:chrome'].launch_count, 2);

      // System process sample is ignored and resets active focus
      const sysRes = recordForegroundSample(state, {
        foreground: { package_name: 'win:explorer', app_name: 'Windows Explorer' },
        deltaSeconds: 5,
        timeZone: 'Asia/Ho_Chi_Minh',
        now: fixedNow,
      });
      assert.equal(sysRes.recorded, false);
      assert.equal(sysRes.reason, 'system_process');
      assert.equal(state.last_active_package, null);

      // Monotonic merge never decreases existing totals
      mergeSnapshotsIntoState(
        state,
        [
          {
            date: '2026-12-21',
            package_name: 'win:chrome',
            app_name: 'Google Chrome',
            foreground_seconds: 10, // lower than 45 -> must keep 45
            launch_count: 5, // higher than 2 -> must become 5
          },
          {
            date: '2026-12-20',
            package_name: 'win:robloxplayerbeta',
            app_name: 'Roblox',
            foreground_seconds: 1800,
            launch_count: 3,
          },
        ],
        { now: fixedNow }
      );
      assert.equal(state.days['2026-12-21']['win:chrome'].foreground_seconds, 45);
      assert.equal(state.days['2026-12-21']['win:chrome'].launch_count, 5);

      saveUsageState(stateFile, state, { timeZone: 'Asia/Ho_Chi_Minh', now: fixedNow });
      assert.deepEqual(fs.readdirSync(tmpDir), ['usage-state.json']); // atomic write, 0 stray .tmp

      const reloaded = loadUsageState(stateFile);
      assert.equal(reloaded.days['2026-11-01'], undefined); // pruned > 30d

      const extracted = extractSnapshotsFromState(reloaded, {
        days: 7,
        timeZone: 'Asia/Ho_Chi_Minh',
        now: fixedNow,
      });
      assert.deepEqual(extracted, [
        {
          date: '2026-12-20',
          package_name: 'win:robloxplayerbeta',
          app_name: 'Roblox',
          foreground_seconds: 1800,
          launch_count: 3,
        },
        {
          date: '2026-12-21',
          package_name: 'win:chrome',
          app_name: 'Google Chrome',
          foreground_seconds: 45,
          launch_count: 5,
        },
        {
          date: '2026-12-21',
          package_name: 'win:code',
          app_name: 'VS Code',
          foreground_seconds: 30,
          launch_count: 1,
        },
      ]);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('parses --import JSON in snapshots-object, array-with-minutes, and state-file formats with MAX-dedupe and NUL rejection', () => {
    const arrayJson = JSON.stringify([
      { date: '2026-12-21', process_name: 'chrome.exe', minutes: 25, launch_count: 4 },
      { date: '2026-12-21', process_name: 'chrome', foreground_seconds: 1800, launch_count: 2 },
      { process_name: 'Zalo', foreground_seconds: 600, launches: 3 },
      { date: '2026-12-21', process_name: 'explorer', foreground_seconds: 500 },
    ]);

    const parsed = parseWindowsImportJson(arrayJson, {
      timeZone: 'Asia/Ho_Chi_Minh',
      now: fixedNow,
    });
    assert.deepEqual(parsed, [
      {
        date: '2026-12-21',
        package_name: 'win:chrome',
        app_name: 'Google Chrome',
        foreground_seconds: 1800,
        launch_count: 4,
      },
      {
        date: '2026-12-21',
        package_name: 'win:zalo',
        app_name: 'Zalo',
        foreground_seconds: 600,
        launch_count: 3,
      },
    ]);

    const stateFormatJson = JSON.stringify({
      version: 1,
      days: {
        '2026-12-20': {
          'win:discord': {
            package_name: 'win:discord',
            app_name: 'Discord',
            foreground_seconds: 900,
            launch_count: 2,
          },
        },
      },
    });
    const fromState = parseWindowsImportJson(stateFormatJson, {
      timeZone: 'Asia/Ho_Chi_Minh',
      now: fixedNow,
    });
    assert.equal(fromState.length, 1);
    assert.equal(fromState[0].package_name, 'win:discord');

    assert.throws(() => parseWindowsImportJson('{"snapshots":[]}\0'), /NUL/);
    assert.throws(() => parseWindowsImportJson('not-json'), /không phải JSON/);
  });
});

describe('windows-bridge CLI args, sync orchestration, watch loop & diagnose', () => {
  it('applies defaults and validates all CLI flags strictly', () => {
    const defaults = parseCliArgs([]);
    assert.deepEqual(defaults, {
      pairCode: null,
      apiUrl: DEFAULT_API_URL,
      tokenFile: DEFAULT_TOKEN_FILE,
      stateFile: DEFAULT_STATE_FILE,
      deviceName: null,
      timeZone: null,
      days: DEFAULT_DAYS,
      watchSeconds: null,
      sampleSeconds: DEFAULT_SAMPLE_SECONDS,
      importFile: null,
      dryRun: false,
      diagnose: false,
      includeSystem: false,
      help: false,
    });

    const custom = parseCliArgs([
      '--pair-code',
      'wxyz 1234',
      '--api=https://guard.example.com/',
      '--token-file',
      './win-tok.json',
      '--state-file',
      './win-state.json',
      '--import',
      './in.json',
      '--device-name',
      'Laptop Của Bé',
      '--timezone',
      'Asia/Ho_Chi_Minh',
      '--days',
      '10',
      '--watch',
      '60',
      '--sample',
      '5',
      '--dry-run',
      '--diagnose',
      '--include-system',
      '-h',
    ]);
    assert.equal(custom.pairCode, 'WXYZ-1234');
    assert.equal(custom.apiUrl, 'https://guard.example.com');
    assert.equal(custom.deviceName, 'Laptop Của Bé');
    assert.equal(custom.timeZone, 'Asia/Ho_Chi_Minh');
    assert.equal(custom.days, 10);
    assert.equal(custom.watchSeconds, 60);
    assert.equal(custom.sampleSeconds, 5);
    assert.equal(custom.dryRun, true);
    assert.equal(custom.diagnose, true);
    assert.equal(custom.includeSystem, true);
    assert.equal(custom.help, true);

    assert.throws(() => parseCliArgs(['--sample', '0']), /--sample/);
    assert.throws(() => parseCliArgs(['--sample', '61']), /--sample/);
    assert.throws(() => parseCliArgs(['--watch', '10']), /--watch/);
    assert.throws(() => parseCliArgs(['--timezone', 'Invalid/Zone']), /--timezone/);
    assert.throws(() => parseCliArgs(['--bad-flag']), /không được hỗ trợ/);
    assert.throws(() => parseCliArgs(['--diagnose=true']), /không nhận giá trị/);
  });

  it('pairs with platform=windows, persists state & token, chunks >48 KiB --import, handles 401/403, and runs watch loop', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kidsguard-win-sync-'));
    const tokenFile = path.join(tmpDir, 'win-token.json');
    const stateFile = path.join(tmpDir, 'win-state.json');
    const importFile = path.join(tmpDir, 'import.json');
    const now = new Date('2026-12-21T03:00:00.000Z');

    const mockTelemetryStdout = JSON.stringify({
      os: {
        productName: 'Windows 10 Home',
        displayVersion: '24H2',
        currentBuild: '26100',
        hostname: 'BE-LAPTOP',
      },
      batteries: [], // Desktop/nullable battery test
      foreground: {
        pid: 2222,
        processName: 'msedge',
        windowTitle: 'Khan Academy - Microsoft Edge',
        description: 'Microsoft Edge',
      },
      runningApps: [
        { pid: 2222, processName: 'msedge', windowTitle: 'Khan Academy', description: 'Microsoft Edge' },
        { pid: 3333, processName: 'Zalo', windowTitle: 'Zalo', description: 'Zalo' },
      ],
    });

    const mockExecFile = (cmd, args, _opts, cb) => {
      assert.equal(cmd, 'powershell.exe');
      assert.equal(args[0], '-NoProfile');
      assert.equal(args[1], '-NonInteractive');
      assert.equal(args[2], '-Command');
      cb(null, mockTelemetryStdout, '');
    };

    try {
      // 1. Dry-run writes zero files and makes zero HTTP calls
      let fetchCalled = 0;
      const dryRes = await runSyncOnce(
        parseCliArgs([
          '--token-file',
          tokenFile,
          '--state-file',
          stateFile,
          '--timezone',
          'Asia/Ho_Chi_Minh',
          '--dry-run',
        ]),
        {
          execFileImpl: mockExecFile,
          fetchImpl: async () => {
            fetchCalled += 1;
            throw new Error('dry-run must not fetch');
          },
          now,
          log: () => {},
        }
      );
      assert.equal(dryRes.dryRun, true);
      assert.equal(fetchCalled, 0);
      assert.equal(fs.existsSync(tokenFile), false);
      assert.equal(fs.existsSync(stateFile), false);
      assert.equal(dryRes.payload.battery_level, null);
      assert.equal(dryRes.payload.is_charging, null);
      assert.equal(dryRes.payload.snapshots[0].package_name, 'win:msedge');

      // 2. Pair + initial sync with platform: 'windows'
      const calls = [];
      const mockFetch = async (url, init) => {
        const body = init.body ? JSON.parse(init.body) : null;
        calls.push({ url, headers: init.headers, body, rawBytes: init.body ? Buffer.byteLength(init.body, 'utf8') : 0 });
        if (url.endsWith('/api/devices/pair')) {
          return {
            ok: true,
            status: 201,
            async json() {
              return {
                device: { id: '91', child_id: '7', name: 'BE-LAPTOP' },
                agent_token: 'win-secret-token-abc',
              };
            },
          };
        }
        if (url.endsWith('/api/usage')) {
          return {
            ok: true,
            status: 200,
            async json() {
              return {
                accepted: body.snapshots.length,
                ignored_stale: 0,
                alerts_created: 0,
                source_switched: true,
                device_id: '91',
                child_id: '7',
              };
            },
          };
        }
        if (url.endsWith('/api/health')) {
          return { ok: true, status: 200, async json() { return { status: 'ok', db: 'ok' }; } };
        }
        throw new Error(`Unexpected URL ${url}`);
      };

      const pairSync = await runSyncOnce(
        parseCliArgs([
          '--pair-code',
          'ABCD-EFGH',
          '--token-file',
          tokenFile,
          '--state-file',
          stateFile,
          '--timezone',
          'Asia/Ho_Chi_Minh',
        ]),
        {
          execFileImpl: mockExecFile,
          fetchImpl: mockFetch,
          now,
          log: () => {},
        }
      );

      assert.equal(calls.length, 2);
      assert.equal(calls[0].body.platform, 'windows');
      assert.equal(calls[0].body.os_version, 'Windows 11 Home 24H2 (26100)');
      assert.equal(calls[0].body.agent_version, AGENT_VERSION);
      assert.equal(calls[1].headers.Authorization, 'Bearer win-secret-token-abc');
      assert.equal(pairSync.result.accepted, 1);
      assert.equal(loadTokenFile(tokenFile).platform, 'windows');

      // 3. Large --import exceeding 48 KiB splits cleanly into <=48 KiB batches
      const bigImport = {
        snapshots: Array.from({ length: 420 }, (_, i) => ({
          date: '2026-12-21',
          process_name: `educational_windows_application_module_number_${String(i).padStart(4, '0')}`,
          app_name: `Phần mềm học tập Windows số ${i}`,
          foreground_seconds: 60 + i,
          launch_count: 1,
        })),
      };
      fs.writeFileSync(importFile, JSON.stringify(bigImport), 'utf8');

      calls.length = 0;
      const importRes = await runSyncOnce(
        parseCliArgs([
          '--import',
          importFile,
          '--token-file',
          tokenFile,
          '--state-file',
          stateFile,
          '--timezone',
          'Asia/Ho_Chi_Minh',
        ]),
        {
          execFileImpl: mockExecFile,
          fetchImpl: mockFetch,
          now,
          log: () => {},
        }
      );
      assert.ok(importRes.result.batches_sent >= 2);
      assert.equal(importRes.result.accepted, 420);
      for (const c of calls) {
        assert.ok(c.rawBytes <= MAX_PAYLOAD_BYTES, `Batch ${c.rawBytes} exceeded ${MAX_PAYLOAD_BYTES}`);
      }

      // 4. Diagnose check reports ready: true without leaking token
      const diagLogs = [];
      const diag = await runDiagnose(
        parseCliArgs(['--diagnose', '--token-file', tokenFile, '--state-file', stateFile]),
        {
          execFileImpl: mockExecFile,
          fetchImpl: async (url) => {
            if (url.endsWith('/api/health')) {
              return { ok: true, status: 200, async json() { return { status: 'ok', db: 'ok' }; } };
            }
            if (url.endsWith('/api/usage')) {
              return {
                ok: false,
                status: 400,
                async json() { return { error: { code: 'VALIDATION_ERROR' } }; },
              };
            }
            throw new Error(`Unexpected URL ${url}`);
          },
          platform: 'win32',
          log: (line) => diagLogs.push(line),
        }
      );
      assert.equal(diag.ready, true);
      assert.equal(diagLogs.some((l) => l.includes('win-secret-token-abc')), false);

      // 5. Watch loop handles 403 CHILD_PAUSED without aborting or wiping token file
      let watchFetches = 0;
      await runWatchLoop(
        parseCliArgs([
          '--watch',
          '30',
          '--sample',
          '5',
          '--token-file',
          tokenFile,
          '--state-file',
          stateFile,
          '--timezone',
          'Asia/Ho_Chi_Minh',
        ]),
        {
          execFileImpl: mockExecFile,
          fetchImpl: async () => {
            watchFetches += 1;
            return {
              ok: false,
              status: 403,
              statusText: 'Forbidden',
              async json() {
                return { error: { code: 'CHILD_PAUSED', message: 'Paused' } };
              },
            };
          },
          sleepImpl: async () => {},
          log: () => {},
          errorLog: () => {},
          maxTicks: 2,
        }
      );
      assert.equal(watchFetches, 1);
      assert.equal(loadTokenFile(tokenFile).agentToken, 'win-secret-token-abc');

      // 6. buildUsagePayload helper sanity
      const built = buildUsagePayload({
        snapshots: [{ date: '2026-12-21', package_name: 'win:chrome', foreground_seconds: 120 }],
        battery: { battery_level: 55, is_charging: false },
        osVersion: 'Windows 11 Pro 24H2 (26100)',
        now,
      });
      assert.equal(built.snapshots[0].app_name, 'Google Chrome');
      assert.equal(built.battery_level, 55);
      assert.equal(built.is_charging, false);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});

describe('windows-bridge live Windows host telemetry & static zero-shell-injection guard', () => {
  it('collects REAL non-mocked Windows telemetry on a Windows host', { skip: process.platform !== 'win32' }, async () => {
    const live = await collectWindowsTelemetry();
    assert.equal(typeof live.hostname, 'string');
    assert.ok(live.hostname.length > 0, 'Expected non-empty real hostname');
    assert.match(live.osVersion, /^Windows\b/i);
    assert.ok(
      live.battery.battery_level === null ||
        (Number.isInteger(live.battery.battery_level) &&
          live.battery.battery_level >= 0 &&
          live.battery.battery_level <= 100)
    );
    assert.ok(live.battery.is_charging === null || typeof live.battery.is_charging === 'boolean');
    assert.equal(Array.isArray(live.runningApps), true);
  });

  it('uses strictly execFile (zero exec/execSync/shell:true) across bridge-client, adb-bridge, and windows-bridge', () => {
    const files = [
      'server/src/scripts/lib/bridge-client.js',
      'server/src/scripts/adb-bridge.js',
      'server/src/scripts/windows-bridge.js',
    ];
    for (const rel of files) {
      const fullPath = path.resolve(import.meta.dirname, '../..', rel);
      const src = fs.readFileSync(fullPath, 'utf8');
      assert.equal(/\bexecSync\s*\(/.test(src), false, `Forbidden execSync in ${rel}`);
      assert.equal(/(?<![A-Za-z0-9_.])exec\s*\(/.test(src), false, `Forbidden exec() in ${rel}`);
      assert.equal(/\bshell\s*:\s*true\b/.test(src), false, `Forbidden shell:true in ${rel}`);
    }
  });
});
