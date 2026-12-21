import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { api } from '../../client/src/api/client.js';
import { ChildFormDialog } from '../../client/src/components/children/ChildFormDialog.jsx';
import { RuleFormDialog } from '../../client/src/components/rules/RuleFormDialog.jsx';
import { Dialog } from '../../client/src/components/ui/Dialog.jsx';
import { ToastProvider } from '../../client/src/components/ui/Toast.jsx';
import { Alerts } from '../../client/src/pages/Alerts.jsx';
import { Children } from '../../client/src/pages/Children.jsx';
import { Login } from '../../client/src/pages/Login.jsx';
import { Overview } from '../../client/src/pages/Overview.jsx';
import { Rules } from '../../client/src/pages/Rules.jsx';
import { Settings } from '../../client/src/pages/Settings.jsx';
import {
  describeRuleSummary,
  formatChildStatus,
  formatCompactDuration,
  formatDataSource,
  formatDevicePlatform,
  formatDuration,
  formatRuleParts,
  getAlertSeverityTone,
  getAppLimitStatus,
  hasDemoLabel,
  ISO_WEEKDAYS,
  partitionChildrenByDemo,
  RULE_TYPE_LABELS,
} from '../../client/src/utils/format.js';

describe('Dashboard pages (Overview, Children, Rules, Alerts, Settings, Login)', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('Login renders main landmark and shows OAuth denied warning banner', () => {
    render(
      <MemoryRouter initialEntries={['/login?error=oauth_denied']}>
        <Login />
      </MemoryRouter>
    );
    expect(screen.getByRole('main')).toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent(/đã bị hủy/i);
  });

  it('Overview renders real_children and demo_children strictly separated with real unread count summed', async () => {
    const onUnread = vi.fn();
    vi.spyOn(api, 'getOverview').mockResolvedValue({
      date: '2026-12-20',
      timezone: 'Asia/Ho_Chi_Minh',
      real_summary: {
        children_count: 1,
        total_foreground_seconds: 1800,
        total_launches: 3,
        over_limit_count: 0,
      },
      demo_summary: {
        children_count: 1,
        total_foreground_seconds: 7200,
        total_launches: 10,
        over_limit_count: 1,
      },
      real_children: [
        {
          id: '10',
          display_name: 'Bé Thật',
          is_demo: false,
          primary_source: 'mock',
          today_foreground_seconds: 1800,
          today_launches: 3,
          daily_limit_minutes: 60,
          top_app: { app_name: 'Duolingo', foreground_seconds: 1800 },
          unread_alerts_count: 2,
        },
      ],
      demo_children: [
        {
          id: '11',
          display_name: 'Minh Anh (Demo)',
          is_demo: true,
          primary_source: 'mock',
          today_foreground_seconds: 7200,
          today_launches: 10,
          daily_limit_minutes: 90,
          top_app: { app_name: 'YouTube', foreground_seconds: 3600 },
          unread_alerts_count: 1,
        },
      ],
      unread_alerts_count: 3,
      recent_alerts: [
        {
          id: 'a1',
          type: 'blocked_app_used',
          severity: 'critical',
          message: 'Bé Thật mở TikTok',
          is_read: false,
          created_at: '2026-12-20T09:00:00.000Z',
        },
        {
          id: 'a2',
          type: 'daily_limit_exceeded',
          severity: 'warning',
          message: 'Gần vượt hạn ngày',
          is_read: true,
          created_at: '2026-12-20T08:00:00.000Z',
        },
        {
          id: 'a3',
          type: 'device_offline',
          severity: 'info',
          message: 'Thông tin đồng bộ',
          is_read: true,
          created_at: '2026-12-20T07:00:00.000Z',
        },
      ],
    });

    const { container } = render(
      <MemoryRouter>
        <Overview onUnreadCountChange={onUnread} />
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getByText('Bé Thật')).toBeInTheDocument();
      expect(screen.getByText('Minh Anh (Demo)')).toBeInTheDocument();
    });
    const realHeroHeading = screen.getByRole('heading', { name: 'Hồ sơ trẻ thật' });
    expect(realHeroHeading).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Dữ liệu mẫu (Demo)' })).toBeInTheDocument();

    // P0 #1: Real cohort "Cảnh báo" tile must sum real_children unread_alerts_count (2), NOT default to 0
    const realHeroCard = realHeroHeading.closest('.kds-overview__hero-card');
    const alertTile = within(realHeroCard).getByText('Cảnh báo').closest('.kds-overview__stat-tile');
    expect(alertTile).toHaveTextContent('2');
    expect(alertTile).toHaveClass('kds-overview__stat-tile--danger');

    // LiveAlertsFeedCard maps critical -> danger, warning -> warn, info -> accent
    expect(container.querySelector('.kds-overview__tl-dot--danger')).toBeInTheDocument();
    expect(container.querySelector('.kds-overview__tl-dot--warn')).toBeInTheDocument();
    expect(container.querySelector('.kds-overview__tl-dot--accent')).toBeInTheDocument();
    expect(onUnread).toHaveBeenCalledWith(3);
  });

  it('Overview covers !hasReal && hasDemo, hasReal && !hasDemo, and !hasReal && !hasDemo cohort branches', async () => {
    const emptySummary = {
      children_count: 0,
      total_foreground_seconds: 0,
      total_launches: 0,
      over_limit_count: 0,
    };
    const sampleRealChild = {
      id: '10',
      display_name: 'Bé Thật',
      is_demo: false,
      primary_source: 'mock',
      today_foreground_seconds: 3600,
      today_launches: 4,
      daily_limit_minutes: 90,
      top_app: null,
      unread_alerts_count: 1,
    };
    const sampleDemoChild = {
      id: '11',
      display_name: 'Minh Anh (Demo)',
      is_demo: true,
      primary_source: 'mock',
      today_foreground_seconds: 5400,
      today_launches: 8,
      daily_limit_minutes: 90,
      top_app: { app_name: 'YouTube', foreground_seconds: 3600 },
      unread_alerts_count: 2,
    };

    // 1. !hasReal && hasDemo
    const spy = vi.spyOn(api, 'getOverview').mockResolvedValueOnce({
      date: '2026-12-20',
      timezone: 'Asia/Ho_Chi_Minh',
      real_summary: emptySummary,
      demo_summary: {
        children_count: 1,
        total_foreground_seconds: 5400,
        total_launches: 8,
        over_limit_count: 0,
      },
      real_children: [],
      demo_children: [sampleDemoChild],
      unread_alerts_count: 2,
      recent_alerts: [],
    });

    const first = render(
      <MemoryRouter>
        <Overview />
      </MemoryRouter>
    );
    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'Dữ liệu mẫu (Demo)' })).toBeInTheDocument();
      expect(screen.getByRole('link', { name: /Quản lý dữ liệu mẫu/i })).toBeInTheDocument();
    });
    expect(screen.getByText('Sẵn sàng')).toBeInTheDocument();
    first.unmount();

    // 2. hasReal && !hasDemo
    spy.mockResolvedValueOnce({
      date: '2026-12-20',
      timezone: 'Asia/Ho_Chi_Minh',
      real_summary: {
        children_count: 1,
        total_foreground_seconds: 3600,
        total_launches: 4,
        over_limit_count: 0,
      },
      demo_summary: emptySummary,
      real_children: [sampleRealChild],
      demo_children: [],
      unread_alerts_count: 1,
      recent_alerts: [],
    });

    const second = render(
      <MemoryRouter>
        <Overview />
      </MemoryRouter>
    );
    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'Hồ sơ trẻ thật' })).toBeInTheDocument();
    });
    expect(screen.queryByRole('heading', { name: 'Dữ liệu mẫu (Demo)' })).not.toBeInTheDocument();
    expect(screen.getByText('Chưa có ứng dụng')).toBeInTheDocument();
    second.unmount();

    // 3. !hasReal && !hasDemo
    spy.mockResolvedValueOnce({
      date: '2026-12-20',
      timezone: 'Asia/Ho_Chi_Minh',
      real_summary: emptySummary,
      demo_summary: emptySummary,
      real_children: [],
      demo_children: [],
      unread_alerts_count: 0,
      recent_alerts: [],
    });

    const third = render(
      <MemoryRouter>
        <Overview />
      </MemoryRouter>
    );
    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'Hồ sơ trẻ thật' })).toBeInTheDocument();
      expect(screen.getByText('Chưa có cảnh báo nào')).toBeInTheDocument();
    });
    expect(screen.queryByRole('link', { name: /Quản lý dữ liệu mẫu/i })).not.toBeInTheDocument();
    third.unmount();
  });

  it('Children renders cards with badges, zero native selects in ChildFormDialog, and validates with noValidate', async () => {
    vi.spyOn(api, 'getChildren').mockResolvedValue({
      data: [
        {
          id: '21',
          display_name: 'Bảo An',
          google_email: 'baoan@example.com',
          birth_year: 2015,
          is_demo: false,
          status: 'active',
          primary_source: 'agent',
          primary_source_locked: true,
          effective_timezone: 'Asia/Ho_Chi_Minh',
          devices_count: 1,
          today_foreground_seconds: 2400,
          today_launches: 6,
          active_rules_count: 2,
        },
      ],
    });
    const createSpy = vi.spyOn(api, 'createChild').mockResolvedValue({ data: { id: '22' } });

    const { container } = render(
      <ToastProvider>
        <MemoryRouter>
          <Children />
        </MemoryRouter>
      </ToastProvider>
    );

    await waitFor(() => {
      expect(container.querySelector('[data-child-card="Bảo An"]')).toBeInTheDocument();
    });
    expect(screen.getAllByText('Hồ sơ thật').length).toBeGreaterThan(0);
    expect(screen.getByText('Đã khóa thủ công')).toBeInTheDocument();
    expect(document.querySelectorAll('select').length).toBe(0);

    fireEvent.click(screen.getByRole('button', { name: /Thêm hồ sơ trẻ/i }));
    expect(screen.getByRole('dialog', { name: /Thêm hồ sơ trẻ/i })).toBeInTheDocument();
    expect(document.querySelectorAll('select').length).toBe(0);

    // Pressing Escape inside an open SelectMenu inside Dialog closes only the dropdown
    const sourceCombo = screen.getByLabelText(/Nguồn dữ liệu mặc định/i);
    fireEvent.click(sourceCombo);
    expect(screen.getByRole('listbox')).toBeInTheDocument();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
    expect(screen.getByRole('dialog', { name: /Thêm hồ sơ trẻ/i })).toBeInTheDocument();

    // Custom Vietnamese validation triggers even with empty required input (noValidate)
    fireEvent.click(screen.getByRole('button', { name: 'Lưu hồ sơ' }));
    expect(screen.getByRole('alert')).toHaveTextContent(/Tên hiển thị không được để trống/i);
    expect(createSpy).not.toHaveBeenCalled();
  });

  it('Rules displays "App cần cảnh báo", uses zero native selects, requires confirmation before deleting, and blocks empty days', async () => {
    vi.spyOn(api, 'getRules').mockResolvedValue({
      data: [
        {
          id: '101',
          child_id: '10',
          child_name: 'Minh Anh (Demo)',
          child_is_demo: true,
          type: 'app_block',
          target_package: 'com.zhiliaoapp.musically',
          config: {},
          enabled: true,
        },
      ],
    });
    const delSpy = vi.spyOn(api, 'deleteRule').mockResolvedValue(null);
    const createSpy = vi.spyOn(api, 'createRule').mockResolvedValue({ data: {} });

    const { container } = render(
      <ToastProvider>
        <MemoryRouter>
          <Rules
            childrenList={[{ id: '10', display_name: 'Minh Anh (Demo)', is_demo: true }]}
          />
        </MemoryRouter>
      </ToastProvider>
    );

    await waitFor(() => {
      expect(screen.getByText('App cần cảnh báo')).toBeInTheDocument();
    });

    // Rules toolbar uses custom ChildMenu combobox instead of a native <select>
    expect(container.querySelector('.kds-rules .kds-page-header__actions select')).toBeNull();
    expect(document.querySelectorAll('select').length).toBe(0);

    // Switch exposes descriptive rule + child aria-label
    expect(
      screen.getByRole('switch', {
        name: /Tắt quy tắc App cần cảnh báo của Minh Anh \(Demo\)/i,
      })
    ).toBeInTheDocument();

    const filterBtn = screen.getByRole('combobox', { name: 'Lọc quy tắc theo trẻ' });
    expect(filterBtn).toBeInTheDocument();
    fireEvent.click(filterBtn);
    expect(screen.getByRole('listbox', { name: 'Lọc quy tắc theo trẻ' })).toBeInTheDocument();
    fireEvent.keyDown(window, { key: 'Escape' });

    // Clicking "Xóa" opens confirmation dialog instead of deleting immediately
    fireEvent.click(screen.getByRole('button', { name: 'Xóa' }));
    expect(delSpy).not.toHaveBeenCalled();
    expect(screen.getByRole('dialog', { name: /Xác nhận xóa quy tắc/i })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Xóa quy tắc' }));
    await waitFor(() => {
      expect(delSpy).toHaveBeenCalledWith('101');
    });

    // Open RuleFormDialog, assert zero native <select>, deselect all ISO weekdays, and verify client validation
    fireEvent.click(screen.getByRole('button', { name: /Tạo quy tắc/i }));
    expect(screen.getByRole('dialog', { name: /Tạo quy tắc cảnh báo/i })).toBeInTheDocument();
    expect(document.querySelectorAll('select').length).toBe(0);

    for (const day of ISO_WEEKDAYS) {
      fireEvent.click(screen.getByRole('button', { name: day.label }));
    }

    fireEvent.click(screen.getByRole('button', { name: 'Lưu quy tắc' }));
    expect(screen.getByRole('alert')).toHaveTextContent(/ít nhất 1 ngày trong tuần/i);
    expect(createSpy).not.toHaveBeenCalled();
  });

  it('Rules handles concurrent switch toggles without stale reload snap-back', async () => {
    const initialRules = [
      {
        id: '201',
        child_id: '10',
        child_name: 'Minh Anh (Demo)',
        child_is_demo: true,
        type: 'daily_limit',
        target_package: null,
        config: { minutes: 90, days: [1, 2, 3, 4, 5, 6, 7] },
        enabled: true,
      },
      {
        id: '202',
        child_id: '10',
        child_name: 'Minh Anh (Demo)',
        child_is_demo: true,
        type: 'app_block',
        target_package: 'com.zhiliaoapp.musically',
        config: {},
        enabled: true,
      },
    ];
    const getRulesSpy = vi.spyOn(api, 'getRules').mockResolvedValue({ data: initialRules });

    let resolveFirst;
    let resolveSecond;
    vi.spyOn(api, 'updateRule')
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveFirst = resolve;
          })
      )
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveSecond = resolve;
          })
      );

    render(
      <ToastProvider>
        <MemoryRouter>
          <Rules
            childrenList={[{ id: '10', display_name: 'Minh Anh (Demo)', is_demo: true }]}
          />
        </MemoryRouter>
      </ToastProvider>
    );

    const sw1 = await screen.findByRole('switch', {
      name: /Tắt quy tắc Giới hạn ngày của Minh Anh \(Demo\)/i,
    });
    const sw2 = screen.getByRole('switch', {
      name: /Tắt quy tắc App cần cảnh báo của Minh Anh \(Demo\)/i,
    });

    fireEvent.click(sw1);
    fireEvent.click(sw2);
    expect(sw1).toHaveAttribute('aria-checked', 'false');
    expect(sw2).toHaveAttribute('aria-checked', 'false');

    // First PATCH finishes while second is still in-flight: must NOT reload stale server state
    getRulesSpy.mockResolvedValueOnce({
      data: [
        { ...initialRules[0], enabled: false },
        { ...initialRules[1], enabled: false },
      ],
    });
    resolveFirst({ data: { ...initialRules[0], enabled: false } });
    await waitFor(() => {
      expect(sw1).not.toBeDisabled();
    });
    expect(getRulesSpy).toHaveBeenCalledTimes(1);
    expect(sw2).toHaveAttribute('aria-checked', 'false');

    // Second PATCH finishes -> now single silent reload triggers
    resolveSecond({ data: { ...initialRules[1], enabled: false } });
    await waitFor(() => {
      expect(getRulesSpy).toHaveBeenCalledTimes(2);
    });
    expect(sw1).toHaveAttribute('aria-checked', 'false');
    expect(sw2).toHaveAttribute('aria-checked', 'false');
  });

  it('Alerts uses custom ChildMenu filter without native select, filters by child, and disables mark-all when 0 unread', async () => {
    const getAlertsSpy = vi.spyOn(api, 'getAlerts').mockResolvedValue({
      data: [
        {
          id: '501',
          child_id: '10',
          child_name: 'Minh Anh (Demo)',
          child_is_demo: true,
          type: 'blocked_app_used',
          severity: 'critical',
          message: 'Minh Anh (Demo) đã mở TikTok.',
          is_read: false,
          created_at: '2026-12-20T10:00:00.000Z',
        },
      ],
      pagination: { page: 1, limit: 20, total: 1, pages: 1 },
    });

    const { container } = render(
      <ToastProvider>
        <MemoryRouter>
          <Alerts
            parent={{ timezone: 'Asia/Ho_Chi_Minh' }}
            childrenList={[{ id: '10', display_name: 'Minh Anh (Demo)', is_demo: true }]}
          />
        </MemoryRouter>
      </ToastProvider>
    );

    await waitFor(() => {
      expect(container.querySelector('.kds-alerts__list')).toBeInTheDocument();
    });

    expect(container.querySelector('.kds-alerts__toolbar select')).toBeNull();
    expect(document.querySelectorAll('select').length).toBe(0);

    const filterCombo = screen.getByRole('combobox', { name: 'Lọc theo trẻ' });
    fireEvent.click(filterCombo);
    fireEvent.click(screen.getByRole('option', { name: /Minh Anh \(Demo\)/i }));

    await waitFor(() => {
      expect(getAlertsSpy).toHaveBeenCalledWith(
        expect.objectContaining({ childId: '10', page: 1 })
      );
    });
    expect(
      screen.getByRole('button', { name: /Đánh dấu tất cả đã đọc \(Minh Anh \(Demo\)\)/i })
    ).toBeInTheDocument();
  });

  it('Settings uses custom TimezoneSelect without native select, tracks dirty state, and enforces exact email confirmation', async () => {
    const parent = {
      id: '1',
      email: 'parent@example.com',
      name: 'Phụ huynh',
      timezone: 'Asia/Seoul',
    };
    const updateSpy = vi.spyOn(api, 'updateMe').mockResolvedValue({
      parent: { ...parent, name: 'Phụ huynh mới' },
    });
    vi.spyOn(api, 'listConnectors').mockResolvedValue({ connectors: [] });

    const { container } = render(
      <ToastProvider>
        <MemoryRouter>
          <Settings
            parent={parent}
            childrenList={[{ id: '1', display_name: 'Bé Thật', is_demo: false }]}
          />
        </MemoryRouter>
      </ToastProvider>
    );

    // Zero native <select> in Settings, and unlisted Asia/Seoul is preserved on combobox .value
    expect(container.querySelectorAll('select').length).toBe(0);
    const tzSelect = screen.getByLabelText(/Múi giờ gia đình/i);
    expect(tzSelect.value).toBe('Asia/Seoul');

    // Save button disabled until dirty; status banner clears on next edit
    const saveBtn = screen.getByRole('button', { name: /Lưu thay đổi/i });
    expect(saveBtn).toBeDisabled();

    const nameInput = screen.getByLabelText(/Tên hiển thị/i);
    fireEvent.change(nameInput, { target: { value: 'Phụ huynh mới' } });
    expect(saveBtn).not.toBeDisabled();
    fireEvent.click(saveBtn);

    await waitFor(() => {
      expect(updateSpy).toHaveBeenCalledWith({ name: 'Phụ huynh mới', timezone: 'Asia/Seoul' });
      expect(screen.getAllByText('Đã lưu thông tin tài khoản và múi giờ.').length).toBeGreaterThan(0);
    });

    fireEvent.change(nameInput, { target: { value: 'Phụ huynh khác' } });
    expect(container.querySelector('.kds-banner--ok')).toBeNull();

    // Demo cleanup button disabled when 0 demo children exist
    expect(screen.getByRole('button', { name: /Xóa dữ liệu demo/i })).toBeDisabled();

    fireEvent.click(screen.getByRole('button', { name: 'Xóa tài khoản' }));
    const confirmBtn = screen.getByRole('button', { name: /Xóa vĩnh viễn tài khoản/i });
    expect(confirmBtn).toBeDisabled();

    const emailInput = screen.getByLabelText(/Nhập chính xác email/i);
    fireEvent.change(emailInput, { target: { value: 'parent@example.com' } });
    expect(confirmBtn).not.toBeDisabled();
  });

  it('Settings optimistically disables demo cleanup and sets badge to 0 hồ sơ immediately before childrenList updates', async () => {
    const parent = {
      id: '1',
      email: 'parent@example.com',
      name: 'Phụ huynh',
      timezone: 'Asia/Ho_Chi_Minh',
    };
    const onDataMutated = vi.fn();
    vi.spyOn(api, 'deleteDemoData').mockResolvedValue({ deleted_children_count: 2 });
    vi.spyOn(api, 'listConnectors').mockResolvedValue({ connectors: [] });

    const withDemoChildren = [
      { id: '1', display_name: 'Bé Thật', is_demo: false },
      { id: '2', display_name: 'Minh Anh (Demo)', is_demo: true },
      { id: '3', display_name: 'Gia Huy (Demo)', is_demo: true },
    ];

    const { rerender } = render(
      <ToastProvider>
        <MemoryRouter>
          <Settings
            parent={parent}
            childrenList={withDemoChildren}
            onDataMutated={onDataMutated}
          />
        </MemoryRouter>
      </ToastProvider>
    );

    expect(screen.getByText('2 hồ sơ')).toBeInTheDocument();
    const deleteDemoBtn = screen.getByRole('button', { name: /Xóa dữ liệu demo/i });
    expect(deleteDemoBtn).not.toBeDisabled();

    fireEvent.click(deleteDemoBtn);
    const dialog = screen.getByRole('dialog', { name: /Xác nhận xóa dữ liệu demo/i });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Xóa dữ liệu demo' }));

    // BEFORE childrenList prop updates (withDemoChildren still has 2 demo rows), optimistic state MUST persist
    await waitFor(() => {
      expect(onDataMutated).toHaveBeenCalledTimes(1);
      expect(screen.getByText('0 hồ sơ')).toBeInTheDocument();
      expect(deleteDemoBtn).toBeDisabled();
    });
    expect(screen.getByText(/Không còn hồ sơ mẫu nào trong tài khoản/i)).toBeInTheDocument();

    // Once async refresh updates childrenList to 0 demo children, state stays cleanly disabled
    rerender(
      <ToastProvider>
        <MemoryRouter>
          <Settings
            parent={parent}
            childrenList={[{ id: '1', display_name: 'Bé Thật', is_demo: false }]}
            onDataMutated={onDataMutated}
          />
        </MemoryRouter>
      </ToastProvider>
    );
    expect(screen.getByText('0 hồ sơ')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Xóa dữ liệu demo/i })).toBeDisabled();
  });

  it('Settings renders live multi-platform pairing card with real child SelectMenu and empty-state CTA when only demo/archived children exist', async () => {
    const parent = {
      id: '1',
      email: 'parent@example.com',
      name: 'Phụ huynh',
      timezone: 'Asia/Ho_Chi_Minh',
    };
    const onDataMutated = vi.fn();
    vi.spyOn(api, 'listConnectors').mockResolvedValue({ connectors: [] });
    const createCodeSpy = vi.spyOn(api, 'createPairingCode').mockResolvedValue({
      code: 'PAIR-2026',
      child_id: '2',
      expires_at: new Date(Date.now() + 600_000).toISOString(),
      ttl_seconds: 600,
    });

    const mixedChildren = [
      { id: '1', display_name: 'Bảo An', is_demo: false, status: 'active', devices_count: 1 },
      { id: '2', display_name: 'Gia Minh', is_demo: false, status: 'active', devices_count: 0 },
      { id: '3', display_name: 'Hồ sơ cũ', is_demo: false, status: 'archived', devices_count: 0 },
      { id: '4', display_name: 'Minh Anh (Demo)', is_demo: true, status: 'active', devices_count: 1 },
    ];

    const { rerender } = render(
      <ToastProvider>
        <MemoryRouter>
          <Settings
            parent={parent}
            childrenList={mixedChildren}
            onDataMutated={onDataMutated}
          />
        </MemoryRouter>
      </ToastProvider>
    );

    const pairSection = screen
      .getByRole('heading', { name: 'Kết nối thiết bị đa nền tảng' })
      .closest('section');
    expect(within(pairSection).getByText('Sẵn sàng')).toBeInTheDocument();
    expect(within(pairSection).queryByText('Sắp ra mắt')).not.toBeInTheDocument();
    expect(document.querySelectorAll('select').length).toBe(0);

    // SelectMenu defaults to first active real child and excludes archived/demo profiles
    const pairCombo = within(pairSection).getByLabelText('Chọn hồ sơ trẻ thật');
    expect(pairCombo).toHaveAttribute('id', 'kds-pair-child');
    expect(pairCombo.value).toBe('1');

    fireEvent.click(pairCombo);
    const listbox = screen.getByRole('listbox', { name: 'Chọn hồ sơ trẻ thật' });
    expect(within(listbox).getByRole('option', { name: /Bảo An/i })).toBeInTheDocument();
    expect(within(listbox).getByRole('option', { name: /Gia Minh/i })).toBeInTheDocument();
    expect(within(listbox).queryByRole('option', { name: /Hồ sơ cũ/i })).not.toBeInTheDocument();
    expect(within(listbox).queryByRole('option', { name: /Minh Anh \(Demo\)/i })).not.toBeInTheDocument();

    fireEvent.click(within(listbox).getByRole('option', { name: /Gia Minh/i }));
    expect(pairCombo.value).toBe('2');

    // Open PairDeviceDialog for selected child
    fireEvent.click(within(pairSection).getByRole('button', { name: /Tạo mã ghép nối/i }));
    await waitFor(() => {
      expect(createCodeSpy).toHaveBeenCalledWith('2', expect.any(Object));
      expect(screen.getByText('PAIR-2026')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: 'Đóng' }));
    expect(onDataMutated).toHaveBeenCalledTimes(1);

    // When only demo or archived children exist, render concise explanation + link to /children
    rerender(
      <ToastProvider>
        <MemoryRouter>
          <Settings
            parent={parent}
            childrenList={[
              { id: '3', display_name: 'Hồ sơ cũ', is_demo: false, status: 'archived' },
              { id: '4', display_name: 'Minh Anh (Demo)', is_demo: true, status: 'active' },
            ]}
            onDataMutated={onDataMutated}
          />
        </MemoryRouter>
      </ToastProvider>
    );

    expect(
      within(pairSection).getByText(
        'Thêm ít nhất một hồ sơ trẻ thật trước khi tạo mã ghép nối thiết bị.'
      )
    ).toBeInTheDocument();
    const ctaLink = within(pairSection).getByRole('link', { name: 'Đi tới Hồ sơ trẻ' });
    expect(ctaLink).toHaveAttribute('href', '/children');
    expect(within(pairSection).queryByLabelText('Chọn hồ sơ trẻ thật')).not.toBeInTheDocument();
  });

  it('Rules guards toggle resolve and reject against mid-PATCH filterChildId switch without dropping child B fetch', async () => {
    const childARule = {
      id: '301',
      child_id: '10',
      child_name: 'Bé A',
      child_is_demo: false,
      type: 'daily_limit',
      target_package: null,
      config: { minutes: 60, days: [1, 2, 3, 4, 5, 6, 7] },
      enabled: true,
    };
    const childBRule = {
      id: '401',
      child_id: '20',
      child_name: 'Bé B',
      child_is_demo: false,
      type: 'app_block',
      target_package: 'com.zhiliaoapp.musically',
      config: {},
      enabled: true,
    };
    const children = [
      { id: '10', display_name: 'Bé A', is_demo: false },
      { id: '20', display_name: 'Bé B', is_demo: false },
    ];

    let resolveChildBFetch;
    const getRulesSpy = vi.spyOn(api, 'getRules').mockImplementation((childId) => {
      if (childId === '20') {
        return new Promise((resolve) => {
          resolveChildBFetch = resolve;
        });
      }
      return Promise.resolve({ data: [childARule] });
    });

    let resolvePatch;
    let rejectPatch;
    const updateRuleSpy = vi
      .spyOn(api, 'updateRule')
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolvePatch = resolve;
          })
      )
      .mockImplementationOnce(
        () =>
          new Promise((_resolve, reject) => {
            rejectPatch = reject;
          })
      );

    // Case 1: PATCH resolves after filter switched from A -> B while GET B is still pending
    const first = render(
      <ToastProvider>
        <MemoryRouter initialEntries={['/rules?childId=10']}>
          <Rules childrenList={children} />
        </MemoryRouter>
      </ToastProvider>
    );

    const switchA = await screen.findByRole('switch', {
      name: /Tắt quy tắc Giới hạn ngày của Bé A/i,
    });
    fireEvent.click(switchA);
    expect(updateRuleSpy).toHaveBeenCalledTimes(1);

    // Switch filter to Bé B while PATCH A is in-flight
    fireEvent.click(screen.getByRole('combobox', { name: 'Lọc quy tắc theo trẻ' }));
    fireEvent.click(screen.getByRole('option', { name: /Bé B/i }));
    await waitFor(() => {
      expect(getRulesSpy).toHaveBeenCalledWith('20', expect.any(Object));
    });

    // PATCH A resolves BEFORE GET B resolves: must NOT bump seqRef and drop GET B
    resolvePatch({ data: { ...childARule, enabled: false } });
    await waitFor(() => {
      expect(screen.getByText(/Đã tắt quy tắc Giới hạn ngày/i)).toBeInTheDocument();
    });

    resolveChildBFetch({ data: [childBRule] });
    await waitFor(() => {
      expect(screen.getByText('com.zhiliaoapp.musically')).toBeInTheDocument();
    });
    expect(screen.queryByRole('heading', { name: 'Bé A' })).not.toBeInTheDocument();
    expect(getRulesSpy).toHaveBeenCalledTimes(2);
    first.unmount();

    // Case 2: PATCH rejects after filter switched from A -> B while GET B is still pending
    let resolveChildBFetch2;
    getRulesSpy.mockImplementation((childId) => {
      if (childId === '20') {
        return new Promise((resolve) => {
          resolveChildBFetch2 = resolve;
        });
      }
      return Promise.resolve({ data: [childARule] });
    });

    render(
      <ToastProvider>
        <MemoryRouter initialEntries={['/rules?childId=10']}>
          <Rules childrenList={children} />
        </MemoryRouter>
      </ToastProvider>
    );

    const switchA2 = await screen.findByRole('switch', {
      name: /Tắt quy tắc Giới hạn ngày của Bé A/i,
    });
    fireEvent.click(switchA2);

    fireEvent.click(screen.getByRole('combobox', { name: 'Lọc quy tắc theo trẻ' }));
    fireEvent.click(screen.getByRole('option', { name: /Bé B/i }));
    await waitFor(() => {
      expect(resolveChildBFetch2).toBeTypeOf('function');
    });

    await act(async () => {
      rejectPatch(new Error('Network fail'));
      await Promise.resolve();
      resolveChildBFetch2({ data: [childBRule] });
    });

    await waitFor(() => {
      expect(screen.getByText('com.zhiliaoapp.musically')).toBeInTheDocument();
    });
    expect(screen.queryByRole('heading', { name: 'Bé A' })).not.toBeInTheDocument();
  });

  it('Alerts disables mark-all while single PATCH is in-flight, guards filter switches, prevents false tail-page clamp on rollback, and clamps out-of-range pages inline', async () => {
    const makeAlert = (id, msg, isRead = false) => ({
      id,
      child_id: '10',
      child_name: 'Minh Anh',
      child_is_demo: false,
      type: 'daily_limit_exceeded',
      severity: 'warning',
      message: msg,
      is_read: isRead,
      created_at: '2026-12-20T10:00:00.000Z',
    });

    const p1Item = makeAlert('a1', 'Cảnh báo trang 1');
    const p2ItemA = makeAlert('a2', 'Cảnh báo trang 2 A');
    const p2ItemB = makeAlert('a3', 'Cảnh báo trang 2 B');

    let serverPage2Empty = false;
    const getAlertsSpy = vi.spyOn(api, 'getAlerts').mockImplementation(async (params) => {
      if (params?.limit === 1) {
        return { data: [], pagination: { page: 1, limit: 1, total: 3, pages: 3 } };
      }
      if (params?.isRead === 'false' && params?.page === 2) {
        if (serverPage2Empty) {
          return { data: [], pagination: { page: 2, limit: 20, total: 1, pages: 1 } };
        }
        return {
          data: [p2ItemA, p2ItemB],
          pagination: { page: 2, limit: 20, total: 3, pages: 2 },
        };
      }
      if (params?.isRead === 'false' && params?.page === 1) {
        return {
          data: [p1Item],
          pagination: { page: 1, limit: 20, total: serverPage2Empty ? 1 : 3, pages: serverPage2Empty ? 1 : 2 },
        };
      }
      return {
        data: [p1Item],
        pagination: { page: params?.page || 1, limit: 20, total: 3, pages: 2 },
      };
    });

    let rejectA;
    let resolveB;
    vi.spyOn(api, 'markAlertRead')
      .mockImplementationOnce(
        () =>
          new Promise((_res, rej) => {
            rejectA = rej;
          })
      )
      .mockImplementationOnce(
        () =>
          new Promise((res) => {
            resolveB = res;
          })
      );

    const { container } = render(
      <ToastProvider>
        <MemoryRouter>
          <Alerts
            parent={{ timezone: 'Asia/Ho_Chi_Minh' }}
            childrenList={[{ id: '10', display_name: 'Minh Anh', is_demo: false }]}
          />
        </MemoryRouter>
      </ToastProvider>
    );

    await screen.findByText('Cảnh báo trang 1');

    // Switch to "Chưa đọc" and go to Page 2 (2 items: A & B)
    fireEvent.click(screen.getByRole('button', { name: 'Chưa đọc' }));
    await screen.findByText('Trang 1 / 2');
    fireEvent.click(screen.getByRole('button', { name: 'Trang sau' }));
    await screen.findByText('Cảnh báo trang 2 A');
    expect(screen.getByText('Cảnh báo trang 2 B')).toBeInTheDocument();

    const readAllBtn = screen.getByRole('button', { name: /Đánh dấu tất cả đã đọc/i });
    expect(readAllBtn).not.toBeDisabled();

    // Start concurrent PATCH on A, then on tail item B (scope to list to exclude SegmentedControl "Đã đọc" tab)
    const alertsList = container.querySelector('.kds-alerts__list');
    const markBtns = within(alertsList).getAllByRole('button', { name: 'Đã đọc' });
    fireEvent.click(markBtns[0]);
    // P0 #5: handleReadAll must be disabled while busyAlertIds.size > 0
    expect(readAllBtn).toBeDisabled();

    fireEvent.click(within(alertsList).getByRole('button', { name: 'Đã đọc' }));

    // B resolves first (sets pendingClamp), then A FAILS (must clear pendingClamp & restore A!)
    resolveB({ data: { id: 'a3', is_read: true } });
    await waitFor(() => {
      expect(screen.getByText(/Đã đánh dấu cảnh báo đã đọc/i)).toBeInTheDocument();
    });

    rejectA(new Error('Lỗi đánh dấu A'));
    await waitFor(() => {
      expect(screen.getAllByText('Lỗi đánh dấu A').length).toBeGreaterThan(0);
    });
    expect(document.querySelector('.kds-toast--danger')).toHaveTextContent('Lỗi đánh dấu A');
    // Must stay on page 2 (NOT wrongly clamped to page 1!) and restore item A
    expect(screen.getByText('Trang 2 / 2')).toBeInTheDocument();
    expect(screen.getByText('Cảnh báo trang 2 A')).toBeInTheDocument();
    expect(readAllBtn).not.toBeDisabled();

    // P1 #12: Inline clamping when page > nextPag.pages fetches page 1 inline with ZERO empty flash
    serverPage2Empty = true;
    const callsBeforeRetry = getAlertsSpy.mock.calls.length;
    fireEvent.click(screen.getByRole('button', { name: /Thử lại/i }));

    await waitFor(() => {
      expect(screen.getByText('Cảnh báo trang 1')).toBeInTheDocument();
    });
    expect(screen.queryByText('Không có cảnh báo nào')).not.toBeInTheDocument();
    // Exactly 2 calls for inline clamp (page 2 empty -> inline page 1), zero redundant 3rd fetch!
    const callsAfterClamp = getAlertsSpy.mock.calls
      .slice(callsBeforeRetry)
      .filter((args) => args[0]?.limit !== 1);
    expect(callsAfterClamp).toHaveLength(2);
    expect(callsAfterClamp[0][0]).toMatchObject({ page: 2, isRead: 'false' });
    expect(callsAfterClamp[1][0]).toMatchObject({ page: 1, isRead: 'false' });

    // P0 #5: Filter switch while PATCH is in-flight must NOT decrement new tab's page or abort its load
    let resolveStalePatch;
    vi.spyOn(api, 'markAlertRead').mockImplementationOnce(
      () =>
        new Promise((res) => {
          resolveStalePatch = res;
        })
    );
    fireEvent.click(
      within(container.querySelector('.kds-alerts__list')).getByRole('button', { name: 'Đã đọc' })
    );
    fireEvent.click(screen.getByRole('button', { name: 'Tất cả' }));
    await screen.findByText('Trang 1 / 2');

    const callsBeforeStaleResolve = getAlertsSpy.mock.calls.length;
    resolveStalePatch({ data: { id: 'a1', is_read: true } });
    await waitFor(() => {
      expect(screen.getByText('Trang 1 / 2')).toBeInTheDocument();
    });
    // Must not trigger a list reload on the new "Tất cả" tab (only background global unread limit:1 sync)
    const listReloadsAfterStale = getAlertsSpy.mock.calls
      .slice(callsBeforeStaleResolve)
      .filter((args) => args[0]?.limit !== 1);
    expect(listReloadsAfterStale).toHaveLength(0);
  });

  it('ChildFormDialog and RuleFormDialog apply mobile virtual-keyboard attrs, validation auto-focus + aria-invalid, and edit lock hint', () => {
    const { rerender } = render(
      <ChildFormDialog open editingChild={null} onClose={vi.fn()} onSaved={vi.fn()} />
    );

    const nameInput = screen.getByLabelText(/Tên hiển thị/i);
    const emailInput = screen.getByLabelText(/Email Google nhận diện/i);
    const birthInput = screen.getByLabelText(/Năm sinh/i);

    expect(nameInput).toHaveAttribute('autocomplete', 'off');
    expect(nameInput).toHaveAttribute('autocapitalize', 'words');
    expect(nameInput).toHaveAttribute('enterkeyhint', 'next');

    expect(emailInput).toHaveAttribute('inputmode', 'email');
    expect(emailInput).toHaveAttribute('autocomplete', 'off');
    expect(emailInput).toHaveAttribute('autocapitalize', 'none');
    expect(emailInput).toHaveAttribute('autocorrect', 'off');
    expect(emailInput).toHaveAttribute('spellcheck', 'false');
    expect(emailInput).toHaveAttribute('enterkeyhint', 'next');

    expect(birthInput).toHaveAttribute('inputmode', 'numeric');
    expect(birthInput).toHaveAttribute('step', '1');
    expect(birthInput).toHaveAttribute('autocomplete', 'off');
    expect(birthInput).toHaveAttribute('enterkeyhint', 'done');

    // Empty name submit -> auto-focuses #kds-child-name with aria-invalid + aria-describedby
    fireEvent.click(screen.getByRole('button', { name: 'Lưu hồ sơ' }));
    expect(document.activeElement).toBe(nameInput);
    expect(nameInput).toHaveAttribute('aria-invalid', 'true');
    expect(nameInput).toHaveAttribute('aria-describedby', 'kds-child-name-error');
    expect(document.querySelector('#kds-child-name-error.kds-field-error')).toBeInTheDocument();

    // Invalid email submit -> auto-focuses #kds-child-email with aria-invalid
    fireEvent.change(nameInput, { target: { value: 'Bảo An' } });
    fireEvent.change(emailInput, { target: { value: 'not-an-email' } });
    fireEvent.click(screen.getByRole('button', { name: 'Lưu hồ sơ' }));
    expect(document.activeElement).toBe(emailInput);
    expect(emailInput).toHaveAttribute('aria-invalid', 'true');
    expect(emailInput.getAttribute('aria-describedby')).toContain('kds-child-email-error');

    // Invalid birth year -> auto-focuses #kds-child-birth with aria-invalid
    fireEvent.change(emailInput, { target: { value: 'baoan@example.com' } });
    fireEvent.change(birthInput, { target: { value: '99' } });
    fireEvent.click(screen.getByRole('button', { name: 'Lưu hồ sơ' }));
    expect(document.activeElement).toBe(birthInput);
    expect(birthInput).toHaveAttribute('aria-invalid', 'true');

    // RuleFormDialog: virtual-keyboard attrs + auto-focus on invalid package/minutes + edit lock hint
    const children = [{ id: '10', display_name: 'Bảo An', is_demo: false }];
    rerender(
      <RuleFormDialog
        open
        editingRule={null}
        defaultChildId="10"
        childrenList={children}
        onClose={vi.fn()}
        onSaved={vi.fn()}
      />
    );

    // Switch type to app_limit so both #kds-rule-pkg and #kds-rule-mins are mounted
    fireEvent.click(screen.getByLabelText(/Loại quy tắc/i));
    fireEvent.click(screen.getByRole('option', { name: 'Giới hạn ứng dụng' }));

    const pkgInput = screen.getByLabelText(/Mã gói ứng dụng Android/i);
    const minsInput = screen.getByLabelText(/Ngưỡng thời gian/i);

    expect(pkgInput).toHaveAttribute('autocapitalize', 'none');
    expect(pkgInput).toHaveAttribute('autocorrect', 'off');
    expect(pkgInput).toHaveAttribute('spellcheck', 'false');
    expect(pkgInput).toHaveAttribute('autocomplete', 'off');
    expect(pkgInput).toHaveAttribute('inputmode', 'url');
    expect(pkgInput).toHaveAttribute('enterkeyhint', 'done');

    expect(minsInput).toHaveAttribute('inputmode', 'numeric');
    expect(minsInput).toHaveAttribute('step', '1');
    expect(minsInput).toHaveAttribute('autocomplete', 'off');
    expect(minsInput).toHaveAttribute('enterkeyhint', 'done');

    // Empty package -> auto-focuses #kds-rule-pkg with aria-invalid + aria-describedby
    fireEvent.click(screen.getByRole('button', { name: 'Lưu quy tắc' }));
    expect(document.activeElement).toBe(pkgInput);
    expect(pkgInput).toHaveAttribute('aria-invalid', 'true');
    expect(pkgInput.getAttribute('aria-describedby')).toContain('kds-rule-pkg-error');

    // Edit mode renders .kds-field-lock-hint under #kds-rule-child / #kds-rule-type
    rerender(
      <RuleFormDialog
        open
        editingRule={{
          id: 'r1',
          child_id: '10',
          type: 'daily_limit',
          config: { minutes: 90, days: [1, 2, 3, 4, 5] },
          enabled: true,
        }}
        defaultChildId="10"
        childrenList={children}
        onClose={vi.fn()}
        onSaved={vi.fn()}
      />
    );
    expect(document.querySelector('.kds-field-lock-hint')).toHaveTextContent(
      /Không đổi khi chỉnh sửa/i
    );
  });

  it('Settings enforces empty-name focus, delete-email mismatch hint, form Enter submit, and error/success toasts without inline status banner', async () => {
    const parent = {
      id: '1',
      email: 'parent@example.com',
      name: 'Phụ huynh',
      timezone: 'Asia/Ho_Chi_Minh',
    };
    const onAccountDeleted = vi.fn();
    vi.spyOn(api, 'updateMe').mockRejectedValueOnce(new Error('Không lưu được hồ sơ'));
    vi.spyOn(api, 'listConnectors').mockResolvedValue({ connectors: [] });
    const deleteAccountSpy = vi.spyOn(api, 'deleteAccount').mockResolvedValue(null);

    const { container } = render(
      <ToastProvider>
        <MemoryRouter>
          <Settings
            parent={parent}
            childrenList={[]}
            onAccountDeleted={onAccountDeleted}
          />
        </MemoryRouter>
      </ToastProvider>
    );

    const nameInput = screen.getByLabelText(/Tên hiển thị/i);
    expect(nameInput).toHaveAttribute('autocomplete', 'name');
    expect(nameInput).toHaveAttribute('autocapitalize', 'words');
    expect(nameInput).toHaveAttribute('enterkeyhint', 'done');

    // Empty name submit -> auto-focuses #kds-set-name with aria-invalid
    fireEvent.change(nameInput, { target: { value: '   ' } });
    fireEvent.click(screen.getByRole('button', { name: /Lưu thay đổi/i }));
    expect(document.activeElement).toBe(nameInput);
    expect(nameInput).toHaveAttribute('aria-invalid', 'true');
    expect(container.querySelector('#kds-set-name-error.kds-field-error')).toBeInTheDocument();

    // Failed save fires danger toast
    fireEvent.change(nameInput, { target: { value: 'Phụ huynh mới' } });
    fireEvent.click(screen.getByRole('button', { name: /Lưu thay đổi/i }));
    await waitFor(() => {
      expect(document.querySelector('.kds-toast--danger')).toHaveTextContent('Không lưu được hồ sơ');
    });

    // Delete account modal: form wrapper + email attrs + case mismatch inline error + Enter submit
    fireEvent.click(screen.getByRole('button', { name: 'Xóa tài khoản' }));
    const confirmInput = screen.getByLabelText(/Nhập chính xác email/i);
    expect(confirmInput.closest('form')).not.toBeNull();
    expect(confirmInput).toHaveAttribute('type', 'email');
    expect(confirmInput).toHaveAttribute('inputmode', 'email');
    expect(confirmInput).toHaveAttribute('autocapitalize', 'none');
    expect(confirmInput).toHaveAttribute('autocorrect', 'off');
    expect(confirmInput).toHaveAttribute('spellcheck', 'false');
    expect(confirmInput).toHaveAttribute('autocomplete', 'off');
    expect(confirmInput).toHaveAttribute('enterkeyhint', 'done');

    fireEvent.change(confirmInput, { target: { value: 'Parent@example.com' } });
    expect(confirmInput).toHaveAttribute('aria-invalid', 'true');
    expect(document.querySelector('#kds-confirm-delete-email-error.kds-field-error')).toHaveTextContent(
      /chữ hoa\/chữ thường/i
    );

    fireEvent.change(confirmInput, { target: { value: 'parent@example.com' } });
    expect(confirmInput).not.toHaveAttribute('aria-invalid');
    fireEvent.submit(confirmInput.closest('form'));

    await waitFor(() => {
      expect(deleteAccountSpy).toHaveBeenCalledTimes(1);
      expect(onAccountDeleted).toHaveBeenCalledTimes(1);
      expect(document.querySelector('.kds-toast--success')).toHaveTextContent('Đã xóa tài khoản.');
    });
    expect(container.querySelector('.kds-banner--ok')).toBeNull();
  });

  it('Rules & Alerts fire danger error toasts on failed mutations, Rules uses aria-describedby when 0 children, and Alerts scrolls top on pagination', async () => {
    const scrollSpy = vi.spyOn(window, 'scrollTo').mockImplementation(() => {});

    // 1. Rules: 0 children disables create button with aria-describedby (no touch-invisible title)
    const getRulesSpy = vi.spyOn(api, 'getRules').mockResolvedValueOnce({ data: [] });
    const emptyRules = render(
      <ToastProvider>
        <MemoryRouter>
          <Rules childrenList={[]} />
        </MemoryRouter>
      </ToastProvider>
    );
    const createBtn = screen.getByRole('button', { name: /Tạo quy tắc/i });
    expect(createBtn).toBeDisabled();
    expect(createBtn).not.toHaveAttribute('title');
    expect(createBtn.closest('.kds-rules__create-wrap')).not.toHaveAttribute('title');
    expect(createBtn).toHaveAttribute('aria-describedby', 'kds-rules-no-children-hint');
    expect(document.getElementById('kds-rules-no-children-hint')).toHaveTextContent(
      /Thêm ít nhất 1 hồ sơ trẻ/i
    );
    await waitFor(() => {
      expect(screen.getByText('Chưa có quy tắc nào')).toBeInTheDocument();
    });
    emptyRules.unmount();

    // 2. Rules: failed toggle & failed delete both fire danger toasts
    getRulesSpy.mockResolvedValue({
      data: [
        {
          id: 'r99',
          child_id: '10',
          child_name: 'Bé A',
          child_is_demo: false,
          type: 'daily_limit',
          config: { minutes: 60, days: [1, 2, 3, 4, 5] },
          enabled: true,
        },
      ],
    });
    vi.spyOn(api, 'updateRule').mockRejectedValueOnce(new Error('Lỗi bật tắt quy tắc'));
    vi.spyOn(api, 'deleteRule').mockRejectedValueOnce(new Error('Lỗi xóa quy tắc'));

    const rulesView = render(
      <ToastProvider>
        <MemoryRouter>
          <Rules childrenList={[{ id: '10', display_name: 'Bé A', is_demo: false }]} />
        </MemoryRouter>
      </ToastProvider>
    );

    const ruleSwitch = await screen.findByRole('switch', {
      name: /Tắt quy tắc Giới hạn ngày của Bé A/i,
    });
    fireEvent.click(ruleSwitch);
    await waitFor(() => {
      expect(document.querySelector('.kds-toast--danger')).toHaveTextContent('Lỗi bật tắt quy tắc');
    });

    fireEvent.click(screen.getByRole('button', { name: 'Xóa' }));
    fireEvent.click(screen.getByRole('button', { name: 'Xóa quy tắc' }));
    await waitFor(() => {
      const dangerToasts = Array.from(document.querySelectorAll('.kds-toast--danger')).map(
        (n) => n.textContent
      );
      expect(dangerToasts.some((t) => t.includes('Lỗi xóa quy tắc'))).toBe(true);
    });
    rulesView.unmount();

    // 3. Alerts: failed mark-all fires danger toast & pagination buttons scroll to top
    vi.spyOn(api, 'getAlerts').mockImplementation(async (params) => ({
      data: [
        {
          id: `a-${params?.page || 1}`,
          child_id: '10',
          child_name: 'Bé A',
          child_is_demo: false,
          type: 'daily_limit_exceeded',
          severity: 'warning',
          message: `Cảnh báo trang ${params?.page || 1}`,
          is_read: false,
          created_at: '2026-12-20T10:00:00.000Z',
        },
      ],
      pagination: { page: params?.page || 1, limit: params?.limit || 20, total: 2, pages: 2 },
    }));
    vi.spyOn(api, 'markAllAlertsRead').mockRejectedValueOnce(new Error('Lỗi đánh dấu tất cả'));

    render(
      <ToastProvider>
        <MemoryRouter>
          <Alerts
            parent={{ timezone: 'Asia/Ho_Chi_Minh' }}
            childrenList={[{ id: '10', display_name: 'Bé A', is_demo: false }]}
          />
        </MemoryRouter>
      </ToastProvider>
    );

    await screen.findByText('Cảnh báo trang 1');

    fireEvent.click(screen.getByRole('button', { name: /Đánh dấu tất cả đã đọc/i }));
    await waitFor(() => {
      expect(document.querySelector('.kds-toast--danger')).toHaveTextContent('Lỗi đánh dấu tất cả');
    });

    scrollSpy.mockClear();
    fireEvent.click(screen.getByRole('button', { name: 'Trang sau' }));
    expect(scrollSpy).toHaveBeenCalledWith({ top: 0, behavior: 'auto' });
    await screen.findByText('Cảnh báo trang 2');
  });

  it('Login sets document.title, fixes heading hierarchy (h1 first, headline is p), renders offline banner, and Overview ChildMonitorPanel uses h2', async () => {
    let isOnline = false;
    vi.spyOn(window.navigator, 'onLine', 'get').mockImplementation(() => isOnline);

    const loginView = render(
      <MemoryRouter initialEntries={['/login']}>
        <Login />
      </MemoryRouter>
    );

    expect(document.title).toBe('Đăng nhập — KidsGuard');
    const headline = loginView.container.querySelector('.kds-login__headline');
    expect(headline.tagName).toBe('P');
    const headings = loginView.container.querySelectorAll('h1, h2, h3');
    expect(headings[0].tagName).toBe('H1');
    expect(loginView.container.querySelector('.kds-offline-banner[role="alert"]')).toBeInTheDocument();

    act(() => {
      isOnline = true;
      window.dispatchEvent(new Event('online'));
    });
    expect(loginView.container.querySelector('.kds-offline-banner')).toBeNull();
    loginView.unmount();

    // ChildMonitorPanel section label uses <h2>
    vi.spyOn(api, 'getOverview').mockResolvedValue({
      date: '2026-12-20',
      timezone: 'Asia/Ho_Chi_Minh',
      real_summary: {
        children_count: 1,
        total_foreground_seconds: 1800,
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
          display_name: 'Bé Thật',
          is_demo: false,
          primary_source: 'mock',
          today_foreground_seconds: 1800,
          today_launches: 2,
          daily_limit_minutes: 60,
          top_app: null,
          unread_alerts_count: 0,
        },
      ],
      demo_children: [],
      unread_alerts_count: 0,
      recent_alerts: [],
    });

    render(
      <MemoryRouter>
        <Overview />
      </MemoryRouter>
    );
    await waitFor(() => {
      expect(
        screen.getByRole('heading', { level: 2, name: 'HỒ SƠ TRẺ THẬT' })
      ).toBeInTheDocument();
    });
  });
});

describe('Dialog component', () => {
  it('handles Escape closing and preserves focus when busy toggles', () => {
    const onClose = vi.fn();
    const { rerender } = render(
      <Dialog open title="Hộp thoại kiểm thử" onClose={onClose} busy={false}>
        <input aria-label="Tên hiển thị" />
      </Dialog>
    );

    const input = screen.getByLabelText('Tên hiển thị');
    input.focus();
    expect(document.activeElement).toBe(input);

    // Toggling busy must not steal focus back to the first focusable element, and blocks Escape
    rerender(
      <Dialog open title="Hộp thoại kiểm thử" onClose={onClose} busy={true}>
        <input aria-label="Tên hiển thị" />
      </Dialog>
    );
    expect(document.activeElement).toBe(input);
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onClose).not.toHaveBeenCalled();

    // Clearing busy keeps focus on input and re-enables Escape closing
    rerender(
      <Dialog open title="Hộp thoại kiểm thử" onClose={onClose} busy={false}>
        <input aria-label="Tên hiển thị" />
      </Dialog>
    );
    expect(document.activeElement).toBe(input);
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

describe('format.js utilities', () => {
  it('formats durations and compact durations accurately across boundaries', () => {
    expect(formatDuration(0)).toBe('0 phút');
    expect(formatDuration(-5)).toBe('0 phút');
    expect(formatDuration(30)).toBe('< 1 phút');
    expect(formatDuration(60)).toBe('1 phút');
    expect(formatDuration(900)).toBe('15 phút');
    expect(formatDuration(3600)).toBe('1 giờ');
    expect(formatDuration(5400)).toBe('1g 30p');

    expect(formatCompactDuration(0)).toBe('—');
    expect(formatCompactDuration(30)).toBe('<1p');
    expect(formatCompactDuration(900)).toBe('15p');
    expect(formatCompactDuration(3600)).toBe('1g');
    expect(formatCompactDuration(3900)).toBe('1g05');
  });

  it('formats rule parts for daily_limit, app_limit, app_block, bedtime, and null', () => {
    expect(
      formatRuleParts({
        type: 'daily_limit',
        config: { minutes: 90, days: [1, 2, 3, 4, 5, 6, 7] },
      })
    ).toEqual({
      target: 'Toàn bộ thiết bị',
      isMonoTarget: false,
      condition: '90 phút/ngày · Mỗi ngày',
    });

    expect(
      formatRuleParts({
        type: 'daily_limit',
        config: { minutes: 60, days: [1, 2, 3, 4, 5] },
      }).condition
    ).toBe('60 phút/ngày · T2–T6');

    expect(
      formatRuleParts({
        type: 'daily_limit',
        config: { minutes: 120, days: [6, 7] },
      }).condition
    ).toBe('120 phút/ngày · T7–CN');

    expect(
      formatRuleParts({
        type: 'daily_limit',
        config: { minutes: 45, days: [5, 1, 3] },
      }).condition
    ).toBe('45 phút/ngày · T2, T4, T6');

    expect(
      formatRuleParts({
        type: 'app_limit',
        target_package: 'com.google.android.youtube',
        config: { minutes: 30 },
      })
    ).toEqual({
      target: 'com.google.android.youtube',
      isMonoTarget: true,
      condition: 'Tối đa 30 phút/ngày',
    });

    expect(
      formatRuleParts({
        type: 'app_block',
        target_package: 'com.zhiliaoapp.musically',
        config: {},
      })
    ).toEqual({
      target: 'com.zhiliaoapp.musically',
      isMonoTarget: true,
      condition: 'Cảnh báo khi mở',
    });

    expect(
      formatRuleParts({
        type: 'bedtime',
        config: { start: '21:30', end: '06:30', days: [1, 2, 3, 4, 5, 6, 7] },
      })
    ).toEqual({
      target: '21:30 – 06:30',
      isMonoTarget: true,
      condition: 'Mỗi ngày · Tham chiếu',
    });

    expect(
      describeRuleSummary({
        type: 'app_block',
        target_package: 'com.zhiliaoapp.musically',
        config: {},
      })
    ).toBe('com.zhiliaoapp.musically · cảnh báo khi mở');

    expect(
      describeRuleSummary({
        type: 'bedtime',
        config: { start: '21:30', end: '06:30', days: [1, 2, 3, 4, 5] },
      })
    ).toBe('21:30 – 06:30 (T2–T6) · tham chiếu');

    expect(RULE_TYPE_LABELS).toEqual({
      daily_limit: 'Giới hạn ngày',
      app_limit: 'Giới hạn ứng dụng',
      app_block: 'App cần cảnh báo',
      bedtime: 'Giờ ngủ',
      school_time: 'Giờ học',
    });

    expect(formatRuleParts(null)).toEqual({
      target: '',
      isMonoTarget: false,
      condition: '',
    });
  });

  it('detects demo labels via hasDemoLabel without false positives', () => {
    expect(hasDemoLabel('Minh Anh (Demo)')).toBe(true);
    expect(hasDemoLabel('Hồ sơ (demo)')).toBe(true);
    expect(hasDemoLabel('Bé Thật')).toBe(false);
    expect(hasDemoLabel('Democratic')).toBe(false);
    expect(hasDemoLabel('')).toBe(false);
    expect(hasDemoLabel(null)).toBe(false);
  });

  it('formats data sources, device platforms, and child statuses into Vietnamese parent-facing labels', () => {
    expect(formatDataSource('mock')).toBe('Dữ liệu mẫu');
    expect(formatDataSource('agent')).toBe('Thiết bị trẻ');
    expect(formatDataSource('android')).toBe('android');
    expect(formatDataSource('')).toBe('');
    expect(formatDataSource(null)).toBe('');

    expect(formatDevicePlatform('android')).toBe('Android');
    expect(formatDevicePlatform('ANDROID')).toBe('Android');
    expect(formatDevicePlatform('ios')).toBe('iOS');
    expect(formatDevicePlatform('mock')).toBe('Dữ liệu mẫu');
    expect(formatDevicePlatform('custom')).toBe('custom');
    expect(formatDevicePlatform('')).toBe('');
    expect(formatDevicePlatform(null)).toBe('');

    expect(formatChildStatus('active')).toBe('Đang theo dõi');
    expect(formatChildStatus('paused')).toBe('Tạm dừng');
    expect(formatChildStatus('archived')).toBe('Đã lưu trữ');
    expect(formatChildStatus('custom')).toBe('custom');
    expect(formatChildStatus('')).toBe('');
    expect(formatChildStatus(undefined)).toBe('');
  });

  it('maps alert severity tones, partitions children by demo flag, and computes app limit status badges', () => {
    expect(getAlertSeverityTone('critical')).toBe('danger');
    expect(getAlertSeverityTone('warning')).toBe('warn');
    expect(getAlertSeverityTone('info')).toBe('accent');
    expect(getAlertSeverityTone(undefined)).toBe('accent');

    const partitioned = partitionChildrenByDemo([
      { id: '1', is_demo: false },
      { id: '2', is_demo: true },
      { id: '3', is_demo: false },
    ]);
    expect(partitioned.realChildren.map((c) => c.id)).toEqual(['1', '3']);
    expect(partitioned.demoChildren.map((c) => c.id)).toEqual(['2']);
    expect(partitionChildrenByDemo([])).toEqual({ realChildren: [], demoChildren: [] });

    expect(
      getAppLimitStatus(
        { is_watched: true, limit_minutes: 30, foreground_seconds: 2400 },
        { watchedLabel: 'App cần cảnh báo' }
      )
    ).toEqual({
      limitSeconds: 1800,
      isOverLimit: true,
      badge: { label: 'App cần cảnh báo', tone: 'danger' },
    });

    expect(
      getAppLimitStatus({ is_watched: false, limit_minutes: 30, foreground_seconds: 2400 })
    ).toEqual({
      limitSeconds: 1800,
      isOverLimit: true,
      badge: { label: 'Vượt 30p', tone: 'danger' },
    });

    expect(
      getAppLimitStatus({ is_watched: false, limit_minutes: 30, foreground_seconds: 1200 })
    ).toEqual({
      limitSeconds: 1800,
      isOverLimit: false,
      badge: { label: 'Hạn 30p', tone: 'neutral' },
    });

    expect(
      getAppLimitStatus({ is_watched: false, limit_minutes: null, foreground_seconds: 1200 })
    ).toEqual({
      limitSeconds: 0,
      isOverLimit: false,
      badge: null,
    });
  });
});
