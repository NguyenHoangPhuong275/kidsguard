import {
  AGENT_VERSION,
  DEFAULT_API_BASE,
  DEFAULT_IDLE_THRESHOLD_SECONDS,
  FLUSH_INTERVAL_MINUTES,
  SYNC_INTERVAL_MINUTES,
  createEmptyTrackerState,
  detectBrowserInfo,
  getTodaySummary,
  normalizeTrackedUrl,
  pairBrowserDevice,
  pauseTracking,
  recordElapsedSegment,
  resolveLocalTimeZone,
  syncUsageWithServer,
} from './lib/tracker.js';

const STORAGE_KEYS = Object.freeze({
  CONFIG: 'kg_config',
  TRACKER: 'kg_tracker',
  ACTIVE: 'kg_active',
  SYNC: 'kg_sync',
});

const ALARM_SYNC = 'kg-sync';
const ALARM_FLUSH = 'kg-flush';

// If the 1-minute flush alarm hasn't fired for > 5 minutes, the OS likely slept.
// Cap the stale sleep gap so closed-lid hours are never counted as active browsing.
const SLEEP_GAP_THRESHOLD_MS = 5 * 60 * 1000;
const SLEEP_GAP_CAP_MS = 60 * 1000;

function defaultConfig(browserInfo) {
  return {
    apiBase: DEFAULT_API_BASE,
    agentToken: null,
    deviceId: null,
    childId: null,
    deviceName: browserInfo.defaultDeviceName,
    osVersion: browserInfo.osVersion,
    browserName: browserInfo.browserName,
    status: 'unpaired', // 'unpaired' | 'paired' | 'revoked'
    pairedAt: null,
  };
}

function defaultActive() {
  return {
    url: null,
    tabId: null,
    windowId: null,
    startedAt: null,
    idleState: 'active',
    windowFocused: true,
  };
}

function defaultSync() {
  return {
    lastSyncAt: null,
    lastSyncStatus: 'idle', // 'idle' | 'ok' | 'paused' | 'error' | 'revoked'
    lastSyncSummary: null,
    lastError: null,
  };
}

async function resolveBrowserInfo() {
  let isBrave = false;
  try {
    if (globalThis.navigator?.brave && typeof globalThis.navigator.brave.isBrave === 'function') {
      isBrave = Boolean(await globalThis.navigator.brave.isBrave());
    }
  } catch {
    isBrave = false;
  }
  return detectBrowserInfo(
    globalThis.navigator?.userAgent || '',
    globalThis.navigator?.userAgentData || null,
    isBrave
  );
}

// Serialize storage mutations to prevent concurrent tab/window/alarm overwrites
let opChain = Promise.resolve();
function enqueue(task) {
  const next = opChain.then(task, task);
  opChain = next.catch(() => {});
  return next;
}

async function loadBundle() {
  const browserInfo = await resolveBrowserInfo();
  const raw = await chrome.storage.local.get([
    STORAGE_KEYS.CONFIG,
    STORAGE_KEYS.TRACKER,
    STORAGE_KEYS.ACTIVE,
    STORAGE_KEYS.SYNC,
  ]);

  const config = {
    ...defaultConfig(browserInfo),
    ...(raw[STORAGE_KEYS.CONFIG] || {}),
  };
  // Always keep detected OS/browser metadata fresh
  config.osVersion = browserInfo.osVersion;
  config.browserName = browserInfo.browserName;

  const tracker = raw[STORAGE_KEYS.TRACKER] || createEmptyTrackerState();
  const active = { ...defaultActive(), ...(raw[STORAGE_KEYS.ACTIVE] || {}) };
  const sync = { ...defaultSync(), ...(raw[STORAGE_KEYS.SYNC] || {}) };

  return { browserInfo, config, tracker, active, sync };
}

async function saveBundle({ config, tracker, active, sync }) {
  const patch = {};
  if (config !== undefined) patch[STORAGE_KEYS.CONFIG] = config;
  if (tracker !== undefined) patch[STORAGE_KEYS.TRACKER] = tracker;
  if (active !== undefined) patch[STORAGE_KEYS.ACTIVE] = active;
  if (sync !== undefined) patch[STORAGE_KEYS.SYNC] = sync;
  await chrome.storage.local.set(patch);
}

async function updateBadge(config, sync) {
  try {
    if (!chrome.action?.setBadgeText) return;
    if (config.status === 'revoked' || (config.status === 'paired' && sync.lastSyncStatus === 'error')) {
      await chrome.action.setBadgeBackgroundColor({ color: '#E11D48' });
      await chrome.action.setBadgeText({ text: '!' });
    } else {
      await chrome.action.setBadgeText({ text: '' });
    }
  } catch {
    // Ignore badge API errors on browsers without badge support
  }
}

async function ensureAlarms(isPaired) {
  try {
    chrome.idle?.setDetectionInterval?.(DEFAULT_IDLE_THRESHOLD_SECONDS);
  } catch {
    // Ignore if unavailable
  }
  await chrome.alarms.create(ALARM_FLUSH, { periodInMinutes: FLUSH_INTERVAL_MINUTES });
  if (isPaired) {
    await chrome.alarms.create(ALARM_SYNC, { periodInMinutes: SYNC_INTERVAL_MINUTES });
  } else {
    await chrome.alarms.clear(ALARM_SYNC);
  }
}

function flushActiveIntoTracker(bundle, nowMs) {
  const { config, tracker, active } = bundle;
  if (!active.url || !Number.isFinite(active.startedAt) || active.startedAt >= nowMs) {
    if (active.startedAt !== null && active.startedAt > nowMs) {
      active.startedAt = nowMs;
    }
    return;
  }

  if (active.idleState !== 'active' || !active.windowFocused) {
    active.startedAt = null;
    pauseTracking(tracker);
    return;
  }

  const elapsed = nowMs - active.startedAt;
  const effectiveEnd =
    elapsed > SLEEP_GAP_THRESHOLD_MS ? active.startedAt + SLEEP_GAP_CAP_MS : nowMs;

  recordElapsedSegment(tracker, {
    url: active.url,
    startMs: active.startedAt,
    endMs: effectiveEnd,
    timeZone: resolveLocalTimeZone(),
    ignoreOrigin: config.apiBase,
  });

  active.startedAt = nowMs;
}

async function queryFocusedActiveTab() {
  try {
    const win = await chrome.windows.getLastFocused({ populate: false });
    if (!win || !win.focused || win.id === chrome.windows.WINDOW_ID_NONE) {
      return { focused: false, tab: null, windowId: null };
    }
    const tabs = await chrome.tabs.query({ active: true, windowId: win.id });
    return { focused: true, tab: tabs[0] || null, windowId: win.id };
  } catch {
    return { focused: false, tab: null, windowId: null };
  }
}

async function refreshActiveTabLocked(nowMs = Date.now()) {
  const bundle = await loadBundle();
  flushActiveIntoTracker(bundle, nowMs);

  const { focused, tab, windowId } = await queryFocusedActiveTab();
  bundle.active.windowFocused = focused;

  if (!focused || bundle.active.idleState !== 'active' || !tab || !tab.url) {
    bundle.active.url = tab?.url || null;
    bundle.active.tabId = tab?.id ?? null;
    bundle.active.windowId = windowId;
    bundle.active.startedAt = null;
    pauseTracking(bundle.tracker);
  } else {
    const tracked = normalizeTrackedUrl(tab.url, { ignoreOrigin: bundle.config.apiBase });
    bundle.active.url = tab.url;
    bundle.active.tabId = tab.id ?? null;
    bundle.active.windowId = windowId;
    if (tracked) {
      bundle.active.startedAt = nowMs;
    } else {
      bundle.active.startedAt = null;
      pauseTracking(bundle.tracker);
    }
  }

  await saveBundle({ tracker: bundle.tracker, active: bundle.active });
  return bundle;
}

function buildPublicStatus(bundle, nowMs = Date.now()) {
  const { browserInfo, config, tracker, active, sync } = bundle;
  const today = getTodaySummary(tracker, {
    now: nowMs,
    timeZone: resolveLocalTimeZone(),
    limit: 6,
  });

  const activeTracked =
    active.windowFocused && active.idleState === 'active' && active.url
      ? normalizeTrackedUrl(active.url, { ignoreOrigin: config.apiBase })
      : null;

  return {
    config: {
      apiBase: config.apiBase,
      deviceId: config.deviceId,
      childId: config.childId,
      deviceName: config.deviceName,
      osVersion: config.osVersion,
      browserName: config.browserName,
      status: config.status,
      pairedAt: config.pairedAt,
      hasToken: Boolean(config.agentToken),
    },
    sync,
    active: {
      tracking: Boolean(activeTracked),
      appName: activeTracked?.appName || null,
      domain: activeTracked?.packageName?.replace(/^web:/, '') || null,
      idleState: active.idleState,
      windowFocused: active.windowFocused,
    },
    today,
    browserInfo,
  };
}

async function performSyncLocked(nowMs = Date.now()) {
  const bundle = await loadBundle();
  flushActiveIntoTracker(bundle, nowMs);

  if (bundle.config.status !== 'paired' || !bundle.config.agentToken) {
    await saveBundle({ tracker: bundle.tracker, active: bundle.active });
    return {
      ok: false,
      error: 'Trình duyệt chưa được ghép nối với KidsGuard.',
      status: buildPublicStatus(bundle, nowMs),
    };
  }

  try {
    const result = await syncUsageWithServer({
      apiBase: bundle.config.apiBase,
      agentToken: bundle.config.agentToken,
      state: bundle.tracker,
      now: new Date(nowMs),
      osVersion: bundle.config.osVersion,
      agentVersion: AGENT_VERSION,
    });

    bundle.sync = {
      lastSyncAt: new Date(nowMs).toISOString(),
      lastSyncStatus: 'ok',
      lastSyncSummary: {
        accepted: result.accepted,
        ignoredStale: result.ignoredStale,
        alertsCreated: result.alertsCreated,
        batches: result.batches,
        snapshotsSent: result.snapshotsSent,
      },
      lastError: null,
    };

    await saveBundle({ tracker: bundle.tracker, active: bundle.active, sync: bundle.sync });
    await updateBadge(bundle.config, bundle.sync);
    return { ok: true, result, status: buildPublicStatus(bundle, nowMs) };
  } catch (err) {
    if (err?.revoked || err?.statusCode === 401 || err?.apiCode === 'INVALID_AGENT_TOKEN') {
      bundle.config.agentToken = null;
      bundle.config.status = 'revoked';
      bundle.sync = {
        ...bundle.sync,
        lastSyncStatus: 'revoked',
        lastError: err.message,
      };
      await ensureAlarms(false);
      await saveBundle({
        config: bundle.config,
        tracker: bundle.tracker,
        active: bundle.active,
        sync: bundle.sync,
      });
      await updateBadge(bundle.config, bundle.sync);
      return {
        ok: false,
        revoked: true,
        error: err.message,
        status: buildPublicStatus(bundle, nowMs),
      };
    }

    if (err?.paused || (err?.statusCode === 403 && err?.apiCode === 'CHILD_PAUSED')) {
      // Keep agentToken and sync alarm intact while child profile is paused
      bundle.sync = {
        ...bundle.sync,
        lastSyncStatus: 'paused',
        lastError: err.message,
      };
      await saveBundle({ tracker: bundle.tracker, active: bundle.active, sync: bundle.sync });
      await updateBadge(bundle.config, bundle.sync);
      return {
        ok: false,
        paused: true,
        error: err.message,
        status: buildPublicStatus(bundle, nowMs),
      };
    }

    bundle.sync = {
      ...bundle.sync,
      lastSyncStatus: 'error',
      lastError: err?.message || 'Đồng bộ thất bại.',
    };
    await saveBundle({ tracker: bundle.tracker, active: bundle.active, sync: bundle.sync });
    await updateBadge(bundle.config, bundle.sync);
    return {
      ok: false,
      error: bundle.sync.lastError,
      status: buildPublicStatus(bundle, nowMs),
    };
  }
}

async function handlePairDevice(payload) {
  const nowMs = Date.now();
  const bundle = await loadBundle();
  flushActiveIntoTracker(bundle, nowMs);

  const paired = await pairBrowserDevice({
    apiBase: payload?.apiBase,
    pairCode: payload?.pairCode,
    deviceName: payload?.deviceName || bundle.browserInfo.defaultDeviceName,
    osVersion: bundle.browserInfo.osVersion,
    agentVersion: AGENT_VERSION,
  });

  bundle.config = {
    ...bundle.config,
    apiBase: paired.apiBase,
    agentToken: paired.agentToken,
    deviceId: String(paired.device.id),
    childId: String(paired.device.child_id),
    deviceName: paired.device.name || payload?.deviceName || bundle.browserInfo.defaultDeviceName,
    osVersion: bundle.browserInfo.osVersion,
    browserName: bundle.browserInfo.browserName,
    status: 'paired',
    pairedAt: new Date(nowMs).toISOString(),
  };

  bundle.sync = {
    lastSyncAt: null,
    lastSyncStatus: 'idle',
    lastSyncSummary: null,
    lastError: null,
  };

  await saveBundle({
    config: bundle.config,
    tracker: bundle.tracker,
    active: bundle.active,
    sync: bundle.sync,
  });
  await ensureAlarms(true);
  await updateBadge(bundle.config, bundle.sync);
  await refreshActiveTabLocked(Date.now());

  // Best-effort initial sync so device heartbeat & today's usage appear immediately
  const syncOutcome = await performSyncLocked(Date.now());
  return {
    ok: true,
    syncOk: syncOutcome.ok,
    syncError: syncOutcome.ok ? null : syncOutcome.error,
    status: syncOutcome.status,
  };
}

async function handleUnpair() {
  const nowMs = Date.now();
  const bundle = await loadBundle();
  flushActiveIntoTracker(bundle, nowMs);

  bundle.config = {
    ...bundle.config,
    agentToken: null,
    deviceId: null,
    childId: null,
    status: 'unpaired',
    pairedAt: null,
  };
  bundle.sync = defaultSync();

  await ensureAlarms(false);
  await saveBundle({
    config: bundle.config,
    tracker: bundle.tracker,
    active: bundle.active,
    sync: bundle.sync,
  });
  await updateBadge(bundle.config, bundle.sync);

  return { ok: true, status: buildPublicStatus(bundle, nowMs) };
}

async function handleGetStatus() {
  const nowMs = Date.now();
  const bundle = await loadBundle();
  flushActiveIntoTracker(bundle, nowMs);
  await saveBundle({ tracker: bundle.tracker, active: bundle.active });
  return { ok: true, status: buildPublicStatus(bundle, nowMs) };
}

// Register all MV3 event listeners synchronously at top level
chrome.runtime.onInstalled.addListener(() => {
  enqueue(async () => {
    const bundle = await loadBundle();
    await ensureAlarms(bundle.config.status === 'paired' && Boolean(bundle.config.agentToken));
    await updateBadge(bundle.config, bundle.sync);
    await refreshActiveTabLocked(Date.now());
  });
});

chrome.runtime.onStartup.addListener(() => {
  enqueue(async () => {
    const bundle = await loadBundle();
    await ensureAlarms(bundle.config.status === 'paired' && Boolean(bundle.config.agentToken));
    await updateBadge(bundle.config, bundle.sync);
    await refreshActiveTabLocked(Date.now());
  });
});

chrome.tabs.onActivated.addListener((activeInfo) => {
  enqueue(async () => {
    const nowMs = Date.now();
    const bundle = await loadBundle();
    flushActiveIntoTracker(bundle, nowMs);

    let tab = null;
    try {
      tab = await chrome.tabs.get(activeInfo.tabId);
    } catch {
      tab = null;
    }

    let focused = bundle.active.windowFocused;
    try {
      const win = await chrome.windows.get(activeInfo.windowId);
      focused = Boolean(win?.focused);
    } catch {
      focused = false;
    }

    bundle.active.windowFocused = focused;
    bundle.active.tabId = tab?.id ?? null;
    bundle.active.windowId = activeInfo.windowId;
    bundle.active.url = tab?.url || null;

    if (
      focused &&
      bundle.active.idleState === 'active' &&
      tab?.url &&
      normalizeTrackedUrl(tab.url, { ignoreOrigin: bundle.config.apiBase })
    ) {
      bundle.active.startedAt = nowMs;
    } else {
      bundle.active.startedAt = null;
      pauseTracking(bundle.tracker);
    }

    await saveBundle({ tracker: bundle.tracker, active: bundle.active });
  });
});

chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
  if (!changeInfo.url && changeInfo.status !== 'complete') return;
  if (!tab?.active) return;

  enqueue(async () => {
    const nowMs = Date.now();
    const bundle = await loadBundle();

    // Only react to the active tab in the currently focused window
    let focused = false;
    try {
      const win = await chrome.windows.get(tab.windowId);
      focused = Boolean(win?.focused);
    } catch {
      focused = false;
    }
    if (!focused) return;

    const nextUrl = changeInfo.url || tab.url || null;
    if (bundle.active.tabId === tabId && bundle.active.url === nextUrl && bundle.active.startedAt !== null) {
      return;
    }

    flushActiveIntoTracker(bundle, nowMs);
    bundle.active.windowFocused = true;
    bundle.active.tabId = tabId;
    bundle.active.windowId = tab.windowId;
    bundle.active.url = nextUrl;

    if (
      bundle.active.idleState === 'active' &&
      nextUrl &&
      normalizeTrackedUrl(nextUrl, { ignoreOrigin: bundle.config.apiBase })
    ) {
      bundle.active.startedAt = nowMs;
    } else {
      bundle.active.startedAt = null;
      pauseTracking(bundle.tracker);
    }

    await saveBundle({ tracker: bundle.tracker, active: bundle.active });
  });
});

chrome.tabs.onRemoved.addListener((tabId) => {
  enqueue(async () => {
    const nowMs = Date.now();
    const bundle = await loadBundle();
    if (bundle.active.tabId !== tabId) return;
    flushActiveIntoTracker(bundle, nowMs);
    bundle.active.tabId = null;
    bundle.active.url = null;
    bundle.active.startedAt = null;
    pauseTracking(bundle.tracker);
    await saveBundle({ tracker: bundle.tracker, active: bundle.active });
  });
});

chrome.windows.onFocusChanged.addListener((windowId) => {
  enqueue(async () => {
    const nowMs = Date.now();
    const bundle = await loadBundle();
    flushActiveIntoTracker(bundle, nowMs);

    if (windowId === chrome.windows.WINDOW_ID_NONE) {
      bundle.active.windowFocused = false;
      bundle.active.startedAt = null;
      pauseTracking(bundle.tracker);
      await saveBundle({ tracker: bundle.tracker, active: bundle.active });
      return;
    }

    let tab = null;
    try {
      const tabs = await chrome.tabs.query({ active: true, windowId });
      tab = tabs[0] || null;
    } catch {
      tab = null;
    }

    bundle.active.windowFocused = true;
    bundle.active.windowId = windowId;
    bundle.active.tabId = tab?.id ?? null;
    bundle.active.url = tab?.url || null;

    if (
      bundle.active.idleState === 'active' &&
      tab?.url &&
      normalizeTrackedUrl(tab.url, { ignoreOrigin: bundle.config.apiBase })
    ) {
      bundle.active.startedAt = nowMs;
    } else {
      bundle.active.startedAt = null;
      pauseTracking(bundle.tracker);
    }

    await saveBundle({ tracker: bundle.tracker, active: bundle.active });
  });
});

chrome.idle.onStateChanged.addListener((newState) => {
  enqueue(async () => {
    const nowMs = Date.now();
    const bundle = await loadBundle();
    flushActiveIntoTracker(bundle, nowMs);

    bundle.active.idleState = newState;

    if (newState !== 'active') {
      bundle.active.startedAt = null;
      pauseTracking(bundle.tracker);
      await saveBundle({ tracker: bundle.tracker, active: bundle.active });
      return;
    }

    // Returned to active: re-check current focused window and tab
    const { focused, tab, windowId } = await queryFocusedActiveTab();
    bundle.active.windowFocused = focused;
    bundle.active.windowId = windowId;
    bundle.active.tabId = tab?.id ?? null;
    bundle.active.url = tab?.url || null;

    if (focused && tab?.url && normalizeTrackedUrl(tab.url, { ignoreOrigin: bundle.config.apiBase })) {
      bundle.active.startedAt = nowMs;
    } else {
      bundle.active.startedAt = null;
      pauseTracking(bundle.tracker);
    }

    await saveBundle({ tracker: bundle.tracker, active: bundle.active });
  });
});

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === ALARM_FLUSH) {
    enqueue(async () => {
      const nowMs = Date.now();
      const bundle = await loadBundle();
      flushActiveIntoTracker(bundle, nowMs);
      await saveBundle({ tracker: bundle.tracker, active: bundle.active });
    });
    return;
  }

  if (alarm.name === ALARM_SYNC) {
    enqueue(async () => {
      await performSyncLocked(Date.now());
    });
  }
});

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (!message || typeof message.type !== 'string') {
    return false;
  }

  enqueue(async () => {
    try {
      switch (message.type) {
        case 'GET_STATUS':
          return await handleGetStatus();
        case 'PAIR_DEVICE':
          return await handlePairDevice(message.payload || {});
        case 'SYNC_NOW':
          return await performSyncLocked(Date.now());
        case 'UNPAIR':
          return await handleUnpair();
        default:
          return { ok: false, error: 'Yêu cầu không được hỗ trợ.' };
      }
    } catch (err) {
      return {
        ok: false,
        error: err?.message || 'Đã xảy ra lỗi không xác định.',
        apiCode: err?.apiCode || null,
        revoked: Boolean(err?.revoked),
      };
    }
  }).then(sendResponse);

  return true;
});

// Ensure idle threshold is set whenever service worker boots
try {
  chrome.idle?.setDetectionInterval?.(DEFAULT_IDLE_THRESHOLD_SECONDS);
} catch {
  // Ignore when unavailable
}
