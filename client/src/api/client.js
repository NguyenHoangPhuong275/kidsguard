let csrfToken = null;
let onUnauthorizedCallback = null;

const MUTATING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
const DEFAULT_TIMEOUT_MS = 15_000;

class ApiError extends Error {
  constructor(status, code, message, details = []) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export function setCsrfToken(token) {
  csrfToken = token || null;
}

export function getCsrfToken() {
  return csrfToken;
}

export function setOnUnauthorized(handler) {
  onUnauthorizedCallback = typeof handler === 'function' ? handler : null;
}

const API_FIELD_LABELS = {
  display_name: 'Tên hiển thị',
  google_email: 'Email tài khoản Google',
  birth_year: 'Năm sinh',
  timezone: 'Múi giờ',
  primary_source: 'Nguồn dữ liệu mặc định',
  primary_source_locked: 'Khóa nguồn tự động',
  name: 'Tên hiển thị',
  target_package: 'Mã gói ứng dụng',
  type: 'Loại quy tắc',
  'config.limit_minutes': 'Giới hạn phút',
  'config.minutes': 'Giới hạn phút',
  'config.start_time': 'Giờ bắt đầu',
  'config.start': 'Giờ bắt đầu',
  'config.end_time': 'Giờ kết thúc',
  'config.end': 'Giờ kết thúc',
  'config.days_of_week': 'Ngày áp dụng',
  'config.days': 'Ngày áp dụng',
  'config.chat_id': 'Mã phòng chat',
  'config.url': 'Địa chỉ nhận thông báo',
  'config.profile_id': 'Mã hồ sơ NextDNS',
  'config.base_url': 'Địa chỉ AdGuard Home',
  'config.username': 'Tên đăng nhập',
  'config.client_filter': 'Bộ lọc thiết bị',
  secret: 'Khóa kết nối',
  enabled: 'Trạng thái kích hoạt',
  days: 'Số ngày đồng bộ',
  child_id: 'Hồ sơ trẻ',
  code: 'Mã ghép nối',
  device_name: 'Tên thiết bị',
  platform: 'Nền tảng thiết bị',
  os_version: 'Phiên bản hệ điều hành',
  agent_version: 'Phiên bản ứng dụng đồng bộ',
  reported_at: 'Thời điểm ghi nhận',
  battery_level: 'Mức pin',
  is_charging: 'Trạng thái sạc',
  snapshots: 'Dữ liệu sử dụng',
};

function mapApiFieldLabel(field) {
  if (!field) return '';
  const raw = String(field).trim();
  const normalized = raw.replace(/^\/+/, '').replace(/^body\./, '').replace(/\//g, '.');
  return API_FIELD_LABELS[normalized] || API_FIELD_LABELS[raw] || raw;
}

export function formatApiError(err, fallback = 'Đã xảy ra lỗi.') {
  if (!err) return fallback;
  if (Array.isArray(err.details) && err.details.length > 0) {
    const detailText = err.details
      .map((d) => {
        const label = mapApiFieldLabel(d.field);
        return label ? `${label}: ${d.message}` : d.message;
      })
      .filter(Boolean)
      .join('; ');
    if (detailText) return `${err.message || fallback} (${detailText})`;
  }
  return err.message || fallback;
}

function encodeId(id) {
  return encodeURIComponent(String(id));
}

function buildQuery(paramsObj) {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(paramsObj)) {
    if (value !== undefined && value !== null && value !== '') {
      params.set(key, String(value));
    }
  }
  const qs = params.toString();
  return qs ? `?${qs}` : '';
}

function combineSignals(callerSignal, timeoutMs) {
  if (callerSignal?.aborted) {
    return {
      signal: callerSignal,
      cleanup() {},
    };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new Error('REQUEST_TIMEOUT')), timeoutMs);

  const onCallerAbort = () => controller.abort(callerSignal.reason);
  if (callerSignal) {
    callerSignal.addEventListener('abort', onCallerAbort, { once: true });
  }

  return {
    signal: controller.signal,
    cleanup() {
      clearTimeout(timer);
      if (callerSignal) {
        callerSignal.removeEventListener('abort', onCallerAbort);
      }
    },
  };
}

export async function apiRequest(
  path,
  { method = 'GET', body, signal, timeoutMs = DEFAULT_TIMEOUT_MS, skipAuthRedirect = false } = {}
) {
  if (!signal?.aborted && typeof navigator !== 'undefined' && navigator.onLine === false) {
    throw new ApiError(
      0,
      'NETWORK_OFFLINE',
      'Không có kết nối mạng. Kiểm tra Wi-Fi hoặc dữ liệu di động và thử lại.'
    );
  }

  const upperMethod = method.toUpperCase();
  const headers = { Accept: 'application/json' };

  if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }
  if (MUTATING_METHODS.has(upperMethod) && csrfToken) {
    headers['X-CSRF-Token'] = csrfToken;
  }

  const { signal: mergedSignal, cleanup } = combineSignals(signal, timeoutMs);
  let res;
  let payload = null;
  try {
    try {
      res = await fetch(path, {
        method: upperMethod,
        headers,
        credentials: 'same-origin',
        body: body !== undefined ? JSON.stringify(body) : undefined,
        signal: mergedSignal,
      });
    } catch (err) {
      if (signal?.aborted) {
        throw err;
      }
      if (mergedSignal.aborted) {
        throw new ApiError(0, 'REQUEST_TIMEOUT', 'Yêu cầu quá thời gian chờ. Vui lòng thử lại.');
      }
      throw new ApiError(0, 'NETWORK_ERROR', 'Không thể kết nối máy chủ. Kiểm tra mạng và thử lại.');
    }

    if (res.status === 204) {
      return null;
    }

    const contentType = res.headers.get('content-type') || '';
    if (contentType.includes('application/json')) {
      try {
        payload = await res.json();
      } catch (err) {
        if (signal?.aborted) {
          throw err;
        }
        if (mergedSignal.aborted) {
          throw new ApiError(0, 'REQUEST_TIMEOUT', 'Yêu cầu quá thời gian chờ. Vui lòng thử lại.');
        }
        payload = null;
      }
    }
  } finally {
    cleanup();
  }

  if (!res.ok) {
    const errObj = payload?.error || {};
    const apiErr = new ApiError(
      res.status,
      errObj.code || 'HTTP_ERROR',
      errObj.message || `Yêu cầu thất bại (${res.status}).`,
      Array.isArray(errObj.details) ? errObj.details : []
    );

    if (res.status === 401 && !skipAuthRedirect && onUnauthorizedCallback) {
      csrfToken = null;
      onUnauthorizedCallback(apiErr);
    }

    throw apiErr;
  }

  if (payload === null) {
    throw new ApiError(res.status, 'INVALID_RESPONSE', 'Máy chủ trả về phản hồi không hợp lệ.');
  }

  return payload;
}

export const api = {
  getMe: ({ signal } = {}) => apiRequest('/api/me', { signal, skipAuthRedirect: true }),
  updateMe: (data) => apiRequest('/api/me', { method: 'PATCH', body: data }),
  deleteDemoData: () => apiRequest('/api/me/demo-data', { method: 'DELETE' }),
  deleteAccount: () => apiRequest('/api/me', { method: 'DELETE' }),
  logout: () => apiRequest('/api/auth/logout', { method: 'POST', skipAuthRedirect: true }),

  getOverview: ({ signal } = {}) => apiRequest('/api/overview', { signal }),

  getChildren: ({ signal } = {}) => apiRequest('/api/children', { signal }),
  createChild: (data) => apiRequest('/api/children', { method: 'POST', body: data }),
  getChild: (id, { signal } = {}) => apiRequest(`/api/children/${encodeId(id)}`, { signal }),
  updateChild: (id, data) =>
    apiRequest(`/api/children/${encodeId(id)}`, { method: 'PATCH', body: data }),
  deleteChild: (id) => apiRequest(`/api/children/${encodeId(id)}`, { method: 'DELETE' }),

  createPairingCode: (childId, { signal } = {}) =>
    apiRequest(`/api/children/${encodeId(childId)}/pairing-code`, {
      method: 'POST',
      body: {},
      signal,
    }),
  getChildDevices: (childId, { signal } = {}) =>
    apiRequest(`/api/children/${encodeId(childId)}/devices`, { signal }),
  revokeDevice: (deviceId) =>
    apiRequest(`/api/devices/${encodeId(deviceId)}`, { method: 'DELETE' }),

  getChildUsage: (id, { days, from, to, source, signal } = {}) =>
    apiRequest(`/api/children/${encodeId(id)}/usage${buildQuery({ days, from, to, source })}`, {
      signal,
    }),
  getChildApps: (id, { date, source, signal } = {}) =>
    apiRequest(`/api/children/${encodeId(id)}/apps${buildQuery({ date, source })}`, { signal }),

  getRules: (childId, { signal } = {}) =>
    apiRequest(`/api/rules${buildQuery({ childId })}`, { signal }),
  createRule: (data) => apiRequest('/api/rules', { method: 'POST', body: data }),
  updateRule: (id, data) =>
    apiRequest(`/api/rules/${encodeId(id)}`, { method: 'PATCH', body: data }),
  deleteRule: (id) => apiRequest(`/api/rules/${encodeId(id)}`, { method: 'DELETE' }),

  getAlerts: ({ childId, isRead, page = 1, limit = 20, signal } = {}) =>
    apiRequest(
      `/api/alerts${buildQuery({
        page,
        limit,
        childId,
        isRead: isRead === 'true' || isRead === 'false' ? isRead : undefined,
      })}`,
      { signal }
    ),
  markAlertRead: (id) =>
    apiRequest(`/api/alerts/${encodeId(id)}/read`, { method: 'PATCH' }),
  markAllAlertsRead: (childId) =>
    apiRequest('/api/alerts/read-all', {
      method: 'POST',
      body: childId ? { childId: String(childId) } : {},
    }),

  listConnectors: ({ type, childId, signal } = {}) =>
    apiRequest(`/api/connectors${buildQuery({ type, childId })}`, { signal }),
  createConnector: (data) =>
    apiRequest('/api/connectors', { method: 'POST', body: data }),
  updateConnector: (id, data) =>
    apiRequest(`/api/connectors/${encodeId(id)}`, { method: 'PATCH', body: data }),
  deleteConnector: (id) =>
    apiRequest(`/api/connectors/${encodeId(id)}`, { method: 'DELETE' }),
  testConnector: (id) =>
    apiRequest(`/api/connectors/${encodeId(id)}/test`, { method: 'POST', body: {} }),
  syncConnector: (id, { days } = {}) =>
    apiRequest(`/api/connectors/${encodeId(id)}/sync`, {
      method: 'POST',
      body: days !== undefined ? { days } : {},
    }),
  listConnectorDeliveries: (id, { signal } = {}) =>
    apiRequest(`/api/connectors/${encodeId(id)}/deliveries`, { signal }),
};
