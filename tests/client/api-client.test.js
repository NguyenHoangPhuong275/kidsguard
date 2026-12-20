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
});
