import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { api } from '../../client/src/api/client.js';
import { Dialog } from '../../client/src/components/ui/Dialog.jsx';
import { Login } from '../../client/src/pages/Login.jsx';
import { Overview } from '../../client/src/pages/Overview.jsx';
import { Rules } from '../../client/src/pages/Rules.jsx';
import { Settings } from '../../client/src/pages/Settings.jsx';
import {
  formatCompactDuration,
  formatDuration,
  formatRuleParts,
  hasDemoLabel,
  ISO_WEEKDAYS,
} from '../../client/src/utils/format.js';

describe('Dashboard pages (Overview, Rules, Settings, Login)', () => {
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

  it('Rules displays "App cần cảnh báo", requires confirmation dialog before deleting, and blocks empty days', async () => {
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

    render(
      <MemoryRouter>
        <Rules
          childrenList={[{ id: '10', display_name: 'Minh Anh (Demo)', is_demo: true }]}
        />
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getByText('App cần cảnh báo')).toBeInTheDocument();
    });

    // Clicking "Xóa" opens confirmation dialog instead of deleting immediately
    fireEvent.click(screen.getByRole('button', { name: 'Xóa' }));
    expect(delSpy).not.toHaveBeenCalled();
    expect(screen.getByRole('dialog', { name: /Xác nhận xóa quy tắc/i })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Xóa quy tắc' }));
    await waitFor(() => {
      expect(delSpy).toHaveBeenCalledWith('101');
    });

    // Open RuleFormDialog, deselect all ISO weekdays, and verify client validation blocks empty days
    fireEvent.click(screen.getByRole('button', { name: /Tạo quy tắc/i }));
    expect(screen.getByRole('dialog', { name: /Tạo quy tắc cảnh báo/i })).toBeInTheDocument();

    for (const day of ISO_WEEKDAYS) {
      fireEvent.click(screen.getByRole('button', { name: day.label }));
    }

    fireEvent.click(screen.getByRole('button', { name: 'Lưu quy tắc' }));
    expect(screen.getByRole('alert')).toHaveTextContent(/ít nhất 1 ngày trong tuần/i);
    expect(createSpy).not.toHaveBeenCalled();
  });

  it('Settings preserves unlisted IANA timezone and enforces exact email confirmation before account deletion', async () => {
    const parent = {
      id: '1',
      email: 'parent@example.com',
      name: 'Phụ huynh',
      timezone: 'Asia/Seoul',
    };

    render(
      <MemoryRouter>
        <Settings parent={parent} />
      </MemoryRouter>
    );

    // Asia/Seoul (not in COMMON_TIMEZONES) is preserved in the select
    const tzSelect = screen.getByLabelText(/Múi giờ gia đình/i);
    expect(tzSelect.value).toBe('Asia/Seoul');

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
      condition: 'Cảnh báo ngay khi mở (chưa chặn thiết bị)',
    });

    expect(
      formatRuleParts({
        type: 'bedtime',
        config: { start: '21:30', end: '06:30', days: [1, 2, 3, 4, 5, 6, 7] },
      })
    ).toEqual({
      target: '21:30 – 06:30',
      isMonoTarget: true,
      condition: 'Mỗi ngày · Chỉ lưu lịch ở MVP',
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
});
