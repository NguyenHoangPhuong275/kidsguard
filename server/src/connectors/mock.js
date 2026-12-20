import { getIsoWeekdayForDateString, shiftDateString } from '../lib/timezone.js';

const DEMO_CHILDREN_TEMPLATES = [
  {
    display_name: 'Minh Anh (Demo)',
    google_email: 'minhanh.demo@example.com',
    birth_year: 2015,
    device_name: 'Galaxy Tab A9 (Demo)',
    daily_limit_minutes: 90,
    watched_package: 'com.zhiliaoapp.musically',
    app_limit_package: 'com.google.android.youtube',
    app_limit_minutes: 45,
    apps: [
      {
        package_name: 'com.google.android.youtube',
        app_name: 'YouTube',
        base_seconds: 2700,
        variance: 1500,
        base_launches: 6,
      },
      {
        package_name: 'com.duolingo',
        app_name: 'Duolingo',
        base_seconds: 1500,
        variance: 600,
        base_launches: 3,
      },
      {
        package_name: 'com.roblox.client',
        app_name: 'Roblox',
        base_seconds: 1800,
        variance: 1200,
        base_launches: 4,
      },
      {
        package_name: 'com.zhiliaoapp.musically',
        app_name: 'TikTok',
        base_seconds: 900,
        variance: 600,
        base_launches: 3,
        only_recent_days: [0, 2, 5],
      },
      {
        package_name: 'org.khanacademy.android',
        app_name: 'Khan Academy',
        base_seconds: 1200,
        variance: 450,
        base_launches: 2,
      },
    ],
  },
  {
    display_name: 'Gia Huy (Demo)',
    google_email: 'giahuy.demo@example.com',
    birth_year: 2012,
    device_name: 'Pixel 7a (Demo)',
    daily_limit_minutes: 150,
    watched_package: 'com.dts.freefireth',
    app_limit_package: 'com.mojang.minecraftpe',
    app_limit_minutes: 60,
    apps: [
      {
        package_name: 'com.mojang.minecraftpe',
        app_name: 'Minecraft',
        base_seconds: 3000,
        variance: 1400,
        base_launches: 5,
      },
      {
        package_name: 'com.google.android.youtube',
        app_name: 'YouTube',
        base_seconds: 2400,
        variance: 1100,
        base_launches: 7,
      },
      {
        package_name: 'com.android.chrome',
        app_name: 'Chrome',
        base_seconds: 1600,
        variance: 700,
        base_launches: 8,
      },
      {
        package_name: 'com.spotify.music',
        app_name: 'Spotify',
        base_seconds: 1400,
        variance: 500,
        base_launches: 4,
      },
      {
        package_name: 'com.dts.freefireth',
        app_name: 'Free Fire',
        base_seconds: 1500,
        variance: 900,
        base_launches: 2,
        only_recent_days: [1, 4],
      },
    ],
  },
];

function deterministicFactor(childIdx, dayOffset, appIdx) {
  const seed = (childIdx + 1) * 31 + (dayOffset + 1) * 17 + (appIdx + 1) * 13;
  return ((seed * 9301 + 49297) % 233280) / 233280;
}

export function buildDemoSeedDataset(todayDateStr, days = 14) {
  return DEMO_CHILDREN_TEMPLATES.map((tpl, childIdx) => {
    const usageRows = [];
    for (let offset = days - 1; offset >= 0; offset -= 1) {
      const dateStr = shiftDateString(todayDateStr, -offset);
      const isWeekendBoost = getIsoWeekdayForDateString(dateStr) >= 6 ? 1.25 : 1.0;

      tpl.apps.forEach((app, appIdx) => {
        if (app.only_recent_days && !app.only_recent_days.includes(offset)) {
          return;
        }
        const factor = deterministicFactor(childIdx, offset, appIdx);
        // Ensure today (offset === 0) for child 0 triggers realistic limit/watched alerts
        let seconds = Math.round((app.base_seconds + factor * app.variance) * isWeekendBoost);
        if (offset === 0 && childIdx === 0 && app.package_name === 'com.google.android.youtube') {
          seconds = 3300; // 55m > 45m app_limit, helps push total > 90m daily_limit
        }
        seconds = Math.max(120, Math.min(seconds, 86400));
        const launches = Math.max(1, Math.round(app.base_launches + factor * 4));
        usageRows.push({
          date: dateStr,
          package_name: app.package_name,
          app_name: app.app_name,
          foreground_seconds: seconds,
          launch_count: launches,
        });
      });
    }

    const rules = [
      {
        type: 'daily_limit',
        target_package: null,
        config: { minutes: tpl.daily_limit_minutes, days: [1, 2, 3, 4, 5, 6, 7] },
        enabled: true,
      },
      {
        type: 'app_limit',
        target_package: tpl.app_limit_package,
        config: { minutes: tpl.app_limit_minutes },
        enabled: true,
      },
      {
        type: 'app_block',
        target_package: tpl.watched_package,
        config: {},
        enabled: true,
      },
      {
        type: 'bedtime',
        target_package: null,
        config: { start: '21:30', end: '06:30', days: [1, 2, 3, 4, 5] },
        enabled: true,
      },
    ];

    return {
      display_name: tpl.display_name,
      google_email: tpl.google_email,
      birth_year: tpl.birth_year,
      device_name: tpl.device_name,
      rules,
      usageRows,
    };
  });
}

export function getStatus() {
  return { provider: 'mock', mode: 'seed', supported: ['seed'] };
}
