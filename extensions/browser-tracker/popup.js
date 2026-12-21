import {
  DEFAULT_API_BASE,
  formatDurationVi,
  formatPairingCode,
  isValidPairingCode,
  normalizeApiBase,
} from './lib/tracker.js';

const els = {
  statusPill: document.getElementById('status-pill'),
  globalBanner: document.getElementById('global-banner'),
  viewUnpaired: document.getElementById('view-unpaired'),
  viewPaired: document.getElementById('view-paired'),
  pairForm: document.getElementById('pair-form'),
  inputApiBase: document.getElementById('input-api-base'),
  inputDeviceName: document.getElementById('input-device-name'),
  inputPairCode: document.getElementById('input-pair-code'),
  errorApiBase: document.getElementById('error-api-base'),
  errorDeviceName: document.getElementById('error-device-name'),
  errorPairCode: document.getElementById('error-pair-code'),
  btnPair: document.getElementById('btn-pair'),
  pairedDeviceName: document.getElementById('paired-device-name'),
  pairedDeviceOs: document.getElementById('paired-device-os'),
  todayTotal: document.getElementById('today-total'),
  liveDot: document.getElementById('live-dot'),
  liveLabel: document.getElementById('live-label'),
  lastSyncText: document.getElementById('last-sync-text'),
  todayDateChip: document.getElementById('today-date-chip'),
  topSitesList: document.getElementById('top-sites-list'),
  topSitesEmpty: document.getElementById('top-sites-empty'),
  unpairConfirm: document.getElementById('unpair-confirm'),
  btnUnpairCancel: document.getElementById('btn-unpair-cancel'),
  btnUnpairConfirm: document.getElementById('btn-unpair-confirm'),
  btnSync: document.getElementById('btn-sync'),
  btnUnpair: document.getElementById('btn-unpair'),
};

let isBusy = false;
let formInitialized = false;

function sendBackgroundMessage(type, payload = undefined) {
  return new Promise((resolve) => {
    chrome.runtime.sendMessage({ type, payload }, (response) => {
      if (chrome.runtime.lastError) {
        resolve({
          ok: false,
          error: 'Không thể giao tiếp với tiến trình nền của tiện ích.',
        });
        return;
      }
      resolve(response || { ok: false, error: 'Không nhận được phản hồi.' });
    });
  });
}

function showBanner(message, tone = 'danger') {
  if (!message) {
    els.globalBanner.hidden = true;
    els.globalBanner.textContent = '';
    els.globalBanner.className = 'kg-banner';
    return;
  }
  els.globalBanner.textContent = message;
  els.globalBanner.className = `kg-banner kg-banner--${tone}`;
  els.globalBanner.hidden = false;
}

function clearFieldErrors() {
  const pairs = [
    [els.inputApiBase, els.errorApiBase],
    [els.inputDeviceName, els.errorDeviceName],
    [els.inputPairCode, els.errorPairCode],
  ];
  for (const [input, errEl] of pairs) {
    input.removeAttribute('aria-invalid');
    input.removeAttribute('aria-describedby');
    errEl.textContent = '';
    errEl.hidden = true;
  }
}

function setFieldError(input, errEl, message) {
  input.setAttribute('aria-invalid', 'true');
  input.setAttribute('aria-describedby', errEl.id);
  errEl.textContent = message;
  errEl.hidden = false;
  input.focus();
}

function formatSyncTimestamp(iso) {
  if (!iso) return 'Chưa đồng bộ';
  const dt = new Date(iso);
  if (!Number.isFinite(dt.getTime())) return 'Chưa đồng bộ';
  const hh = String(dt.getHours()).padStart(2, '0');
  const mm = String(dt.getMinutes()).padStart(2, '0');
  const dd = String(dt.getDate()).padStart(2, '0');
  const mo = String(dt.getMonth() + 1).padStart(2, '0');
  return `${hh}:${mm} · ${dd}/${mo}`;
}

function formatDisplayDate(isoDate) {
  if (typeof isoDate !== 'string' || !isoDate.includes('-')) return '';
  const [y, m, d] = isoDate.split('-');
  return `${d}/${m}/${y}`;
}

function renderTopSites(sites) {
  els.topSitesList.replaceChildren();
  if (!Array.isArray(sites) || sites.length === 0) {
    els.topSitesEmpty.hidden = false;
    return;
  }
  els.topSitesEmpty.hidden = true;

  const maxSeconds = sites[0]?.foregroundSeconds || 1;
  for (const site of sites) {
    const li = document.createElement('li');
    li.className = 'kg-site';

    const row = document.createElement('div');
    row.className = 'kg-site__row';

    const nameWrap = document.createElement('div');
    nameWrap.className = 'kg-site__name-wrap';

    const nameSpan = document.createElement('span');
    nameSpan.className = 'kg-site__name';
    nameSpan.textContent = site.appName;
    nameWrap.appendChild(nameSpan);

    if (site.domain && site.domain.toLowerCase() !== site.appName.toLowerCase()) {
      const domainSpan = document.createElement('span');
      domainSpan.className = 'kg-site__domain';
      domainSpan.textContent = site.domain;
      nameWrap.appendChild(domainSpan);
    }

    const timeSpan = document.createElement('span');
    timeSpan.className = 'kg-site__time kg-num';
    timeSpan.textContent = formatDurationVi(site.foregroundSeconds);

    row.appendChild(nameWrap);
    row.appendChild(timeSpan);

    const bar = document.createElement('div');
    bar.className = 'kg-site__bar';
    const fill = document.createElement('div');
    fill.className = 'kg-site__fill';
    const widthPct = Math.max(4, Math.round((site.foregroundSeconds / maxSeconds) * 100));
    fill.style.width = `${widthPct}%`;
    bar.appendChild(fill);

    li.appendChild(row);
    li.appendChild(bar);
    els.topSitesList.appendChild(li);
  }
}

function renderStatus(status, { preserveBanner = false } = {}) {
  const { config, sync, active, today, browserInfo } = status;
  const isPaired = config.status === 'paired' && config.hasToken;
  const isRevoked = config.status === 'revoked';

  if (isPaired) {
    if (sync.lastSyncStatus === 'paused') {
      els.statusPill.textContent = 'Đang tạm dừng';
      els.statusPill.className = 'kg-pill kg-pill--warn';
    } else if (sync.lastSyncStatus === 'error') {
      els.statusPill.textContent = 'Lỗi đồng bộ';
      els.statusPill.className = 'kg-pill kg-pill--warn';
    } else {
      els.statusPill.textContent = 'Đã kết nối';
      els.statusPill.className = 'kg-pill kg-pill--safe';
    }
  } else if (isRevoked) {
    els.statusPill.textContent = 'Đã thu hồi';
    els.statusPill.className = 'kg-pill kg-pill--danger';
  } else {
    els.statusPill.textContent = 'Chưa ghép nối';
    els.statusPill.className = 'kg-pill kg-pill--muted';
  }

  if (!preserveBanner) {
    if (isRevoked) {
      showBanner(
        sync.lastError ||
          'Thiết bị này đã bị thu hồi trên KidsGuard. Vui lòng tạo mã mới và ghép nối lại.',
        'danger'
      );
    } else if (
      isPaired &&
      (sync.lastSyncStatus === 'error' || sync.lastSyncStatus === 'paused') &&
      sync.lastError
    ) {
      showBanner(sync.lastError, 'warn');
    } else {
      showBanner('');
    }
  }

  els.viewUnpaired.hidden = isPaired;
  els.viewPaired.hidden = !isPaired;
  els.unpairConfirm.hidden = true;

  if (!isPaired) {
    if (!formInitialized) {
      els.inputApiBase.value = config.apiBase || DEFAULT_API_BASE;
      els.inputDeviceName.value = config.deviceName || browserInfo?.defaultDeviceName || '';
      formInitialized = true;
    }
    return;
  }

  els.pairedDeviceName.textContent = config.deviceName || browserInfo?.defaultDeviceName || 'Trình duyệt';
  els.pairedDeviceOs.textContent = config.osVersion || browserInfo?.osVersion || '';
  els.todayTotal.textContent = formatDurationVi(today?.totalSeconds || 0);
  els.todayDateChip.textContent = formatDisplayDate(today?.date || '');

  if (active?.tracking && active.appName) {
    els.liveDot.className = 'kg-dot kg-dot--safe';
    els.liveLabel.textContent = `Đang theo dõi: ${active.appName}`;
  } else if (active?.idleState && active.idleState !== 'active') {
    els.liveDot.className = 'kg-dot kg-dot--muted';
    els.liveLabel.textContent = 'Tạm dừng vì không có tương tác';
  } else {
    els.liveDot.className = 'kg-dot kg-dot--muted';
    els.liveLabel.textContent = 'Đang tạm dừng (trang nội bộ hoặc cửa sổ nền)';
  }

  els.lastSyncText.textContent = formatSyncTimestamp(sync?.lastSyncAt);
  renderTopSites(today?.sites || []);
}

function setButtonsBusy(busy, labelOverrides = {}) {
  isBusy = busy;
  els.btnPair.disabled = busy;
  els.btnSync.disabled = busy;
  els.btnUnpair.disabled = busy;
  els.btnUnpairConfirm.disabled = busy;
  els.btnUnpairCancel.disabled = busy;

  els.btnPair.textContent = labelOverrides.pair || 'Ghép nối trình duyệt';
  els.btnSync.textContent = labelOverrides.sync || 'Đồng bộ ngay';
}

els.inputPairCode.addEventListener('input', () => {
  const formatted = formatPairingCode(els.inputPairCode.value);
  if (els.inputPairCode.value !== formatted) {
    els.inputPairCode.value = formatted;
  }
});

els.pairForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  if (isBusy) return;

  clearFieldErrors();
  showBanner('');

  const apiBaseInput = els.inputApiBase.value;
  const deviceNameInput = els.inputDeviceName.value.trim();
  const pairCodeInput = els.inputPairCode.value;

  try {
    normalizeApiBase(apiBaseInput);
  } catch (err) {
    setFieldError(els.inputApiBase, els.errorApiBase, err.message);
    return;
  }

  if (!deviceNameInput || deviceNameInput.length > 100) {
    setFieldError(
      els.inputDeviceName,
      els.errorDeviceName,
      'Tên thiết bị phải từ 1 đến 100 ký tự.'
    );
    return;
  }

  if (!isValidPairingCode(pairCodeInput)) {
    setFieldError(
      els.inputPairCode,
      els.errorPairCode,
      'Mã ghép nối phải gồm đúng 8 ký tự hợp lệ (dạng XXXX-XXXX).'
    );
    return;
  }

  setButtonsBusy(true, { pair: 'Đang ghép nối...' });
  const res = await sendBackgroundMessage('PAIR_DEVICE', {
    apiBase: apiBaseInput,
    deviceName: deviceNameInput,
    pairCode: pairCodeInput,
  });
  setButtonsBusy(false);

  if (!res.ok) {
    showBanner(res.error || 'Ghép nối không thành công.', 'danger');
    if (res.apiCode && res.apiCode.includes('PAIRING_CODE')) {
      setFieldError(els.inputPairCode, els.errorPairCode, res.error || 'Mã ghép nối không hợp lệ.');
    }
    return;
  }

  els.inputPairCode.value = '';
  if (res.status) {
    renderStatus(res.status, { preserveBanner: true });
  }
  if (res.syncOk) {
    showBanner('Đã ghép nối và đồng bộ dữ liệu trình duyệt thành công.', 'safe');
  } else if (res.syncError) {
    showBanner(`Đã ghép nối nhưng chưa thể đồng bộ ngay: ${res.syncError}`, 'warn');
  } else {
    showBanner('Đã ghép nối trình duyệt thành công.', 'safe');
  }
});

els.btnSync.addEventListener('click', async () => {
  if (isBusy) return;
  showBanner('');
  setButtonsBusy(true, { sync: 'Đang đồng bộ...' });
  const res = await sendBackgroundMessage('SYNC_NOW');
  setButtonsBusy(false);

  if (res.status) {
    renderStatus(res.status, { preserveBanner: true });
  }
  if (res.ok) {
    const accepted = res.result?.accepted ?? 0;
    showBanner(
      accepted > 0
        ? `Đồng bộ thành công (${accepted} mục đã cập nhật).`
        : 'Đã cập nhật trạng thái kết nối với KidsGuard.',
      'safe'
    );
  } else {
    showBanner(res.error || 'Không thể đồng bộ lúc này.', res.revoked ? 'danger' : 'warn');
  }
});

els.btnUnpair.addEventListener('click', () => {
  if (isBusy) return;
  els.unpairConfirm.hidden = false;
  els.btnUnpairCancel.focus();
});

els.btnUnpairCancel.addEventListener('click', () => {
  els.unpairConfirm.hidden = true;
  els.btnUnpair.focus();
});

els.btnUnpairConfirm.addEventListener('click', async () => {
  if (isBusy) return;
  setButtonsBusy(true);
  const res = await sendBackgroundMessage('UNPAIR');
  setButtonsBusy(false);
  formInitialized = false;
  if (res.status) {
    renderStatus(res.status, { preserveBanner: true });
  }
  showBanner('Đã ngắt kết nối trình duyệt khỏi KidsGuard.', 'safe');
});

async function initPopup() {
  const res = await sendBackgroundMessage('GET_STATUS');
  if (!res.ok || !res.status) {
    els.statusPill.textContent = 'Lỗi tải';
    els.statusPill.className = 'kg-pill kg-pill--danger';
    showBanner(res.error || 'Không thể tải trạng thái tiện ích.', 'danger');
    return;
  }
  renderStatus(res.status);
}

initPopup();
