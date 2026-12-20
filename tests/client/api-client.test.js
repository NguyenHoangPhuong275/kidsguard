import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  api,
  apiRequest,
  formatApiError,
  getCsrfToken,
  setCsrfToken,
  setOnUnauthorized,
} from '../../client/src/api/client.js';

describe('api/client.js wrapper', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    setCsrfToken(null);
    setOnUnauthorized(null);
  });

  it('attaches X-CSRF-Token on mutating requests, omits it on GET, and encodes path params', async () => {
    setCsrfToken('csrf-test-token');
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({ ok: true, status: 204, headers: new Headers() })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        headers: new Headers({ 'content-type': 'application/json' }),
        json: async () => ({ data: { id: '1' } }),
      });
    vi.stubGlobal('fetch', fetchMock);

    await apiRequest('/api/auth/logout', { method: 'POST' });
    const [, postInit] = fetchMock.mock.calls[0];
    expect(postInit.headers['X-CSRF-Token']).toBe('csrf-test-token');
    expect(postInit.headers['Content-Type']).toBeUndefined();
    expect(postInit.credentials).toBe('same-origin');

    await api.getChild('../../me');
    const [encodedUrl, getInit] = fetchMock.mock.calls[1];
    expect(encodedUrl).toBe('/api/children/..%2F..%2Fme');
    expect(getInit.headers['X-CSRF-Token']).toBeUndefined();
  });

  it('throws INVALID_RESPONSE on non-JSON 200 HTML fallback instead of returning null', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        headers: new Headers({ 'content-type': 'text/html' }),
      })
    );

    await expect(apiRequest('/api/overview')).rejects.toMatchObject({
      code: 'INVALID_RESPONSE',
    });
  });

  it('normalizes network failures into localized NETWORK_ERROR and formats field details', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')));
    await expect(apiRequest('/api/overview')).rejects.toMatchObject({
      status: 0,
      code: 'NETWORK_ERROR',
    });

    const msg = formatApiError({
      message: 'Dữ liệu không hợp lệ.',
      details: [{ field: 'minutes', message: 'Phải từ 1 đến 1440' }],
    });
    expect(msg).toContain('minutes: Phải từ 1 đến 1440');
  });

  it('invokes unauthorized handler and clears CSRF token on 401', async () => {
    setCsrfToken('csrf-token-active');
    const onUnauthorized = vi.fn();
    setOnUnauthorized(onUnauthorized);

    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: false,
        status: 401,
        headers: new Headers({ 'content-type': 'application/json' }),
        json: async () => ({
          error: { code: 'UNAUTHENTICATED', message: 'Expired', details: [] },
        }),
      })
    );

    await expect(apiRequest('/api/overview')).rejects.toThrow('Expired');
    expect(onUnauthorized).toHaveBeenCalledTimes(1);
    expect(getCsrfToken()).toBeNull();
  });

  it('skips unauthorized callback and preserves CSRF token when skipAuthRedirect is true', async () => {
    setCsrfToken('csrf-token-keep');
    const onUnauthorized = vi.fn();
    setOnUnauthorized(onUnauthorized);

    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: false,
        status: 401,
        headers: new Headers({ 'content-type': 'application/json' }),
        json: async () => ({
          error: { code: 'UNAUTHENTICATED', message: 'Not logged in', details: [] },
        }),
      })
    );

    await expect(apiRequest('/api/me', { skipAuthRedirect: true })).rejects.toMatchObject({
      status: 401,
      code: 'UNAUTHENTICATED',
      message: 'Not logged in',
    });
    expect(onUnauthorized).not.toHaveBeenCalled();
    expect(getCsrfToken()).toBe('csrf-token-keep');
  });

  it('normalizes non-JSON HTTP error responses into HTTP_ERROR with status fallback message', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: false,
        status: 502,
        headers: new Headers({ 'content-type': 'text/html' }),
        text: async () => '<html><body>502 Bad Gateway</body></html>',
      })
    );

    await expect(apiRequest('/api/overview')).rejects.toMatchObject({
      status: 502,
      code: 'HTTP_ERROR',
      message: 'Yêu cầu thất bại (502).',
      details: [],
    });
  });

  it('forwards caller AbortSignal to fetch and rethrows caller abort error directly', async () => {
    const controller = new AbortController();
    const abortErr = new DOMException('The operation was aborted.', 'AbortError');
    let passedSignal = null;

    vi.stubGlobal(
      'fetch',
      vi.fn((_url, init) => {
        passedSignal = init.signal;
        return new Promise((_resolve, reject) => {
          init.signal.addEventListener('abort', () => reject(abortErr), { once: true });
        });
      })
    );

    const pending = apiRequest('/api/overview', { signal: controller.signal });
    expect(passedSignal).toBeInstanceOf(AbortSignal);
    expect(passedSignal.aborted).toBe(false);

    controller.abort(abortErr);
    expect(passedSignal.aborted).toBe(true);
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
  });

  it('rethrows caller abort error when aborted while reading res.json()', async () => {
    const controller = new AbortController();
    const abortErr = new DOMException('Aborted during JSON parse', 'AbortError');
    let notifyJsonStarted;
    const jsonStarted = new Promise((resolve) => {
      notifyJsonStarted = resolve;
    });

    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        headers: new Headers({ 'content-type': 'application/json' }),
        json: () => {
          notifyJsonStarted();
          return new Promise((_resolve, reject) => {
            controller.signal.addEventListener('abort', () => reject(abortErr), { once: true });
          });
        },
      })
    );

    const pending = apiRequest('/api/overview', { signal: controller.signal });
    await jsonStarted;
    controller.abort(abortErr);

    await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
  });

  it('throws REQUEST_TIMEOUT when fetch exceeds timeoutMs', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn((_url, init) => {
        return new Promise((_resolve, reject) => {
          init.signal.addEventListener(
            'abort',
            () => reject(new DOMException('Aborted', 'AbortError')),
            { once: true }
          );
        });
      })
    );

    await expect(apiRequest('/api/overview', { timeoutMs: 15 })).rejects.toMatchObject({
      status: 0,
      code: 'REQUEST_TIMEOUT',
    });
  });

  it('throws REQUEST_TIMEOUT when res.json() stalls past timeoutMs', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn((_url, init) =>
        Promise.resolve({
          ok: true,
          status: 200,
          headers: new Headers({ 'content-type': 'application/json' }),
          json: () =>
            new Promise((_resolve, reject) => {
              init.signal.addEventListener(
                'abort',
                () => reject(new DOMException('Timed out reading JSON', 'AbortError')),
                { once: true }
              );
            }),
        })
      )
    );

    await expect(apiRequest('/api/overview', { timeoutMs: 15 })).rejects.toMatchObject({
      status: 0,
      code: 'REQUEST_TIMEOUT',
    });
  });

  it('api.logout passes skipAuthRedirect so a 401 does not fire unauthorized callback twice', async () => {
    setCsrfToken('csrf-logout-test');
    const onUnauthorized = vi.fn();
    setOnUnauthorized(onUnauthorized);

    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: false,
        status: 401,
        headers: new Headers({ 'content-type': 'application/json' }),
        json: async () => ({
          error: { code: 'UNAUTHENTICATED', message: 'Already signed out', details: [] },
        }),
      })
    );

    await expect(api.logout()).rejects.toMatchObject({
      status: 401,
      code: 'UNAUTHENTICATED',
    });
    expect(onUnauthorized).not.toHaveBeenCalled();
  });

  it('fast-fails with NETWORK_OFFLINE without calling fetch when navigator.onLine is false', async () => {
    vi.spyOn(window.navigator, 'onLine', 'get').mockReturnValue(false);
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    await expect(apiRequest('/api/overview')).rejects.toMatchObject({
      status: 0,
      code: 'NETWORK_OFFLINE',
      message: expect.stringContaining('Không có kết nối mạng'),
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('maps backend field keys to Vietnamese parent-facing labels in formatApiError with zero raw field leakage', () => {
    const formatted = formatApiError({
      message: 'Dữ liệu không hợp lệ.',
      details: [
        { field: 'target_package', message: 'Sai định dạng' },
        { field: 'display_name', message: 'Không được để trống' },
        { field: 'google_email', message: 'Email không hợp lệ' },
        { field: 'birth_year', message: 'Ngoài phạm vi' },
        { field: 'timezone', message: 'Múi giờ không hỗ trợ' },
        { field: 'body.primary_source', message: 'Nguồn không hợp lệ' },
        { field: '/config/limit_minutes', message: 'Phải từ 1 đến 1440' },
        { field: 'config.start_time', message: 'Thiếu giờ bắt đầu' },
        { field: 'config.end_time', message: 'Thiếu giờ kết thúc' },
        { field: 'config.days_of_week', message: 'Chọn ít nhất 1 ngày' },
        { field: 'child_id', message: 'Thiếu trẻ' },
      ],
    });

    expect(formatted).toContain('Mã gói ứng dụng: Sai định dạng');
    expect(formatted).toContain('Tên hiển thị: Không được để trống');
    expect(formatted).toContain('Email tài khoản Google: Email không hợp lệ');
    expect(formatted).toContain('Năm sinh: Ngoài phạm vi');
    expect(formatted).toContain('Múi giờ: Múi giờ không hỗ trợ');
    expect(formatted).toContain('Nguồn dữ liệu mặc định: Nguồn không hợp lệ');
    expect(formatted).toContain('Giới hạn phút: Phải từ 1 đến 1440');
    expect(formatted).toContain('Giờ bắt đầu: Thiếu giờ bắt đầu');
    expect(formatted).toContain('Giờ kết thúc: Thiếu giờ kết thúc');
    expect(formatted).toContain('Ngày áp dụng: Chọn ít nhất 1 ngày');
    expect(formatted).toContain('Hồ sơ trẻ: Thiếu trẻ');

    expect(formatted).not.toContain('target_package');
    expect(formatted).not.toContain('display_name');
    expect(formatted).not.toContain('google_email');
    expect(formatted).not.toContain('birth_year');
    expect(formatted).not.toContain('primary_source');
    expect(formatted).not.toContain('limit_minutes');
    expect(formatted).not.toContain('child_id');
  });

  it('calls device pairing & management endpoints with proper methods, CSRF headers, and pairing field labels', async () => {
    setCsrfToken('csrf-pair-token');
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        status: 201,
        headers: new Headers({ 'content-type': 'application/json' }),
        json: async () => ({
          code: 'ABCD-2345',
          child_id: '10',
          expires_at: '2026-12-21T05:00:00.000Z',
          ttl_seconds: 600,
        }),
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        headers: new Headers({ 'content-type': 'application/json' }),
        json: async () => ({ devices: [] }),
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        headers: new Headers({ 'content-type': 'application/json' }),
        json: async () => ({ device: { id: '55', status: 'revoked' } }),
      });
    vi.stubGlobal('fetch', fetchMock);

    const pairing = await api.createPairingCode('10');
    expect(pairing.code).toBe('ABCD-2345');
    const [pairUrl, pairInit] = fetchMock.mock.calls[0];
    expect(pairUrl).toBe('/api/children/10/pairing-code');
    expect(pairInit.method).toBe('POST');
    expect(pairInit.body).toBe('{}');
    expect(pairInit.headers['X-CSRF-Token']).toBe('csrf-pair-token');
    expect(pairInit.headers['Content-Type']).toBe('application/json');

    await api.getChildDevices('10');
    const [listUrl, listInit] = fetchMock.mock.calls[1];
    expect(listUrl).toBe('/api/children/10/devices');
    expect(listInit.method).toBe('GET');
    expect(listInit.headers['X-CSRF-Token']).toBeUndefined();

    const revoked = await api.revokeDevice('55');
    expect(revoked.device.status).toBe('revoked');
    const [revokeUrl, revokeInit] = fetchMock.mock.calls[2];
    expect(revokeUrl).toBe('/api/devices/55');
    expect(revokeInit.method).toBe('DELETE');
    expect(revokeInit.headers['X-CSRF-Token']).toBe('csrf-pair-token');

    const formatted = formatApiError({
      message: 'Dữ liệu không hợp lệ.',
      details: [
        { field: 'code', message: 'Mã không hợp lệ' },
        { field: 'device_name', message: 'Thiếu tên thiết bị' },
        { field: 'snapshots', message: 'Danh sách quá lớn' },
      ],
    });
    expect(formatted).toContain('Mã ghép nối: Mã không hợp lệ');
    expect(formatted).toContain('Tên thiết bị: Thiếu tên thiết bị');
    expect(formatted).toContain('Dữ liệu sử dụng: Danh sách quá lớn');
    expect(formatted).not.toContain('device_name');
    expect(formatted).not.toContain('snapshots');
  });
});
