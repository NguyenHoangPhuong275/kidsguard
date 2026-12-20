import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { lazy, Suspense, useState } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { App } from '../../client/src/App.jsx';
import { api, apiRequest, getCsrfToken, setCsrfToken } from '../../client/src/api/client.js';
import { AccountMenu } from '../../client/src/components/layout/AccountMenu.jsx';
import { Sidebar } from '../../client/src/components/layout/Sidebar.jsx';
import { Dialog } from '../../client/src/components/ui/Dialog.jsx';
import { ErrorBoundary } from '../../client/src/components/ui/ErrorBoundary.jsx';
import {
  areFloatingPositionsEqual,
  computeFloatingMenuStyle,
} from '../../client/src/components/ui/floatingMenu.js';
import { SegmentedControl } from '../../client/src/components/ui/SegmentedControl.jsx';
import { SelectMenu } from '../../client/src/components/ui/SelectMenu.jsx';
import { ToastProvider, useToast } from '../../client/src/components/ui/Toast.jsx';
import { useAsyncData } from '../../client/src/hooks/useAsyncData.js';
import { findNextEnabledIndex } from '../../client/src/hooks/useListboxNavigation.js';

describe('SegmentedControl sliding thumb animation persistence', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('keeps .kds-segment__thumb--animated across fonts.ready microtask and initial ResizeObserver callback after selection change', async () => {
    let resolveFonts;
    const fontsReady = new Promise((resolve) => {
      resolveFonts = resolve;
    });
    Object.defineProperty(document, 'fonts', {
      configurable: true,
      value: { ready: fontsReady },
    });

    const observerCallbacks = [];
    class MockResizeObserver {
      constructor(cb) {
        this.cb = cb;
        observerCallbacks.push(cb);
      }
      observe() {
        // Browsers fire an initial observation callback right after observe()
        this.cb([{ contentRect: { width: 200, height: 36 } }]);
      }
      disconnect() {}
    }
    vi.stubGlobal('ResizeObserver', MockResizeObserver);

    function Harness() {
      const [val, setVal] = useState('a');
      return (
        <SegmentedControl
          ariaLabel="Chế độ"
          value={val}
          onChange={setVal}
          options={[
            { value: 'a', label: 'Tab A' },
            { value: 'b', label: 'Tab B' },
          ]}
        />
      );
    }

    const { container } = render(<Harness />);
    const group = container.querySelector('.kds-segment');
    const buttons = container.querySelectorAll('.kds-segment__btn');

    vi.spyOn(group, 'getBoundingClientRect').mockReturnValue({
      left: 0,
      top: 0,
      right: 200,
      bottom: 36,
      width: 200,
      height: 36,
    });
    vi.spyOn(buttons[0], 'getBoundingClientRect').mockReturnValue({
      left: 4,
      top: 4,
      right: 98,
      bottom: 32,
      width: 94,
      height: 28,
    });
    vi.spyOn(buttons[1], 'getBoundingClientRect').mockReturnValue({
      left: 102,
      top: 4,
      right: 196,
      bottom: 32,
      width: 94,
      height: 28,
    });

    // Switch selection from A -> B -> thumb must become animated
    fireEvent.click(buttons[1]);
    expect(container.querySelector('.kds-segment__thumb')).toHaveClass(
      'kds-segment__thumb--animated'
    );

    // Flush fonts.ready microtask and a ResizeObserver callback with unchanged geometry
    await act(async () => {
      resolveFonts();
      await fontsReady;
      observerCallbacks[0]?.([{ contentRect: { width: 200, height: 36 } }]);
    });

    // P0 #3: .kds-segment__thumb--animated MUST persist (not stripped before paint!)
    expect(container.querySelector('.kds-segment__thumb')).toHaveClass(
      'kds-segment__thumb--animated'
    );
    expect(container.querySelector('.kds-segment__thumb')).toHaveStyle({
      transform: 'translateX(102px)',
      width: '94px',
    });
  });
});

describe('ErrorBoundary and App bootstrap / 401 reset', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    setCsrfToken(null);
    window.history.replaceState({}, '', '/');
  });

  it('ErrorBoundary catches render & lazy chunk failures and recovers via retry CTA or resetKey change', async () => {
    const consoleErr = vi.spyOn(console, 'error').mockImplementation(() => {});

    let shouldFail = true;
    function FlakyChild() {
      if (shouldFail) throw new Error('ChunkLoadError');
      return <div>Nội dung đã khôi phục</div>;
    }

    const { rerender } = render(
      <ErrorBoundary resetKey="/rules">
        <FlakyChild />
      </ErrorBoundary>
    );

    expect(screen.getByRole('alert')).toHaveTextContent(/Không thể tải nội dung trang/i);

    // Retry CTA resets error and re-renders child cleanly
    shouldFail = false;
    fireEvent.click(screen.getByRole('button', { name: /Thử lại/i }));
    expect(screen.getByText('Nội dung đã khôi phục')).toBeInTheDocument();

    // Changing resetKey (route change) also clears error state for a lazy chunk rejection
    let failLazy = true;
    const RetryLazy = lazy(() => {
      if (failLazy) {
        failLazy = false;
        return Promise.reject(new Error('Failed to fetch dynamically imported module'));
      }
      return Promise.resolve({ default: () => <div>Lazy loaded ok</div> });
    });

    rerender(
      <ErrorBoundary resetKey="/first">
        <Suspense fallback={<div>Loading...</div>}>
          <RetryLazy />
        </Suspense>
      </ErrorBoundary>
    );

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent(/Không thể tải nội dung trang/i);
    });

    rerender(
      <ErrorBoundary resetKey="/second">
        <div>Trang mới</div>
      </ErrorBoundary>
    );
    expect(screen.getByText('Trang mới')).toBeInTheDocument();
    consoleErr.mockRestore();
  });

  it('App bootstraps /api/me, skips /api/alerts unread fetch when authenticated on /login, avoids duplicate shared-state fetches, and resets on 401', async () => {
    window.history.replaceState({}, '', '/login');

    vi.spyOn(api, 'getMe').mockResolvedValue({
      csrf_token: 'csrf-bootstrap-123',
      parent: {
        id: '1',
        name: 'Phụ huynh Test',
        email: 'parent@example.com',
        timezone: 'Asia/Ho_Chi_Minh',
      },
    });
    const getChildrenSpy = vi.spyOn(api, 'getChildren').mockResolvedValue({
      data: [{ id: '10', display_name: 'Bé An', is_demo: false }],
    });
    const getAlertsSpy = vi.spyOn(api, 'getAlerts').mockResolvedValue({
      data: [],
      pagination: { page: 1, limit: 1, total: 2, pages: 1 },
    });
    vi.spyOn(api, 'getOverview').mockResolvedValue({
      date: '2026-12-20',
      timezone: 'Asia/Ho_Chi_Minh',
      real_summary: {
        children_count: 1,
        total_foreground_seconds: 1200,
        total_launches: 2,
        over_limit_count: 0,
      },
      demo_summary: {
        children_count: 0,
        total_foreground_seconds: 0,
        total_launches: 0,
        over_limit_count: 0,
      },
      real_children: [
        {
          id: '10',
          display_name: 'Bé An',
          is_demo: false,
          primary_source: 'mock',
          today_foreground_seconds: 1200,
          today_launches: 2,
          daily_limit_minutes: 60,
          top_app: null,
          unread_alerts_count: 0,
        },
      ],
      demo_children: [],
      unread_alerts_count: 2,
      recent_alerts: [],
    });

    render(<App />);

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'Tổng quan hôm nay' })).toBeInTheDocument();
    });
    expect(getCsrfToken()).toBe('csrf-bootstrap-123');
    // P2 #15: Landing on /login while authenticated redirects to / (Overview) without firing GET /api/alerts
    expect(getAlertsSpy).not.toHaveBeenCalled();
    // SharedStateGuard fetched children once and did not duplicate
    expect(getChildrenSpy).toHaveBeenCalledTimes(1);

    // Triggering a 401 on an API request invokes unauthorized reset -> clears CSRF and redirects to /login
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
    await act(async () => {
      await expect(apiRequest('/api/overview')).rejects.toMatchObject({ status: 401 });
    });

    await waitFor(() => {
      expect(getCsrfToken()).toBeNull();
      expect(screen.getByRole('heading', { name: /Đăng nhập KidsGuard/i })).toBeInTheDocument();
    });
    vi.unstubAllGlobals();
  });
});

describe('useAsyncData hook', () => {
  it('separates loading vs refreshing, aborts on deps change, rejects stale fetch after setData, supports silent reload and enabled toggle', async () => {
    const signals = [];
    const resolvers = [];
    const fetcher = vi.fn((signal) => {
      signals.push(signal);
      return new Promise((resolve) => {
        resolvers.push(resolve);
      });
    });

    let latest;
    function Harness({ dep, enabled }) {
      latest = useAsyncData((signal) => fetcher(signal, dep), [dep], {
        enabled,
        initialData: 'init',
        fallbackError: 'Fallback',
      });
      return (
        <div>
          <span data-testid="data">{String(latest.data)}</span>
          <span data-testid="loading">{String(latest.loading)}</span>
          <span data-testid="refreshing">{String(latest.refreshing)}</span>
        </div>
      );
    }

    // Starts disabled -> does not fetch
    const { rerender } = render(<Harness dep="A" enabled={false} />);
    expect(fetcher).not.toHaveBeenCalled();
    expect(screen.getByTestId('loading')).toHaveTextContent('false');

    // Enable -> initial fetch: loading=true, refreshing=false
    rerender(<Harness dep="A" enabled={true} />);
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('loading')).toHaveTextContent('true');
    expect(screen.getByTestId('refreshing')).toHaveTextContent('false');

    // Change dep before fetch 1 resolves -> fetch 1 signal aborted, fetch 2 starts
    rerender(<Harness dep="B" enabled={true} />);
    expect(signals[0].aborted).toBe(true);
    expect(fetcher).toHaveBeenCalledTimes(2);

    // Resolve fetch 2 -> loading=false, data="B-data"
    await act(async () => {
      resolvers[1]('B-data');
    });
    expect(screen.getByTestId('data')).toHaveTextContent('B-data');
    expect(screen.getByTestId('loading')).toHaveTextContent('false');
    expect(screen.getByTestId('refreshing')).toHaveTextContent('false');

    // Subsequent normal reload -> loading=false, refreshing=true
    act(() => {
      latest.reload();
    });
    expect(screen.getByTestId('loading')).toHaveTextContent('false');
    expect(screen.getByTestId('refreshing')).toHaveTextContent('true');

    // Calling setData bumps seqRef -> resolving stale fetch 3 MUST be ignored
    act(() => {
      latest.setData('optimistic');
    });
    await act(async () => {
      resolvers[2]('stale-from-server');
    });
    expect(screen.getByTestId('data')).toHaveTextContent('optimistic');

    // Silent reload keeps refreshing=false while fetching and updates data on resolve
    act(() => {
      latest.reload({ silent: true });
    });
    expect(screen.getByTestId('refreshing')).toHaveTextContent('false');
    await act(async () => {
      resolvers[3]('silent-fresh');
    });
    expect(screen.getByTestId('data')).toHaveTextContent('silent-fresh');
  });
});

describe('Floating popovers, AccountMenu, Sidebar mobile drawer, and Dialog busy Tab trap', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    document.body.style.overflow = '';
    document.body.style.paddingRight = '';
  });

  it('computeFloatingMenuStyle clamps left/right within viewport and flips up when space below is tight', () => {
    Object.defineProperty(document.documentElement, 'clientWidth', {
      configurable: true,
      value: 360,
    });
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: 600 });

    const nearBottomRightTrigger = {
      getBoundingClientRect: () => ({
        left: 260,
        right: 356,
        top: 520,
        bottom: 564,
        width: 96,
        height: 44,
      }),
    };

    const res = computeFloatingMenuStyle(nearBottomRightTrigger, { scrollHeight: 240 }, {
      align: 'right',
      minWidth: 240,
      maxWidth: 320,
      margin: 8,
      gap: 6,
    });
    expect(res.placement).toBe('top');
    expect(Number.parseInt(res.style.left, 10)).toBeGreaterThanOrEqual(8);
    expect(Number.parseInt(res.style.left, 10) + Number.parseInt(res.style.width, 10)).toBeLessThanOrEqual(352);
    expect(res.style.bottom).toBe(`${600 - 520 + 6}px`);
    expect(Number.parseInt(res.style.maxHeight, 10)).toBeLessThanOrEqual(280);
    expect(areFloatingPositionsEqual(res, { ...res, style: { ...res.style } })).toBe(true);
    expect(areFloatingPositionsEqual(res, { ...res, placement: 'bottom' })).toBe(false);
  });

  it('SelectMenu + useFloatingPopover + useListboxNavigation guard no-op re-select, blur on outside click, and skip disabled options', () => {
    expect(
      findNextEnabledIndex(
        [{ value: 'a', disabled: true }, { value: 'b' }, { value: 'c', disabled: true }],
        0,
        1
      )
    ).toBe(1);

    const onChange = vi.fn();
    render(
      <div>
        <button type="button">Outside</button>
        <SelectMenu
          ariaLabel="Nguồn"
          value="a"
          onChange={onChange}
          options={[
            { value: 'a', label: 'Option A' },
            { value: 'b', label: 'Option B', disabled: true },
            { value: 'c', label: 'Option C' },
          ]}
        />
      </div>
    );

    const trigger = screen.getByRole('combobox', { name: 'Nguồn' });
    // Mouse open -> outside mousedown closes and blurs trigger
    fireEvent.mouseDown(trigger);
    trigger.focus();
    fireEvent.click(trigger);
    expect(screen.getByRole('listbox')).toBeInTheDocument();

    fireEvent.mouseDown(screen.getByRole('button', { name: 'Outside' }));
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
    expect(document.activeElement).not.toBe(trigger);

    // Selecting already-selected value 'a' is a no-op
    fireEvent.click(trigger);
    fireEvent.click(screen.getByRole('option', { name: 'Option A' }));
    expect(onChange).not.toHaveBeenCalled();

    // Keyboard open + ArrowDown skips disabled 'b' and selects 'c' on Enter
    fireEvent.keyDown(trigger, { key: 'Enter' });
    fireEvent.keyDown(trigger, { key: 'ArrowDown' });
    fireEvent.keyDown(trigger, { key: 'Enter' });
    expect(onChange).toHaveBeenCalledWith('c');
    expect(document.activeElement).toBe(trigger);
  });

  it('AccountMenu supports ArrowUp dynamic last-item focus, menu navigation, Escape focus restore, and mouse blur', () => {
    const onLogout = vi.fn();
    render(
      <MemoryRouter>
        <AccountMenu
          parent={{ name: 'Nguyễn Minh', email: 'minh@example.com' }}
          onLogout={onLogout}
        />
      </MemoryRouter>
    );

    const trigger = screen.getByRole('button', { name: 'Tài khoản phụ huynh' });
    trigger.focus();

    // ArrowUp opens menu and focuses last menuitem ("Đăng xuất") dynamically
    fireEvent.keyDown(trigger, { key: 'ArrowUp' });
    const menu = screen.getByRole('menu', { name: 'Tài khoản phụ huynh' });
    expect(menu).toBeInTheDocument();
    const logoutItem = screen.getByRole('menuitem', { name: /Đăng xuất/i });
    const settingsItem = screen.getByRole('menuitem', { name: /Cài đặt tài khoản/i });
    expect(document.activeElement).toBe(logoutItem);

    // ArrowDown wraps back to first item
    fireEvent.keyDown(menu, { key: 'ArrowDown' });
    expect(document.activeElement).toBe(settingsItem);

    // Escape closes menu and restores focus to trigger
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
    expect(document.activeElement).toBe(trigger);
  });

  it('Sidebar mobile drawer sets inert when closed, traps Tab when open, and auto-closes on matchMedia desktop transition', () => {
    let mediaMatches = false;
    let changeHandler = null;
    vi.stubGlobal(
      'matchMedia',
      vi.fn(() => ({
        get matches() {
          return mediaMatches;
        },
        addEventListener: (_evt, cb) => {
          changeHandler = cb;
        },
        removeEventListener: vi.fn(),
      }))
    );

    const onCloseMobile = vi.fn();
    const { container, rerender } = render(
      <MemoryRouter>
        <Sidebar
          parent={{ name: 'Phụ huynh', email: 'p@example.com' }}
          childrenList={[{ id: '1', display_name: 'Bé An', is_demo: false }]}
          mobileOpen={false}
          onCloseMobile={onCloseMobile}
          onLogout={vi.fn()}
        />
      </MemoryRouter>
    );

    const aside = container.querySelector('#kds-sidebar-nav');
    expect(aside).toHaveAttribute('aria-hidden', 'true');
    expect(aside.hasAttribute('inert') || aside.inert).toBe(true);

    // Open mobile drawer -> role=dialog, aria-modal=true, body scroll locked, Tab wraps inside
    rerender(
      <MemoryRouter>
        <Sidebar
          parent={{ name: 'Phụ huynh', email: 'p@example.com' }}
          childrenList={[{ id: '1', display_name: 'Bé An', is_demo: false }]}
          mobileOpen={true}
          onCloseMobile={onCloseMobile}
          onLogout={vi.fn()}
        />
      </MemoryRouter>
    );

    expect(screen.getByRole('dialog', { name: 'Menu điều hướng' })).toBe(aside);
    expect(document.body.style.overflow).toBe('hidden');
    expect(document.activeElement).toBe(aside);

    // Shift+Tab from container wraps to last focusable control (logout button)
    fireEvent.keyDown(window, { key: 'Tab', shiftKey: true });
    const logoutBtn = screen.getByRole('button', { name: /Đăng xuất/i });
    expect(document.activeElement).toBe(logoutBtn);

    // Tab from last control wraps to first focusable control
    fireEvent.keyDown(window, { key: 'Tab' });
    expect(aside.contains(document.activeElement)).toBe(true);
    expect(document.activeElement).not.toBe(logoutBtn);

    // Crossing matchMedia into desktop auto-closes drawer
    act(() => {
      mediaMatches = true;
      changeHandler?.({ matches: true });
    });
    expect(onCloseMobile).toHaveBeenCalledTimes(1);
    expect(document.body.style.overflow).toBe('');
  });

  it('Dialog traps Tab onto dialog container when busy=true disables all controls (nodes.length === 0)', () => {
    render(
      <Dialog
        open
        busy={true}
        title="Đang xử lý"
        onClose={vi.fn()}
        footer={
          <button type="button" disabled>
            Đang lưu...
          </button>
        }
      >
        <input aria-label="Disabled field" disabled />
      </Dialog>
    );

    const dialog = screen.getByRole('dialog', { name: 'Đang xử lý' });
    // Blur away from dialog, then press Tab -> must prevent default and focus dialog container
    const tabEvent = new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true });
    window.dispatchEvent(tabEvent);
    expect(tabEvent.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(dialog);
  });
});

describe('ToastProvider overflow eviction', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('evicts oldest toast when more than 3 are shown and dismisses cleanly', () => {
    vi.useFakeTimers();

    function Trigger() {
      const { showToast } = useToast();
      return (
        <button
          type="button"
          onClick={() => {
            showToast('Thông báo 1', 'success');
            showToast('Thông báo 2', 'info');
            showToast('Thông báo 3', 'warn');
            showToast('Thông báo 4', 'danger');
          }}
        >
          Fire 4
        </button>
      );
    }

    render(
      <ToastProvider>
        <Trigger />
      </ToastProvider>
    );

    fireEvent.click(screen.getByRole('button', { name: 'Fire 4' }));

    // Max 3 visible: toast 1 evicted, toasts 2/3/4 remain
    const visible = screen.getAllByRole('status');
    expect(visible).toHaveLength(3);
    expect(screen.queryByText('Thông báo 1')).not.toBeInTheDocument();
    expect(screen.getByText('Thông báo 2')).toBeInTheDocument();
    expect(screen.getByText('Thông báo 3')).toBeInTheDocument();
    expect(screen.getByText('Thông báo 4')).toBeInTheDocument();

    // Dismissing one manually removes it after exit animation
    fireEvent.click(screen.getAllByRole('button', { name: 'Đóng thông báo' })[0]);
    act(() => {
      vi.advanceTimersByTime(200);
    });
    expect(screen.queryByText('Thông báo 2')).not.toBeInTheDocument();
    expect(screen.getAllByRole('status')).toHaveLength(2);

    // Remaining auto-dismiss after default duration + exit duration
    act(() => {
      vi.advanceTimersByTime(3500);
    });
    expect(screen.queryAllByRole('status')).toHaveLength(0);
  });
});
