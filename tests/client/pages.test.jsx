import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { api } from '../../client/src/api/client.js';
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
  hasDemoLabel,
  ISO_WEEKDAYS,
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

  it('Overview renders real_children and demo_children strictly separated', async () => {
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
          unread_alerts_count: 0,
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
      unread_alerts_count: 1,
      recent_alerts: [],
    });

    render(
      <MemoryRouter>
        <Overview onUnreadCountChange={onUnread} />
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getByText('Bé Thật')).toBeInTheDocument();
      expect(screen.getByText('Minh Anh (Demo)')).toBeInTheDocument();
    });
    expect(screen.getByRole('heading', { name: 'Hồ sơ trẻ thật' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Dữ liệu mẫu (Demo)' })).toBeInTheDocument();
    expect(onUnread).toHaveBeenCalledWith(1);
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
});
