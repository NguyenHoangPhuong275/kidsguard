import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { lazy, Suspense, useState } from 'react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { App } from '../../client/src/App.jsx';
import { api, apiRequest, getCsrfToken, setCsrfToken } from '../../client/src/api/client.js';
import { AccountMenu } from '../../client/src/components/layout/AccountMenu.jsx';
import { AppLayout } from '../../client/src/components/layout/AppLayout.jsx';
import { Sidebar } from '../../client/src/components/layout/Sidebar.jsx';
import { ChildMenu } from '../../client/src/components/ui/ChildMenu.jsx';
import { Dialog } from '../../client/src/components/ui/Dialog.jsx';
import { ErrorBoundary } from '../../client/src/components/ui/ErrorBoundary.jsx';
import {
  areFloatingPositionsEqual,
  computeFloatingMenuStyle,
} from '../../client/src/components/ui/floatingMenu.js';
import { SegmentedControl } from '../../client/src/components/ui/SegmentedControl.jsx';
import { SelectMenu } from '../../client/src/components/ui/SelectMenu.jsx';
import { Table } from '../../client/src/components/ui/Table.jsx';
import { ToastProvider, useToast } from '../../client/src/components/ui/Toast.jsx';
import { useAsyncData } from '../../client/src/hooks/useAsyncData.js';
import { findNextEnabledIndex } from '../../client/src/hooks/useListboxNavigation.js';
import { useOnlineStatus } from '../../client/src/hooks/useOnlineStatus.js';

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
    expect(res.style.top).toBe(`${520 - 6 - 240}px`);
    expect(res.style.bottom).toBeUndefined();
    expect(Number.parseInt(res.style.maxHeight, 10)).toBeLessThanOrEqual(280);
    expect(areFloatingPositionsEqual(res, { ...res, style: { ...res.style } })).toBe(true);
    expect(areFloatingPositionsEqual(res, { ...res, placement: 'bottom' })).toBe(false);
  });

  it('computeFloatingMenuStyle respects mocked window.visualViewport (height, offsetTop, offsetLeft) and mobile BottomNav reserve', () => {
    vi.stubGlobal('visualViewport', {
      offsetLeft: 24,
      offsetTop: 120,
      width: 390,
      height: 420,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    });

    // Trigger near bottom of shrunk soft-keyboard visualViewport (visible range: y=120..540, x=24..414)
    const triggerNearVvBottom = {
      getBoundingClientRect: () => ({
        left: 340,
        right: 410,
        top: 470,
        bottom: 514,
        width: 70,
        height: 44,
      }),
    };

    const flipped = computeFloatingMenuStyle(triggerNearVvBottom, { scrollHeight: 200 }, {
      align: 'right',
      minWidth: 220,
      maxWidth: 320,
      margin: 8,
      gap: 6,
    });
    expect(flipped.placement).toBe('top');
    expect(flipped.style.bottom).toBeUndefined();
    const leftPx = Number.parseInt(flipped.style.left, 10);
    const widthPx = Number.parseInt(flipped.style.width, 10);
    const topPx = Number.parseInt(flipped.style.top, 10);
    expect(leftPx).toBeGreaterThanOrEqual(24 + 8);
    expect(leftPx + widthPx).toBeLessThanOrEqual(24 + 390 - 8);
    expect(topPx).toBe(470 - 6 - 200);
    expect(topPx).toBeGreaterThanOrEqual(120 + 8);

    // Tall portrait phone (vw <= 640 && vh > 500) reserves 56px for BottomNav (visibleBottom = 120 + 800 - 56 = 864)
    vi.stubGlobal('visualViewport', {
      offsetLeft: 0,
      offsetTop: 120,
      width: 390,
      height: 800,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    });
    const triggerAboveBottomNav = {
      getBoundingClientRect: () => ({
        left: 16,
        right: 260,
        top: 760,
        bottom: 804,
        width: 244,
        height: 44,
      }),
    };
    const portraitRes = computeFloatingMenuStyle(triggerAboveBottomNav, { scrollHeight: 180 }, {
      align: 'left',
      minWidth: 220,
      maxWidth: 320,
      margin: 8,
      gap: 6,
    });
    expect(portraitRes.placement).toBe('top');
    expect(Number.parseInt(portraitRes.style.top, 10)).toBe(760 - 6 - 180);
  });

  it('touch backdrop race: dismissing an open SelectMenu inside Dialog does NOT close Dialog', () => {
    vi.useFakeTimers();
    try {
      const onClose = vi.fn();
      render(
        <Dialog open title="Sửa quy tắc" onClose={onClose}>
          <SelectMenu
            ariaLabel="Loại quy tắc"
            value="daily_limit"
            onChange={vi.fn()}
            options={[
              { value: 'daily_limit', label: 'Giới hạn ngày' },
              { value: 'app_limit', label: 'Giới hạn ứng dụng' },
            ]}
          />
        </Dialog>
      );

      const trigger = screen.getByRole('combobox', { name: 'Loại quy tắc' });
      fireEvent.click(trigger);
      const listbox = screen.getByRole('listbox', { name: 'Loại quy tắc' });
      expect(listbox).toHaveAttribute('data-kds-popover', 'true');

      const backdrop = document.querySelector('.kds-dialog__backdrop');
      expect(backdrop).toBeInTheDocument();

      // Mobile touch tap sequence on backdrop: touchstart closes popover first, followed by synthetic pointer/mouse/click
      fireEvent.touchStart(backdrop);
      fireEvent.pointerDown(backdrop);
      fireEvent.mouseDown(backdrop);
      fireEvent.click(backdrop);

      expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
      expect(onClose).not.toHaveBeenCalled();
      expect(screen.getByRole('dialog', { name: 'Sửa quy tắc' })).toBeInTheDocument();

      // After popover exit + 350ms race window elapses, tapping backdrop directly closes Dialog
      act(() => {
        vi.advanceTimersByTime(400);
      });
      fireEvent.pointerDown(backdrop);
      fireEvent.mouseDown(backdrop);
      fireEvent.click(backdrop);
      expect(onClose).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('supports Vietnamese IME-safe type-ahead in SelectMenu and ChildMenu and ignores isComposing events', () => {
    vi.useFakeTimers();
    try {
      const onTzChange = vi.fn();
      const onChildChange = vi.fn();

      render(
        <div>
          <SelectMenu
            ariaLabel="Múi giờ"
            value="Asia/Ho_Chi_Minh"
            onChange={onTzChange}
            options={[
              { value: 'Asia/Ho_Chi_Minh', label: 'Asia/Ho_Chi_Minh' },
              { value: 'Asia/Tokyo', label: 'Asia/Tokyo' },
              { value: 'America/New_York', label: 'America/New_York' },
            ]}
          />
          <ChildMenu
            ariaLabel="Chọn hồ sơ trẻ"
            value=""
            allowEmpty
            onChange={onChildChange}
            childrenList={[
              { id: '1', display_name: 'Minh Anh', is_demo: false },
              { id: '2', display_name: 'Bảo An', is_demo: false },
              { id: '3', display_name: 'Đức Huy', is_demo: true },
            ]}
          />
        </div>
      );

      // 1. SelectMenu IANA segment match ("tokyo" -> "Asia/Tokyo") & IME guard
      const tzTrigger = screen.getByRole('combobox', { name: 'Múi giờ' });
      fireEvent.keyDown(tzTrigger, { key: 't', isComposing: true });
      expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
      fireEvent.keyDown(tzTrigger, { key: 'Process', keyCode: 229 });
      expect(screen.queryByRole('listbox')).not.toBeInTheDocument();

      for (const ch of 'tokyo') {
        fireEvent.keyDown(tzTrigger, { key: ch });
      }
      expect(screen.getByRole('listbox', { name: 'Múi giờ' })).toBeInTheDocument();
      fireEvent.keyDown(tzTrigger, { key: 'Enter' });
      expect(onTzChange).toHaveBeenCalledWith('Asia/Tokyo');

      // 2. ChildMenu Vietnamese diacritic folding ("bao" -> "Bảo An", "duc" -> "Đức Huy")
      const childTrigger = screen.getByRole('combobox', { name: 'Chọn hồ sơ trẻ' });
      for (const ch of 'bao') {
        fireEvent.keyDown(childTrigger, { key: ch });
      }
      expect(screen.getByRole('listbox', { name: 'Chọn hồ sơ trẻ' })).toBeInTheDocument();
      // Space inside active type-ahead buffer extends buffer ("bao an") rather than prematurely selecting
      fireEvent.keyDown(childTrigger, { key: ' ' });
      fireEvent.keyDown(childTrigger, { key: 'a' });
      fireEvent.keyDown(childTrigger, { key: 'n' });
      expect(onChildChange).not.toHaveBeenCalled();

      fireEvent.keyDown(childTrigger, { key: 'Enter' });
      expect(onChildChange).toHaveBeenCalledWith('2');

      act(() => {
        vi.advanceTimersByTime(650);
      });
      for (const ch of 'duc') {
        fireEvent.keyDown(childTrigger, { key: ch });
      }
      fireEvent.keyDown(childTrigger, { key: 'Enter' });
      expect(onChildChange).toHaveBeenCalledWith('3');
    } finally {
      vi.useRealTimers();
    }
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

    // Warn toast auto-dismisses after default 3200ms + exit, while danger toast persists until 5000ms
    act(() => {
      vi.advanceTimersByTime(3500);
    });
    expect(screen.queryByText('Thông báo 3')).not.toBeInTheDocument();
    expect(screen.getByText('Thông báo 4')).toBeInTheDocument();

    // Hovering pauses danger toast auto-dismiss; leaving resumes and dismisses cleanly
    const dangerToast = screen.getByText('Thông báo 4').closest('[role="status"]');
    fireEvent.mouseEnter(dangerToast);
    act(() => {
      vi.advanceTimersByTime(4000);
    });
    expect(screen.getByText('Thông báo 4')).toBeInTheDocument();

    fireEvent.mouseLeave(dangerToast);
    act(() => {
      vi.advanceTimersByTime(2500);
    });
    expect(screen.queryAllByRole('status')).toHaveLength(0);
  });
});

describe('Online status, AppLayout landmarks/BottomNav, and Table overflow shadows', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('useOnlineStatus tracks offline/online transitions, invokes onReconnect, and useAsyncData auto-reloads errored hooks on online', async () => {
    const onReconnect = vi.fn();
    let onlineVal = true;
    vi.spyOn(window.navigator, 'onLine', 'get').mockImplementation(() => onlineVal);

    let attempt = 0;
    const fetcher = vi.fn(async () => {
      attempt += 1;
      if (attempt === 1) throw new Error('Mất kết nối');
      return 'recovered-data';
    });

    function Harness() {
      const isOnline = useOnlineStatus(onReconnect);
      const { data, error } = useAsyncData(fetcher, [], { initialData: '' });
      return (
        <div>
          <span data-testid="online">{String(isOnline)}</span>
          <span data-testid="data">{data}</span>
          <span data-testid="error">{error}</span>
        </div>
      );
    }

    render(<Harness />);

    await waitFor(() => {
      expect(screen.getByTestId('error')).toHaveTextContent('Mất kết nối');
    });
    expect(screen.getByTestId('online')).toHaveTextContent('true');

    act(() => {
      onlineVal = false;
      window.dispatchEvent(new Event('offline'));
    });
    expect(screen.getByTestId('online')).toHaveTextContent('false');
    expect(onReconnect).not.toHaveBeenCalled();

    act(() => {
      onlineVal = true;
      window.dispatchEvent(new Event('online'));
    });
    expect(screen.getByTestId('online')).toHaveTextContent('true');
    expect(onReconnect).toHaveBeenCalledTimes(1);

    await waitFor(() => {
      expect(screen.getByTestId('data')).toHaveTextContent('recovered-data');
      expect(screen.getByTestId('error')).toHaveTextContent('');
    });
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it('AppLayout renders skip-link, #main-content, dynamic document.title, route announcer, offline banner, and responsive BottomNav', () => {
    let isMobileBottomNav = false;
    const listeners = new Map();

    vi.stubGlobal(
      'matchMedia',
      vi.fn((query) => ({
        get matches() {
          if (query.includes('max-width: 640px')) return isMobileBottomNav;
          if (query.includes('min-width: 1041px')) return !isMobileBottomNav;
          return false;
        },
        addEventListener: (_evt, cb) => {
          listeners.set(query, cb);
        },
        removeEventListener: vi.fn(),
      }))
    );

    const parent = { name: 'Phụ huynh', email: 'p@example.com', timezone: 'Asia/Ho_Chi_Minh' };
    const { container, unmount } = render(
      <MemoryRouter initialEntries={['/rules']}>
        <Routes>
          <Route
            element={
              <AppLayout
                parent={parent}
                childrenList={[{ id: '1', display_name: 'Bé An', is_demo: false }]}
                unreadAlertsCount={5}
                onLogout={vi.fn()}
              />
            }
          >
            <Route path="/" element={<div>Trang tổng quan</div>} />
            <Route path="/rules" element={<div>Trang quy tắc</div>} />
            <Route path="/alerts" element={<div>Trang cảnh báo</div>} />
          </Route>
        </Routes>
      </MemoryRouter>
    );

    // Skip-link & main landmark
    const skipLink = screen.getByRole('link', { name: 'Bỏ qua tới nội dung chính' });
    expect(skipLink).toHaveAttribute('href', '#main-content');
    expect(skipLink).toHaveClass('kds-skip-link');
    const main = screen.getByRole('main');
    expect(main).toHaveAttribute('id', 'main-content');
    expect(main).toHaveAttribute('tabindex', '-1');

    // Dynamic document.title & sr-only route announcer
    expect(document.title).toBe('Quy tắc cảnh báo — KidsGuard');
    const announcer = container.querySelector('.kds-sr-only[aria-live="polite"]');
    expect(announcer).toHaveTextContent('Quy tắc cảnh báo');

    // Desktop: BottomNav is NOT mounted
    expect(
      screen.queryByRole('navigation', { name: 'Thanh điều hướng nhanh' })
    ).not.toBeInTheDocument();

    // Switch matchMedia to mobile portrait <= 640px -> BottomNav mounts with unread badge
    act(() => {
      isMobileBottomNav = true;
      for (const [query, cb] of listeners.entries()) {
        if (query.includes('max-width: 640px')) cb({ matches: true });
      }
    });
    const bottomNav = screen.getByRole('navigation', { name: 'Thanh điều hướng nhanh' });
    expect(bottomNav).toBeInTheDocument();
    expect(bottomNav.querySelector('.kds-bottom-nav__badge')).toHaveTextContent('5');

    // Navigating via BottomNav updates document.title and route announcer
    fireEvent.click(within(bottomNav).getByRole('link', { name: /Cảnh báo \(5 chưa đọc\)/i }));
    expect(document.title).toBe('Cảnh báo — KidsGuard');
    expect(announcer).toHaveTextContent('Cảnh báo');

    // Offline event displays sticky .kds-offline-banner
    act(() => {
      window.dispatchEvent(new Event('offline'));
    });
    expect(container.querySelector('.kds-offline-banner[role="alert"]')).toBeInTheDocument();

    unmount();
  });

  it('Table detects horizontal overflow via ResizeObserver to toggle conditional tabIndex, scroll shadows, and swipe hint', () => {
    let resizeCb = null;
    class MockResizeObserver {
      constructor(cb) {
        resizeCb = cb;
      }
      observe() {}
      disconnect() {}
    }
    vi.stubGlobal('ResizeObserver', MockResizeObserver);

    let scrollWidthVal = 400;
    let clientWidthVal = 400;
    let scrollLeftVal = 0;

    const { container } = render(
      <Table
        ariaLabel="Bảng ứng dụng"
        columns={[
          { key: 'name', label: 'Ứng dụng' },
          { key: 'mins', label: 'Thời gian', align: 'right' },
        ]}
        rows={[{ name: 'YouTube', mins: '45 phút' }]}
        rowKey={(r) => r.name}
      />
    );

    const region = screen.getByRole('region', { name: 'Bảng ứng dụng' });
    const tableEl = screen.getByRole('table', { name: 'Bảng ứng dụng' });
    expect(tableEl).toBeInTheDocument();

    // Non-overflowing: no tabIndex, no scroll shadows, no swipe hint
    expect(region).not.toHaveAttribute('tabindex');
    expect(region).not.toHaveClass('kds-table-wrap--shadow-left');
    expect(region).not.toHaveClass('kds-table-wrap--shadow-right');
    expect(container.querySelector('.kds-table-scroll-hint')).toBeNull();

    // Simulate horizontal overflow (640px > 320px) at scrollLeft = 0
    Object.defineProperty(region, 'scrollWidth', { configurable: true, get: () => scrollWidthVal });
    Object.defineProperty(region, 'clientWidth', { configurable: true, get: () => clientWidthVal });
    Object.defineProperty(region, 'scrollLeft', { configurable: true, get: () => scrollLeftVal });

    scrollWidthVal = 640;
    clientWidthVal = 320;
    scrollLeftVal = 0;

    act(() => {
      resizeCb?.();
    });

    expect(region).toHaveAttribute('tabindex', '0');
    expect(region).not.toHaveClass('kds-table-wrap--shadow-left');
    expect(region).toHaveClass('kds-table-wrap--shadow-right');
    expect(container.querySelector('.kds-table-scroll-hint')).toBeInTheDocument();

    // Scroll to middle -> both left and right shadows active
    scrollLeftVal = 120;
    fireEvent.scroll(region);
    expect(region).toHaveClass('kds-table-wrap--shadow-left');
    expect(region).toHaveClass('kds-table-wrap--shadow-right');

    // Scroll to right edge -> only left shadow active
    scrollLeftVal = 320;
    fireEvent.scroll(region);
    expect(region).toHaveClass('kds-table-wrap--shadow-left');
    expect(region).not.toHaveClass('kds-table-wrap--shadow-right');
  });
});
