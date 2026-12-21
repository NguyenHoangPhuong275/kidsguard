import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';

import {
  AGENT_VERSION,
  DEFAULT_API_URL,
  DEFAULT_DAYS,
  DEFAULT_TOKEN_FILE,
  buildUsagePayload,
  connectWirelessAdb,
  formatDeviceName,
  formatOsVersion,
  isSystemPackage,
  loadTokenFile,
  parseAdbDevices,
  parseCliArgs,
  parseDumpsysBattery,
  parseDumpsysUsageStats,
  parseDurationToSeconds,
  resolveFriendlyAppName,
  runAdbCommand,
  runDiagnose,
  runSyncOnce,
  saveTokenFile,
  selectAdbDevice,
  validateAdbConnectTarget,
} from '../../server/src/scripts/adb-bridge.js';
import {
  MAX_PAYLOAD_BYTES,
  checkAgentToken,
  chunkSnapshots,
  pushUsageBatches,
  resolveCliArgv,
} from '../../server/src/scripts/lib/bridge-client.js';

describe('adb-bridge parseAdbDevices & selectAdbDevice', () => {
  it('parses adb devices -l output with daemon notices, USB, emulator, and Wi-Fi devices', () => {
    const stdout = [
      '* daemon not running; starting now at tcp:5037',
      '* daemon started successfully',
      'List of devices attached',
      'R5CX123456A            device product:e1qxxx model:SM-S921B device:e1q transport_id:1',
      'emulator-5554          device product:sdk_gphone64_x86_64 model:Pixel_7a device:emu64xa transport_id:2',
      '192.168.1.42:5555      unauthorized usb:1-1 transport_id:3',
      'OLD12345               offline',
      'LINUX999               no permissions (missing udev rules)',
      '',
    ].join('\r\n');

    const parsed = parseAdbDevices(stdout);
    assert.deepEqual(parsed, [
      { serial: 'R5CX123456A', state: 'device', model: 'SM-S921B' },
      { serial: 'emulator-5554', state: 'device', model: 'Pixel_7a' },
      { serial: '192.168.1.42:5555', state: 'unauthorized', model: null },
      { serial: 'OLD12345', state: 'offline', model: null },
      { serial: 'LINUX999', state: 'no permissions', model: null },
    ]);
  });

  it('auto-selects when exactly 1 device is online and gives clear Vietnamese guidance otherwise', () => {
    const oneOnline = [
      { serial: 'R5CX123', state: 'device', model: 'SM-S921B' },
      { serial: 'OLD1', state: 'offline', model: null },
    ];
    assert.deepEqual(selectAdbDevice(oneOnline), {
      serial: 'R5CX123',
      state: 'device',
      model: 'SM-S921B',
    });

    assert.throws(() => selectAdbDevice([]), /Không tìm thấy thiết bị Android/);

    assert.throws(
      () => selectAdbDevice([{ serial: 'USB1', state: 'unauthorized', model: null }]),
      /unauthorized.*Cho phép gỡ lỗi USB/i
    );

    const multi = [
      { serial: 'DEV1', state: 'device', model: 'Pixel_7a' },
      { serial: 'DEV2', state: 'device', model: 'SM-S921B' },
    ];
    assert.throws(() => selectAdbDevice(multi), /--serial/);
    assert.deepEqual(selectAdbDevice(multi, 'DEV2'), multi[1]);

    assert.throws(() => selectAdbDevice(multi, 'MISSING'), /Không tìm thấy thiết bị ADB/);
    assert.throws(
      () => selectAdbDevice([{ serial: 'USB1', state: 'unauthorized', model: null }], 'USB1'),
      /unauthorized/i
    );
  });

  it('reports friendly Vietnamese error when adb binary is missing (ENOENT)', async () => {
    await assert.rejects(
      () =>
        runAdbCommand(['devices', '-l'], {
          execFileImpl: (_cmd, _args, _opts, cb) => {
            const err = new Error('spawn adb ENOENT');
            err.code = 'ENOENT';
            cb(err, '', '');
          },
        }),
      /Không tìm thấy lệnh "adb" trong PATH/
    );
  });
});

describe('adb-bridge parseDumpsysBattery', () => {
  it('parses Android 11-15 dumpsys battery with USB/AC/Wireless/Dock powered, scaling, clamping, and status fallback', () => {
    const android15Usb = [
      'Current Battery Service state:',
      '  AC powered: false',
      '  USB powered: true',
      '  Wireless powered: false',
      '  Dock powered: false',
      '  status: 2',
      '  level: 84',
      '  scale: 100',
    ].join('\n');
    assert.deepEqual(parseDumpsysBattery(android15Usb), {
      battery_level: 84,
      is_charging: true,
    });

    const acPowered = '  AC powered: true\n  USB powered: false\n  level: 105\n  scale: 100\n';
    assert.deepEqual(parseDumpsysBattery(acPowered), {
      battery_level: 100,
      is_charging: true,
    });

    const wirelessScaled = [
      '  AC powered: false',
      '  USB powered: false',
      '  Wireless powered: true',
      '  level: 128',
      '  scale: 256',
    ].join('\n');
    assert.deepEqual(parseDumpsysBattery(wirelessScaled), {
      battery_level: 50,
      is_charging: true,
    });

    const discharging = [
      '  AC powered: false',
      '  USB powered: false',
      '  Wireless powered: false',
      '  level: 37',
      '  scale: 100',
    ].join('\n');
    assert.deepEqual(parseDumpsysBattery(discharging), {
      battery_level: 37,
      is_charging: false,
    });

    const statusOnly = '  status: 2\n  level: 61\n';
    assert.deepEqual(parseDumpsysBattery(statusOnly), {
      battery_level: 61,
      is_charging: true,
    });

    assert.deepEqual(parseDumpsysBattery(''), { battery_level: null, is_charging: null });
  });
});

describe('adb-bridge parseDurationToSeconds', () => {
  it('parses HH:MM:SS, MM:SS, unit strings, and integer milliseconds', () => {
    assert.equal(parseDurationToSeconds('01:02:03'), 3723);
    assert.equal(parseDurationToSeconds('1:05:20'), 3920);
    assert.equal(parseDurationToSeconds('12:30'), 750);
    assert.equal(parseDurationToSeconds('00:45'), 45);
    assert.equal(parseDurationToSeconds('"00:45:12"'), 2712);
    assert.equal(parseDurationToSeconds('1h2m3s'), 3723);
    assert.equal(parseDurationToSeconds('1h 2m 3s'), 3723);
    assert.equal(parseDurationToSeconds('+1h2m3s456ms'), 3723);
    assert.equal(parseDurationToSeconds('45s'), 45);
    assert.equal(parseDurationToSeconds('12m30s'), 750);
    assert.equal(parseDurationToSeconds('1d 02:00:00'), 93600);
    assert.equal(parseDurationToSeconds(120000), 120);
    assert.equal(parseDurationToSeconds('90000'), 90);
    assert.equal(parseDurationToSeconds('00:00'), 0);
    assert.equal(parseDurationToSeconds('0'), 0);
    assert.equal(parseDurationToSeconds(''), 0);
    assert.equal(parseDurationToSeconds('invalid'), 0);
    assert.equal(parseDurationToSeconds(-5000), 0);
  });
});

describe('adb-bridge resolveFriendlyAppName & system package filtering', () => {
  it('maps curated Vietnamese & global apps and builds clean fallback from package tail', () => {
    assert.equal(resolveFriendlyAppName('com.google.android.youtube'), 'YouTube');
    assert.equal(resolveFriendlyAppName('com.zhiliaoapp.musically'), 'TikTok');
    assert.equal(resolveFriendlyAppName('com.ss.android.ugc.trill'), 'TikTok');
    assert.equal(resolveFriendlyAppName('com.roblox.client'), 'Roblox');
    assert.equal(resolveFriendlyAppName('com.mojang.minecraftpe'), 'Minecraft');
    assert.equal(resolveFriendlyAppName('com.duolingo'), 'Duolingo');
    assert.equal(resolveFriendlyAppName('org.khanacademy.android'), 'Khan Academy');
    assert.equal(resolveFriendlyAppName('com.zing.zalo'), 'Zalo');
    assert.equal(resolveFriendlyAppName('com.facebook.katana'), 'Facebook');
    assert.equal(resolveFriendlyAppName('com.facebook.orca'), 'Messenger');
    assert.equal(resolveFriendlyAppName('com.android.chrome'), 'Chrome');
    assert.equal(resolveFriendlyAppName('com.instagram.android'), 'Instagram');
    assert.equal(resolveFriendlyAppName('com.spotify.music'), 'Spotify');
    assert.equal(resolveFriendlyAppName('com.garena.game.kgvn'), 'Liên Quân Mobile');
    assert.equal(resolveFriendlyAppName('com.dts.freefireth'), 'Free Fire');
    assert.equal(resolveFriendlyAppName('com.vng.pubgmobile'), 'PUBG Mobile');
    assert.equal(resolveFriendlyAppName('com.netflix.mediaclient'), 'Netflix');
    assert.equal(resolveFriendlyAppName('org.telegram.messenger'), 'Telegram');
    assert.equal(resolveFriendlyAppName('com.whatsapp'), 'WhatsApp');
    assert.equal(resolveFriendlyAppName('com.discord'), 'Discord');
    assert.equal(resolveFriendlyAppName('com.lemon.lvoverseas'), 'CapCut');
    assert.equal(resolveFriendlyAppName('com.mihoyo.genshinimpact'), 'Genshin Impact');

    // Custom override wins over curated map
    assert.equal(
      resolveFriendlyAppName('com.google.android.youtube', {
        'com.google.android.youtube': 'YouTube Học Tập',
      }),
      'YouTube Học Tập'
    );

    // Clean fallbacks skipping generic suffixes like .android / .app / .client
    assert.equal(resolveFriendlyAppName('com.example.study_buddy'), 'Study Buddy');
    assert.equal(resolveFriendlyAppName('org.acme.mathQuiz.android'), 'Math Quiz');
    assert.equal(resolveFriendlyAppName('com.vendor.my-flashcards.app'), 'My Flashcards');
  });

  it('filters Android system daemons, launchers, and IMEs without hiding Chrome, Samsung Internet, or YouTube', () => {
    assert.equal(isSystemPackage('android'), true);
    assert.equal(isSystemPackage('com.android.systemui'), true);
    assert.equal(isSystemPackage('com.google.android.gms'), true);
    assert.equal(isSystemPackage('com.android.vending'), true);
    assert.equal(isSystemPackage('com.android.settings'), true);
    assert.equal(isSystemPackage('com.google.android.apps.nexuslauncher'), true);
    assert.equal(isSystemPackage('com.sec.android.app.launcher'), true);
    assert.equal(isSystemPackage('com.miui.home'), true);
    assert.equal(isSystemPackage('com.google.android.inputmethod.latin'), true);
    assert.equal(isSystemPackage('com.samsung.android.honeyboard'), true);
    assert.equal(isSystemPackage('com.vng.inputmethod.labankey'), true);
    assert.equal(isSystemPackage('com.motorola.launcher3'), true);

    assert.equal(isSystemPackage('com.android.chrome'), false);
    assert.equal(isSystemPackage('com.sec.android.app.sbrowser'), false);
    assert.equal(isSystemPackage('com.google.android.youtube'), false);
    assert.equal(isSystemPackage('com.duolingo'), false);
    assert.equal(isSystemPackage('com.example.keyboardtrainer'), false);
  });
});

describe('adb-bridge parseDumpsysUsageStats (Android 11/13/14/15 fixtures)', () => {
  const fixedNow = new Date('2026-12-20T08:00:00.000Z'); // 2026-12-20 15:00 in Asia/Ho_Chi_Minh

  it('parses Android 14/15 In-memory + Database daily stats, ignores weekly/event-log, dedupes by MAX, clamps <=86400', () => {
    const android15Dump = [
      'user=0',
      '  In-memory daily stats',
      '  timeRange="2026-12-20 00:00:00 - 2026-12-20 14:32:10"',
      '    packages',
      '      package=com.google.android.youtube totalTimeUsed="00:35:00" lastTimeUsed="2026-12-20 14:20:00" totalTimeVisible="00:35:05" appLaunchCount=6',
      '      package=com.duolingo totalTimeUsed="20:00" lastTimeUsed="2026-12-20 10:15:00" appLaunchCount=3',
      '      package=com.android.systemui totalTimeUsed="04:10" lastTimeUsed="2026-12-20 14:32:00" appLaunchCount=0',
      '      package=com.roblox.client totalTimeUsed="00:00" appLaunchCount=1',
      '      package=com.mojang.minecraftpe totalTimeUsed="26:00:00" appLaunchCount=2',
      '    configurations',
      '      config=vi-rVN totalTime="05:00:00"',
      '    event-log',
      '      time="2026-12-20 14:20:00" type=ACTIVITY_RESUMED package=com.zing.zalo totalTimeUsed="99:00:00"',
      '  In-memory weekly stats',
      '  timeRange="2026-12-14 00:00:00 - 2026-12-20 14:32:10"',
      '    packages',
      '      package=com.google.android.youtube totalTimeUsed="09:00:00" appLaunchCount=80',
      '  Database stats',
      '    daily',
      '      timeRange="2026-12-20 00:00:00 - 2026-12-20 12:00:00"',
      '        packages',
      '          package=com.google.android.youtube totalTimeUsed="00:45:00" appLaunchCount=4',
      '      timeRange="2026-12-19 00:00:00 - 2026-12-19 23:59:59"',
      '        packages',
      '          package=com.zing.zalo totalTimeUsed="15:30" appLaunchCount=11',
      '          package=com.google.android.gms totalTimeUsed="01:00" appLaunchCount=0',
      '      timeRange="invalid-bucket"',
      '        packages',
      '          package=com.discord totalTimeUsed="02:00:00" appLaunchCount=9',
      '      timeRange="2026-12-10 00:00:00 - 2026-12-10 23:59:59"',
      '        packages',
      '          package=com.google.android.youtube totalTimeUsed="01:00:00" appLaunchCount=5',
      '    weekly',
      '      timeRange="2026-12-12 00:00:00 - 2026-12-19 00:00:00"',
      '        packages',
      '          package=com.zing.zalo totalTimeUsed="04:00:00" appLaunchCount=99',
    ].join('\n');

    const snapshots = parseDumpsysUsageStats(android15Dump, {
      timeZone: 'Asia/Ho_Chi_Minh',
      days: 7,
      now: fixedNow,
    });

    assert.deepEqual(snapshots, [
      {
        date: '2026-12-19',
        package_name: 'com.zing.zalo',
        app_name: 'Zalo',
        foreground_seconds: 930,
        launch_count: 11,
      },
      {
        date: '2026-12-20',
        package_name: 'com.mojang.minecraftpe',
        app_name: 'Minecraft',
        foreground_seconds: 86400, // clamped from 26h
        launch_count: 2,
      },
      {
        date: '2026-12-20',
        package_name: 'com.google.android.youtube',
        app_name: 'YouTube',
        foreground_seconds: 2700, // MAX(35m, 45m)
        launch_count: 6, // MAX(6, 4)
      },
      {
        date: '2026-12-20',
        package_name: 'com.duolingo',
        app_name: 'Duolingo',
        foreground_seconds: 1200,
        launch_count: 3,
      },
    ]);

    // includeSystem: true keeps systemui and gms
    const withSystem = parseDumpsysUsageStats(android15Dump, {
      timeZone: 'Asia/Ho_Chi_Minh',
      days: 7,
      now: fixedNow,
      includeSystem: true,
    });
    assert.equal(
      withSystem.some((s) => s.package_name === 'com.android.systemui' && s.foreground_seconds === 250),
      true
    );
    assert.equal(
      withSystem.some((s) => s.package_name === 'com.google.android.gms' && s.foreground_seconds === 60),
      true
    );
  });

  it('parses Android 11/13 type=DAILY, beginTime epoch-ms/US-slash/VN-slash, totalTime, totalTimeInForeground, unit durations, and days window', () => {
    // 2026-12-18T17:00:00.000Z == 2026-12-19 00:00:00+07:00 in Asia/Ho_Chi_Minh
    const epochMs = Date.parse('2026-12-18T17:00:00.000Z');
    const android11And13Dump = [
      `  type=DAILY beginTime=${epochMs} endTime=${epochMs + 86_400_000}`,
      '    packages',
      '      package=com.garena.game.kgvn totalTimeInForeground=1800000 count=4',
      '      package=com.android.chrome totalTime="12m30s" count=7',
      '      package=com.sec.android.app.launcher totalTime="05:00" count=12',
      '  type=MONTHLY beginTime="2026-12-01 00:00:00"',
      '    packages',
      '      package=com.garena.game.kgvn totalTimeInForeground=99999000 count=200',
      '  In-memory daily stats',
      '  timeRange="12/20/2026, 00:00:00 - 12/20/2026, 15:00:00"',
      '    packages',
      '      package=org.khanacademy.android totalTimeUsed="+1h2m3s" appLaunchCount=2',
      '  Daily stats',
      '  timeRange="18/12/2026 00:00:00 - 18/12/2026 23:59:59"',
      '    packages',
      '      package=com.custom.reading_app totalTime="45s" appLaunchCount=1',
      '  timeRange="2026-12-21 00:00:00 - 2026-12-21 01:00:00"',
      '    packages',
      '      package=com.discord totalTime="10:00" appLaunchCount=1',
    ].join('\n');

    const snapshots = parseDumpsysUsageStats(android11And13Dump, {
      timeZone: 'Asia/Ho_Chi_Minh',
      days: 7,
      now: fixedNow,
      appNamesMap: { 'com.custom.reading_app': 'Sách Thiếu Nhi' },
    });

    assert.deepEqual(snapshots, [
      {
        date: '2026-12-18',
        package_name: 'com.custom.reading_app',
        app_name: 'Sách Thiếu Nhi',
        foreground_seconds: 45,
        launch_count: 1,
      },
      {
        date: '2026-12-19',
        package_name: 'com.garena.game.kgvn',
        app_name: 'Liên Quân Mobile',
        foreground_seconds: 1800,
        launch_count: 4,
      },
      {
        date: '2026-12-19',
        package_name: 'com.android.chrome',
        app_name: 'Chrome',
        foreground_seconds: 750,
        launch_count: 7,
      },
      {
        date: '2026-12-20',
        package_name: 'org.khanacademy.android',
        app_name: 'Khan Academy',
        foreground_seconds: 3723,
        launch_count: 2,
      },
    ]);

    // days: 1 restricts strictly to today (2026-12-20)
    const todayOnly = parseDumpsysUsageStats(android11And13Dump, {
      timeZone: 'Asia/Ho_Chi_Minh',
      days: 1,
      now: fixedNow,
    });
    assert.equal(todayOnly.length, 1);
    assert.equal(todayOnly[0].date, '2026-12-20');
  });
});

describe('adb-bridge parseCliArgs', () => {
  it('applies defaults and validates all supported flags', () => {
    const defaults = parseCliArgs([]);
    assert.deepEqual(defaults, {
      pairCode: null,
      apiUrl: DEFAULT_API_URL,
      serial: null,
      connect: null,
      tokenFile: DEFAULT_TOKEN_FILE,
      days: DEFAULT_DAYS,
      watchSeconds: null,
      dryRun: false,
      diagnose: false,
      includeSystem: false,
      help: false,
    });

    const custom = parseCliArgs([
      '--pair-code',
      'abcd efgh',
      '--api=https://kidsguard.example.com/',
      '--serial',
      'R5CX123456A',
      '--token-file',
      './custom-token.json',
      '--days',
      '14',
      '--watch=60',
      '--dry-run',
      '--include-system',
      '-h',
    ]);
    assert.equal(custom.pairCode, 'ABCD-EFGH');
    assert.equal(custom.apiUrl, 'https://kidsguard.example.com');
    assert.equal(custom.serial, 'R5CX123456A');
    assert.equal(custom.tokenFile, path.resolve('./custom-token.json'));
    assert.equal(custom.days, 14);
    assert.equal(custom.watchSeconds, 60);
    assert.equal(custom.dryRun, true);
    assert.equal(custom.includeSystem, true);
    assert.equal(custom.help, true);
  });

  it('rejects unknown flags, invalid ranges, and malformed values cleanly', () => {
    assert.throws(() => parseCliArgs(['--unknown']), /Cờ không được hỗ trợ/);
    assert.throws(() => parseCliArgs(['positional']), /Tham số không hợp lệ/);
    assert.throws(() => parseCliArgs(['--days', '0']), /1\.\.14/);
    assert.throws(() => parseCliArgs(['--days', '15']), /1\.\.14/);
    assert.throws(() => parseCliArgs(['--days', '7.5']), /--days/);
    assert.throws(() => parseCliArgs(['--watch', '29']), /30 giây/);
    assert.throws(() => parseCliArgs(['--watch', 'abc']), /--watch/);
    assert.throws(() => parseCliArgs(['--api', 'ftp://bad.local']), /http:\/\/ hoặc https:\/\//);
    assert.throws(() => parseCliArgs(['--api', 'http://127.0.0.1:3000\0']), /Thiếu giá trị/);
    assert.throws(() => parseCliArgs(['--pair-code', 'SHORT']), /8 ký tự/);
    assert.throws(() => parseCliArgs(['--serial']), /Thiếu giá trị/);
    assert.throws(() => parseCliArgs(['--dry-run=true']), /không nhận giá trị/);
  });
});

describe('adb-bridge buildUsagePayload, metadata formatting & sync orchestration', () => {
  it('builds strict POST /api/usage payload with clamping, deduplication, and 500-item cap', () => {
    const now = new Date('2026-12-20T09:30:00.000Z');
    const payload = buildUsagePayload({
      snapshots: [
        {
          date: '2026-12-20',
          package_name: 'com.google.android.youtube',
          app_name: 'YouTube',
          foreground_seconds: 95000,
          launch_count: 150000,
        },
        {
          date: '2026-12-20',
          package_name: 'com.google.android.youtube',
          app_name: 'YouTube',
          foreground_seconds: 1000,
          launch_count: 5,
        },
        {
          date: 'invalid-date',
          package_name: 'com.ignored.app',
          app_name: 'Ignored',
          foreground_seconds: 60,
          launch_count: 1,
        },
      ],
      battery: { battery_level: 84.4, is_charging: true },
      osVersion: 'Android 15',
      agentVersion: AGENT_VERSION,
      now,
    });

    assert.deepEqual(payload, {
      reported_at: '2026-12-20T09:30:00.000Z',
      battery_level: 84,
      is_charging: true,
      os_version: 'Android 15',
      agent_version: AGENT_VERSION,
      snapshots: [
        {
          date: '2026-12-20',
          package_name: 'com.google.android.youtube',
          app_name: 'YouTube',
          foreground_seconds: 86400,
          launch_count: 100000,
        },
      ],
    });

    // Verify 500-item batch cap keeps most recent / highest usage entries
    const many = Array.from({ length: 520 }, (_, i) => ({
      date: i < 20 ? '2026-12-19' : '2026-12-20',
      package_name: `com.app.item${i}`,
      app_name: `Item ${i}`,
      foreground_seconds: 60 + i,
      launch_count: 1,
    }));
    const capped = buildUsagePayload({ snapshots: many, now });
    assert.equal(capped.snapshots.length, 500);
    assert.equal(capped.snapshots.every((s) => s.date === '2026-12-20'), true);
  });

  it('formats device metadata cleanly', () => {
    assert.equal(formatDeviceName('samsung', 'SM-S921B'), 'Samsung SM-S921B');
    assert.equal(formatDeviceName('Xiaomi', 'Xiaomi 14'), 'Xiaomi 14');
    assert.equal(formatDeviceName('', 'Pixel 7a'), 'Pixel 7a');
    assert.equal(formatOsVersion('15'), 'Android 15');
    assert.equal(formatOsVersion('Android 14'), 'Android 14');
    assert.equal(formatOsVersion(''), null);
  });

  it('pairs via POST /api/devices/pair, saves token file, pushes POST /api/usage, handles 401 & --dry-run', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kidsguard-adb-test-'));
    const tokenFile = path.join(tmpDir, 'token.json');
    try {
      const mockExecFile = (_cmd, adbArgs, _opts, cb) => {
        const joined = adbArgs.join(' ');
        if (joined === 'devices -l') {
          cb(null, 'List of devices attached\nR5CX123 device model:SM-S921B\n', '');
        } else if (joined.endsWith('getprop ro.product.manufacturer')) {
          cb(null, 'samsung\n', '');
        } else if (joined.endsWith('getprop ro.product.model')) {
          cb(null, 'SM-S921B\n', '');
        } else if (joined.endsWith('getprop ro.build.version.release')) {
          cb(null, '15\n', '');
        } else if (joined.endsWith('getprop persist.sys.timezone')) {
          cb(null, 'Asia/Ho_Chi_Minh\n', '');
        } else if (joined.endsWith('dumpsys battery')) {
          cb(null, 'AC powered: false\nUSB powered: true\nlevel: 88\nscale: 100\n', '');
        } else if (joined.endsWith('dumpsys usagestats')) {
          cb(
            null,
            [
              'In-memory daily stats',
              'timeRange="2026-12-20 00:00:00 - 2026-12-20 15:00:00"',
              '  packages',
              '    package=com.google.android.youtube totalTimeUsed="00:35:00" appLaunchCount=5',
              '    package=com.duolingo totalTimeUsed="20:00" appLaunchCount=2',
            ].join('\n'),
            ''
          );
        } else {
          cb(new Error(`Unexpected adb args: ${joined}`));
        }
      };

      const now = new Date('2026-12-20T08:00:00.000Z');
      const logs = [];

      // 0. Missing token file without --pair-code fails with clear Vietnamese guidance
      assert.throws(() => loadTokenFile(tokenFile), /Chưa tìm thấy tệp token/);

      // 1. Dry-run makes zero fetch calls and does not write token file
      let fetchCalls = 0;
      const dryRes = await runSyncOnce(
        parseCliArgs(['--pair-code', 'ABCD-EFGH', '--token-file', tokenFile, '--dry-run']),
        {
          execFileImpl: mockExecFile,
          fetchImpl: async () => {
            fetchCalls += 1;
            throw new Error('fetch should not be called in dry-run');
          },
          now,
          log: (line) => logs.push(line),
        }
      );
      assert.equal(dryRes.dryRun, true);
      assert.equal(fetchCalls, 0);
      assert.equal(fs.existsSync(tokenFile), false);
      assert.equal(dryRes.payload.snapshots.length, 2);

      // 2. Pair + immediate usage sync
      const calls = [];
      const mockFetch = async (url, init) => {
        calls.push({ url, headers: init.headers, body: JSON.parse(init.body) });
        if (url.endsWith('/api/devices/pair')) {
          return {
            ok: true,
            status: 201,
            async json() {
              return {
                device: { id: '42', child_id: '7', name: 'Samsung SM-S921B' },
                agent_token: 'secret-token-xyz',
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
                accepted: 2,
                ignored_stale: 0,
                source_switched: true,
                alerts_created: 1,
                device_id: '42',
                child_id: '7',
              };
            },
          };
        }
        throw new Error(`Unexpected URL: ${url}`);
      };

      const pairSyncRes = await runSyncOnce(
        parseCliArgs([
          '--pair-code',
          'ABCD-EFGH',
          '--api',
          'http://127.0.0.1:3000',
          '--token-file',
          tokenFile,
        ]),
        {
          hasExplicitApi: true,
          execFileImpl: mockExecFile,
          fetchImpl: mockFetch,
          now,
          log: (line) => logs.push(line),
        }
      );

      assert.equal(calls.length, 2);
      assert.equal(calls[0].url, 'http://127.0.0.1:3000/api/devices/pair');
      assert.deepEqual(calls[0].body, {
        code: 'ABCD-EFGH',
        device_name: 'Samsung SM-S921B',
        platform: 'android',
        os_version: 'Android 15',
        agent_version: AGENT_VERSION,
      });
      assert.equal(calls[1].url, 'http://127.0.0.1:3000/api/usage');
      assert.equal(calls[1].headers.Authorization, 'Bearer secret-token-xyz');
      assert.equal(calls[1].body.battery_level, 88);
      assert.equal(calls[1].body.is_charging, true);
      assert.equal(calls[1].body.snapshots.length, 2);
      assert.equal(pairSyncRes.result.accepted, 2);
      assert.equal(pairSyncRes.result.source_switched, true);
      assert.equal(pairSyncRes.result.alerts_created, 1);

      // Verify persisted token file round-trip
      const saved = loadTokenFile(tokenFile);
      assert.deepEqual(saved, {
        apiUrl: 'http://127.0.0.1:3000',
        deviceId: '42',
        childId: '7',
        deviceName: 'Samsung SM-S921B',
        agentToken: 'secret-token-xyz',
      });

      // 3. Subsequent sync without --pair-code loads saved token file
      calls.length = 0;
      await runSyncOnce(parseCliArgs(['--token-file', tokenFile]), {
        execFileImpl: mockExecFile,
        fetchImpl: mockFetch,
        now,
        log: () => {},
      });
      assert.equal(calls.length, 1);
      assert.equal(calls[0].url, 'http://127.0.0.1:3000/api/usage');
      assert.equal(calls[0].headers.Authorization, 'Bearer secret-token-xyz');

      // 4. Revoked token 401 surfaces clear Vietnamese message & status metadata
      await assert.rejects(
        () =>
          runSyncOnce(parseCliArgs(['--token-file', tokenFile]), {
            execFileImpl: mockExecFile,
            fetchImpl: async () => ({
              ok: false,
              status: 401,
              statusText: 'Unauthorized',
              async json() {
                return {
                  error: {
                    code: 'INVALID_AGENT_TOKEN',
                    message: 'Token không hợp lệ.',
                  },
                };
              },
            }),
            now,
            log: () => {},
          }),
        (err) => {
          assert.equal(err.statusCode, 401);
          assert.equal(err.apiCode, 'INVALID_AGENT_TOKEN');
          assert.match(err.message, /thu hồi/);
          return true;
        }
      );

      // 5. Token file helper save/load nested dir check
      const tokenFile2 = path.join(tmpDir, 'nested', 'token2.json');
      saveTokenFile(tokenFile2, saved);
      assert.equal(loadTokenFile(tokenFile2).agentToken, 'secret-token-xyz');
      // Verify atomic write left zero stray .tmp files
      const nestedEntries = fs.readdirSync(path.dirname(tokenFile2));
      assert.deepEqual(nestedEntries, ['token2.json']);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});

describe('adb-bridge Android 10-16 edge cases, wireless --connect, --diagnose & bridge-client resilience', () => {
  const fixedNow = new Date('2026-12-20T08:00:00.000Z'); // 2026-12-20 15:00 in Asia/Ho_Chi_Minh

  it('parses Android 10-16 quoted package=, comma fields, multi-line records, localized dates, timezone boundaries & lastTimeUsed fallback', () => {
    // 2026-12-19 23:59:55+07:00 -> 2026-12-20 23:59:55+07:00 (clock-skew midnight bucket for Dec 20)
    const skewBeginMs = Date.parse('2026-12-19T16:59:55.000Z');
    const skewEndMs = skewBeginMs + 86_400_000;

    const edgeDump = [
      'user=0',
      '  Interval DAILY',
      // Quoted package + comma separated + zero totalTimeUsed falling back to non-zero totalTimeInForeground
      '  timeRange="2026-12-19 23:59:55 - 2026-12-20 14:30:00"',
      '    packages',
      '      package="com.google.android.youtube", totalTimeUsed="00:00", totalTimeInForeground="00:25:00", appLaunchCount=4',
      // Multi-line package entry
      '      package="com.duolingo"',
      '        totalTimeUsed="15:00"',
      '        lastTimeUsed="2026-12-20 13:10:00"',
      '        appLaunchCount=3',
      // Vietnamese ICU localized date
      '  timeRange="19 thg 12, 2026 00:00:00 - 19 thg 12, 2026 23:59:59"',
      '    packages',
      '      package=com.zing.zalo totalTime="10:00" appLaunchCount=2',
      // European dotted date DD.MM.YYYY
      '  timeRange="18.12.2026 00:00:00 - 18.12.2026 23:59:59"',
      '    packages',
      '      package=com.roblox.client totalTime="30:00" count=5',
      // CJK localized date
      '  timeRange="2026年12月17日 00:00:00 - 2026年12月17日 23:59:59"',
      '    packages',
      '      package=com.discord totalTime="12:00" appLaunchCount=1',
      // ISO with space + UTC offset crossing into next day in Asia/Ho_Chi_Minh (17:30Z == 00:30+07 on Dec 20)
      '  beginTime="2026-12-19 17:30:00+00:00"',
      '    packages',
      '      package=org.telegram.messenger totalTime="08:00" appLaunchCount=2',
      // Epoch-ms clock-skew midnight boundary -> midpoint is Dec 20
      `  type=DAILY beginTime=${skewBeginMs} endTime=${skewEndMs}`,
      '    packages',
      '      package=com.spotify.music totalTimeInForeground=600000 appLaunchCount=1',
      // Flat daily section without timeRange/beginTime header -> uses lastTimeUsed fallback
      '  Daily stats:',
      '    packages',
      '      package=com.netflix.mediaclient totalTimeUsed="18:00" lastTimeUsed="14:20:00 16/12/2026" appLaunchCount=2',
      '      package=com.whatsapp totalTimeUsed="05:00" lastTimeUsed="1970-01-01 07:00:00" appLaunchCount=1',
    ].join('\n');

    const snapshots = parseDumpsysUsageStats(edgeDump, {
      timeZone: 'Asia/Ho_Chi_Minh',
      days: 7,
      now: fixedNow,
    });

    assert.deepEqual(snapshots, [
      {
        date: '2026-12-16',
        package_name: 'com.netflix.mediaclient',
        app_name: 'Netflix',
        foreground_seconds: 1080,
        launch_count: 2,
      },
      {
        date: '2026-12-17',
        package_name: 'com.discord',
        app_name: 'Discord',
        foreground_seconds: 720,
        launch_count: 1,
      },
      {
        date: '2026-12-18',
        package_name: 'com.roblox.client',
        app_name: 'Roblox',
        foreground_seconds: 1800,
        launch_count: 5,
      },
      {
        date: '2026-12-19',
        package_name: 'com.zing.zalo',
        app_name: 'Zalo',
        foreground_seconds: 600,
        launch_count: 2,
      },
      {
        date: '2026-12-20',
        package_name: 'com.google.android.youtube',
        app_name: 'YouTube',
        foreground_seconds: 1500,
        launch_count: 4,
      },
      {
        date: '2026-12-20',
        package_name: 'com.duolingo',
        app_name: 'Duolingo',
        foreground_seconds: 900,
        launch_count: 3,
      },
      {
        date: '2026-12-20',
        package_name: 'com.spotify.music',
        app_name: 'Spotify',
        foreground_seconds: 600,
        launch_count: 1,
      },
      {
        date: '2026-12-20',
        package_name: 'org.telegram.messenger',
        app_name: 'Telegram',
        foreground_seconds: 480,
        launch_count: 2,
      },
    ]);

    // Disambiguate ambiguous slash date range DD/MM/YYYY vs MM/DD/YYYY via consecutive day delta
    const slashRangeDump = [
      'In-memory daily stats',
      'timeRange="05/12/2026 00:00:00 - 06/12/2026 00:00:00"',
      '  packages',
      '    package=com.duolingo totalTimeUsed="10:00" appLaunchCount=1',
    ].join('\n');
    const dec5Now = new Date('2026-12-06T08:00:00.000Z');
    const disambiguated = parseDumpsysUsageStats(slashRangeDump, {
      timeZone: 'Asia/Ho_Chi_Minh',
      days: 7,
      now: dec5Now,
    });
    assert.equal(disambiguated.length, 1);
    assert.equal(disambiguated[0].date, '2026-12-05');
  });

  it('strictly validates --connect host:port and connects via execFile argument array (zero shell injection)', async () => {
    assert.equal(validateAdbConnectTarget('192.168.1.42:5555'), '192.168.1.42:5555');
    assert.equal(validateAdbConnectTarget('android-tablet.local:37421'), 'android-tablet.local:37421');
    assert.equal(validateAdbConnectTarget('[::1]:5555'), '[::1]:5555');
    assert.equal(validateAdbConnectTarget('[fe80::1]:5555'), '[fe80::1]:5555');

    // Reject shell injection, option injection, invalid ports/hosts, NUL bytes
    for (const bad of [
      '192.168.1.42:5555; whoami',
      '$(id):5555',
      '`id`:5555',
      '-e:5555',
      '--help:5555',
      '192.168.1.42',
      '192.168.1.42:0',
      '192.168.1.42:65536',
      '192.168.1.42:05555',
      '192.168.1.42:5555\0',
      'bad host:5555',
      'http://192.168.1.42:5555',
    ]) {
      assert.throws(() => validateAdbConnectTarget(bad), /--connect/);
    }

    const receivedCalls = [];
    const okExec = (cmd, args, _opts, cb) => {
      receivedCalls.push([cmd, args]);
      cb(null, 'connected to 192.168.1.42:5555\n', '');
    };
    const res = await connectWirelessAdb('192.168.1.42:5555', { execFileImpl: okExec });
    assert.equal(res.target, '192.168.1.42:5555');
    assert.deepEqual(receivedCalls, [['adb', ['connect', '192.168.1.42:5555']]]);

    await assert.rejects(
      () =>
        connectWirelessAdb('192.168.1.42:5555', {
          execFileImpl: (_cmd, _args, _opts, cb) =>
            cb(null, 'unable to connect to 192.168.1.42:5555: Connection refused\n', ''),
        }),
      /Không thể kết nối ADB không dây/
    );

    const parsedCli = parseCliArgs(['--connect', '192.168.1.42:5555', '--diagnose']);
    assert.equal(parsedCli.connect, '192.168.1.42:5555');
    assert.equal(parsedCli.diagnose, true);
  });

  it('runDiagnose checks adb binary, connected device states, /api/health, and token validity (incl. 403 CHILD_PAUSED)', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kidsguard-adb-diag-'));
    const tokenFile = path.join(tmpDir, 'token.json');
    try {
      saveTokenFile(tokenFile, {
        apiUrl: 'http://127.0.0.1:3000',
        deviceId: '42',
        childId: '7',
        deviceName: 'Pixel 8',
        agentToken: 'tok-live-123',
      });

      const mockExec = (_cmd, adbArgs, _opts, cb) => {
        const joined = adbArgs.join(' ');
        if (joined === 'version') {
          cb(null, 'Android Debug Bridge version 1.0.41\nVersion 35.0.2\n', '');
        } else if (joined === 'devices -l') {
          cb(
            null,
            'List of devices attached\nUSB1 device model:Pixel_8\nWIFI2 unauthorized\n',
            ''
          );
        } else {
          cb(new Error(`Unexpected adb args: ${joined}`));
        }
      };

      const logs = [];
      const diagOk = await runDiagnose(parseCliArgs(['--diagnose', '--token-file', tokenFile]), {
        execFileImpl: mockExec,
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
        log: (l) => logs.push(l),
      });

      assert.equal(diagOk.ready, true);
      assert.equal(diagOk.adb.available, true);
      assert.equal(diagOk.devices.onlineCount, 1);
      assert.equal(diagOk.devices.list.length, 2);
      assert.equal(diagOk.server.ok, true);
      assert.equal(diagOk.token.valid, true);
      // Verify token secret was NEVER logged
      assert.equal(logs.some((line) => line.includes('tok-live-123')), false);

      // Verify 403 CHILD_PAUSED preserves token validity
      const pausedProbe = await checkAgentToken({
        apiBase: 'http://127.0.0.1:3000',
        agentToken: 'tok-live-123',
        fetchImpl: async () => ({
          ok: false,
          status: 403,
          async json() {
            return { error: { code: 'CHILD_PAUSED', message: 'Paused' } };
          },
        }),
      });
      assert.equal(pausedProbe.valid, true);
      assert.equal(pausedProbe.paused, true);
      assert.equal(pausedProbe.code, 'CHILD_PAUSED');
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('pushUsageBatches chunks >500 items and <=48 KiB UTF-8 JSON, retries transient 5xx/network with exponential backoff, and stops on 401/403', async () => {
    const manySnapshots = Array.from({ length: 620 }, (_, i) => ({
      date: i < 310 ? '2026-12-19' : '2026-12-20',
      package_name: `com.kidsguard.long.educational.package.name.number_${String(i).padStart(4, '0')}`,
      app_name: `Ứng dụng học tập tiếng Việt mở rộng số ${i}`,
      foreground_seconds: 120 + i,
      launch_count: 1 + (i % 5),
    }));

    const sentPayloads = [];
    const sleepDelays = [];
    let firstBatchAttempts = 0;

    const totals = await pushUsageBatches({
      apiBase: 'http://127.0.0.1:3000',
      agentToken: 'secret-batch-tok',
      snapshots: manySnapshots,
      batteryLevel: 76,
      isCharging: false,
      osVersion: 'Android 15',
      agentVersion: AGENT_VERSION,
      now: fixedNow,
      baseDelayMs: 250,
      sleepImpl: async (ms) => {
        sleepDelays.push(ms);
      },
      fetchImpl: async (_url, init) => {
        const bytes = Buffer.byteLength(init.body, 'utf8');
        assert.ok(bytes <= MAX_PAYLOAD_BYTES, `Batch payload ${bytes} exceeded ${MAX_PAYLOAD_BYTES}`);
        const parsed = JSON.parse(init.body);
        assert.ok(parsed.snapshots.length <= 500);

        if (sentPayloads.length === 0) {
          firstBatchAttempts += 1;
          if (firstBatchAttempts === 1) {
            throw new Error('ECONNRESET');
          }
          if (firstBatchAttempts === 2) {
            return {
              ok: false,
              status: 503,
              statusText: 'Service Unavailable',
              async json() {
                return { error: { code: 'TEMPORARY_UNAVAILABLE', message: 'Retry me' } };
              },
            };
          }
        }

        sentPayloads.push(parsed);
        return {
          ok: true,
          status: 200,
          async json() {
            return {
              accepted: parsed.snapshots.length,
              ignored_stale: 0,
              alerts_created: 0,
              source_switched: false,
              device_id: '42',
              child_id: '7',
            };
          },
        };
      },
    });

    assert.equal(firstBatchAttempts, 3);
    assert.deepEqual(sleepDelays, [250, 500]); // exponential backoff: 250ms -> 500ms
    assert.ok(totals.batches_sent >= 3, `Expected >= 3 byte-aware batches, got ${totals.batches_sent}`);
    assert.equal(totals.snapshots_sent, 620);
    assert.equal(totals.accepted, 620);

    // Non-retryable 403 CHILD_PAUSED fails immediately in 1 attempt with actionable message
    let pausedCalls = 0;
    await assert.rejects(
      () =>
        pushUsageBatches({
          apiBase: 'http://127.0.0.1:3000',
          agentToken: 'secret-batch-tok',
          snapshots: manySnapshots.slice(0, 1),
          sleepImpl: async () => {},
          fetchImpl: async () => {
            pausedCalls += 1;
            return {
              ok: false,
              status: 403,
              statusText: 'Forbidden',
              async json() {
                return { error: { code: 'CHILD_PAUSED', message: 'Paused' } };
              },
            };
          },
        }),
      (err) => {
        assert.equal(err.statusCode, 403);
        assert.equal(err.apiCode, 'CHILD_PAUSED');
        assert.match(err.message, /tạm dừng/);
        assert.equal(err.message.includes('secret-batch-tok'), false);
        return true;
      }
    );
    assert.equal(pausedCalls, 1);

    // chunkSnapshots byte cap unit check
    const tinyChunks = chunkSnapshots(manySnapshots.slice(0, 30), {
      maxItems: 500,
      maxBytes: 2048,
      envelopeBytes: 256,
    });
    assert.ok(tinyChunks.length > 1);
    assert.equal(tinyChunks.reduce((n, c) => n + c.length, 0), 30);

    // PowerShell 5.1 npm_config_* flag recovery helper
    const recovered = resolveCliArgv(['ABCD-EFGH'], {
      booleanFlags: ['dry-run', 'diagnose'],
      valueFlags: ['pair-code', 'days'],
      env: {
        npm_lifecycle_event: 'adb:sync',
        npm_config_dry_run: 'true',
        npm_config_pair_code: 'true',
        npm_config_days: '7',
      },
    });
    assert.deepEqual(recovered, ['--dry-run', '--days', '7', '--pair-code', 'ABCD-EFGH']);
  });
});
