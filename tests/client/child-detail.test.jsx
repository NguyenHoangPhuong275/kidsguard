import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { api } from '../../client/src/api/client.js';
import { ToastProvider } from '../../client/src/components/ui/Toast.jsx';
import { ChildDetail } from '../../client/src/pages/ChildDetail.jsx';

const BASE_CHILD = {
  id: '10',
  display_name: 'Minh Anh',
  google_email: 'minhanh@example.com',
  is_demo: false,
  primary_source: 'mock',
  primary_source_locked: false,
  effective_timezone: 'Asia/Ho_Chi_Minh',
  today_date: '2026-12-20',
  today_foreground_seconds: 7200,
  unread_alerts_count: 2,
  rules: [
    {
      id: 'r1',
      type: 'daily_limit',
      config: { minutes: 90, days: [1, 2, 3, 4, 5, 6, 7] },
      enabled: true,
    },
  ],
  devices: [
    {
      id: 'd1',
      name: 'Pixel 7a',
      platform: 'android',
      is_demo: false,
      last_seen_at: '2026-12-20T09:00:00.000Z',
      battery_level: 82,
    },
  ],
};

function makeUsage({
  days = 14,
  source = 'mock',
  daily = [
    { date: '2026-12-19', foreground_seconds: 3600, launch_count: 6 },
    { date: '2026-12-20', foreground_seconds: 7200, launch_count: 10 },
  ],
  to = '2026-12-20',
  dailyLimitMinutes = 90,
} = {}) {
  return {
    source,
    days,
    from: daily[0]?.date || to,
    to,
    daily_limit_minutes: dailyLimitMinutes,
    daily_limit_days: [1, 2, 3, 4, 5, 6, 7],
    daily,
    summary: {
      total_foreground_seconds: daily.reduce((s, d) => s + d.foreground_seconds, 0),
      average_foreground_seconds: daily.length
        ? Math.round(daily.reduce((s, d) => s + d.foreground_seconds, 0) / daily.length)
        : 0,
      peak_foreground_seconds: daily.reduce((m, d) => Math.max(m, d.foreground_seconds), 0),
      peak_date: to,
    },
    top_apps: [
      {
        package_name: 'com.google.android.youtube',
        app_name: 'YouTube',
        foreground_seconds: 3600,
        launch_count: 8,
        share_percent: 50,
        is_watched: false,
        limit_minutes: 30,
      },
    ],
  };
}

function makeApps({ date = '2026-12-20', totalSeconds = 7200 } = {}) {
  return {
    date,
    total_foreground_seconds: totalSeconds,
    apps: [
      {
        package_name: 'com.zhiliaoapp.musically',
        app_name: 'TikTok',
        foreground_seconds: 900,
        launch_count: 4,
        share_percent: 12.5,
        is_watched: true,
        limit_minutes: null,
      },
      {
        package_name: 'com.google.android.youtube',
        app_name: 'YouTube',
        foreground_seconds: 2400,
        launch_count: 8,
        share_percent: 33.3,
        is_watched: false,
        limit_minutes: 30,
      },
      {
        package_name: 'com.duolingo',
        app_name: 'Duolingo',
        foreground_seconds: 1200,
        launch_count: 3,
        share_percent: 16.7,
        is_watched: false,
        limit_minutes: 45,
      },
    ],
  };
}

function renderChildDetail(initialPath = '/children/10') {
  return render(
    <MemoryRouter initialEntries={[initialPath]}>
      <Routes>
        <Route path="/children/:id" element={<ChildDetail />} />
      </Routes>
    </MemoryRouter>
  );
}

describe('ChildDetail page', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('isolates Today KPI on alternate sourceOverride and fires zero extra fetches when re-selecting primary_source', async () => {
    vi.spyOn(api, 'getChild').mockResolvedValue({ data: BASE_CHILD });
    const usageSpy = vi.spyOn(api, 'getChildUsage').mockImplementation(async (_id, params) => {
      if (params?.source === 'agent') {
        // Alternate source has NO row for child.today_date (2026-12-20)
        return makeUsage({
          source: 'agent',
          daily: [{ date: '2026-12-19', foreground_seconds: 600, launch_count: 1 }],
          to: '2026-12-19',
        });
      }
      return makeUsage({ source: 'mock' });
    });
    const appsSpy = vi.spyOn(api, 'getChildApps').mockResolvedValue(makeApps());

    renderChildDetail();

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'Minh Anh' })).toBeInTheDocument();
      expect(
        screen.getByRole('region', { name: /Chi tiết ứng dụng ngày 2026-12-20/i })
      ).toBeInTheDocument();
    });

    // App table limit badges from getAppLimitStatus
    const appTableRegion = screen.getByRole('region', {
      name: /Chi tiết ứng dụng ngày 2026-12-20/i,
    });
    expect(within(appTableRegion).getByText('App cần cảnh báo')).toBeInTheDocument();
    expect(within(appTableRegion).getByText('Vượt 30p')).toBeInTheDocument();
    expect(within(appTableRegion).getByText('Hạn 45p')).toBeInTheDocument();

    // Primary source Today KPI shows 2 giờ (7200s)
    const commandCard = screen.getByRole('region', { name: 'Tổng quan hồ sơ trẻ' });
    const todayKpiCell = commandCard.querySelector('.kds-detail__kpi-cell');
    expect(within(todayKpiCell).getByText('2 giờ')).toBeInTheDocument();
    expect(usageSpy).toHaveBeenCalledTimes(1);
    expect(appsSpy).toHaveBeenCalledTimes(1);

    // Re-selecting already-active primary_source ('mock') must fire ZERO extra API requests
    const sourceCombo = screen.getByRole('combobox', { name: 'Chọn nguồn dữ liệu để xem' });
    fireEvent.click(sourceCombo);
    fireEvent.click(screen.getByRole('option', { name: /Nguồn: Dữ liệu mẫu/i }));
    expect(usageSpy).toHaveBeenCalledTimes(1);
    expect(appsSpy).toHaveBeenCalledTimes(1);

    // Switching to alternate source ('agent') with no today row must isolate Today KPI to 0 phút
    // (must NOT fall back to child.today_foreground_seconds = 7200 / 2 giờ)
    fireEvent.click(sourceCombo);
    fireEvent.click(screen.getByRole('option', { name: /Nguồn: Thiết bị trẻ/i }));

    await waitFor(() => {
      expect(usageSpy).toHaveBeenCalledWith(
        '10',
        expect.objectContaining({ days: 14, source: 'agent' })
      );
      expect(within(todayKpiCell).getByText('0 phút')).toBeInTheDocument();
    });
    expect(within(todayKpiCell).queryByText('2 giờ')).not.toBeInTheDocument();
    // selectedDate synced to new response `to` because 2026-12-20 is not in agent daily
    await waitFor(() => {
      expect(appsSpy).toHaveBeenCalledWith(
        '10',
        expect.objectContaining({ date: '2026-12-19', source: 'agent' })
      );
    });

    // Switching back to primary_source ('mock') normalizes sourceOverride to '' (source: undefined)
    fireEvent.click(sourceCombo);
    fireEvent.click(screen.getByRole('option', { name: /Nguồn: Dữ liệu mẫu/i }));

    await waitFor(() => {
      expect(usageSpy).toHaveBeenLastCalledWith(
        '10',
        expect.objectContaining({ days: 14, source: undefined })
      );
    });
  });

  it('switches 7/14/30 day windows, preserves or syncs selectedDate, and shows appsError banner with retry', async () => {
    vi.spyOn(api, 'getChild').mockResolvedValue({ data: BASE_CHILD });
    const usageSpy = vi.spyOn(api, 'getChildUsage').mockImplementation(async (_id, params) => {
      if (params?.days === 7) {
        return makeUsage({
          days: 7,
          daily: [
            { date: '2026-12-18', foreground_seconds: 1800, launch_count: 2 },
            { date: '2026-12-19', foreground_seconds: 3600, launch_count: 4 },
          ],
          to: '2026-12-19',
        });
      }
      if (params?.days === 30) {
        return makeUsage({
          days: 30,
          daily: [
            { date: '2026-12-19', foreground_seconds: 3600, launch_count: 4 },
            { date: '2026-12-20', foreground_seconds: 5400, launch_count: 8 },
          ],
          to: '2026-12-20',
        });
      }
      return makeUsage({ days: 14 });
    });

    const appsSpy = vi
      .spyOn(api, 'getChildApps')
      .mockResolvedValueOnce(makeApps({ date: '2026-12-20', totalSeconds: 7200 }))
      .mockRejectedValueOnce(new Error('Lỗi tải ứng dụng ngày'))
      .mockResolvedValue(makeApps({ date: '2026-12-19', totalSeconds: 3600 }));

    renderChildDetail();

    await waitFor(() => {
      expect(screen.getByText('Tổng 14 ngày')).toBeInTheDocument();
    });

    // Switch to 7 ngày: 2026-12-20 not in 7-day daily -> selectedDate syncs to 2026-12-19, apps call rejects
    fireEvent.click(screen.getByRole('button', { name: '7 ngày' }));

    await waitFor(() => {
      expect(usageSpy).toHaveBeenCalledWith('10', expect.objectContaining({ days: 7 }));
      expect(screen.getByText('Tổng 7 ngày')).toBeInTheDocument();
      expect(screen.getAllByText('Lỗi tải ứng dụng ngày').length).toBeGreaterThan(0);
    });
    expect(screen.getByText('Tổng thời lượng: 0 phút')).toBeInTheDocument();

    // Retry loads apps cleanly
    const retryButtons = screen.getAllByRole('button', { name: /Thử lại/i });
    fireEvent.click(retryButtons[0]);

    await waitFor(() => {
      expect(appsSpy).toHaveBeenCalledTimes(3);
      expect(screen.getByText('Tổng thời lượng: 1 giờ')).toBeInTheDocument();
    });

    // Switch to 30 ngày: 2026-12-19 IS present in 30-day daily -> selectedDate stays 2026-12-19
    fireEvent.click(screen.getByRole('button', { name: '30 ngày' }));
    await waitFor(() => {
      expect(usageSpy).toHaveBeenCalledWith('10', expect.objectContaining({ days: 30 }));
      expect(screen.getByText('Tổng 30 ngày')).toBeInTheDocument();
    });
    expect(screen.getByText('Ứng dụng ngày 2026-12-19')).toBeInTheDocument();
  });

  it('renders back link and PageSkeleton while loading, syncs document.title, and gates apps Table behind TableSkeleton without false empty flash', async () => {
    let resolveChild;
    let resolveUsage;
    let resolveApps;

    vi.spyOn(api, 'getChild').mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveChild = resolve;
        })
    );
    vi.spyOn(api, 'getChildUsage').mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveUsage = resolve;
        })
    );
    vi.spyOn(api, 'getChildApps').mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveApps = resolve;
        })
    );

    renderChildDetail();

    // During initial childLoading: back link to /children and PageSkeleton status are immediately available
    expect(screen.getByRole('link', { name: /Hồ sơ trẻ/i })).toHaveAttribute('href', '/children');
    expect(screen.getByRole('status')).toHaveTextContent('Đang tải chi tiết hồ sơ trẻ...');
    expect(document.title).toBe('Chi tiết hồ sơ trẻ — KidsGuard');

    // Resolve child + usage while apps fetch is STILL pending
    resolveChild({ data: BASE_CHILD });
    resolveUsage(makeUsage({ to: '2026-12-20' }));

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'Minh Anh' })).toBeInTheDocument();
    });
    expect(document.title).toBe('Minh Anh — KidsGuard');

    // P0 #5: Bottom apps Table & subtitle MUST show skeleton and NEVER flash empty state or "0 phút" while loading
    expect(screen.getByText('Đang tải tổng thời lượng...')).toBeInTheDocument();
    expect(screen.getByText('Đang tải bảng ứng dụng...')).toBeInTheDocument();
    expect(screen.getByText('Đang tải ứng dụng trong ngày...')).toBeInTheDocument();
    expect(screen.queryByText('Chưa có ứng dụng nào trong ngày này.')).not.toBeInTheDocument();
    expect(screen.queryByText('Tổng thời lượng: 0 phút')).not.toBeInTheDocument();

    // Once apps resolves genuinely empty, real empty state renders cleanly
    resolveApps({ date: '2026-12-20', total_foreground_seconds: 0, apps: [] });

    await waitFor(() => {
      expect(screen.getByText('Chưa có ứng dụng nào trong ngày này.')).toBeInTheDocument();
      expect(screen.getByText('Tổng thời lượng: 0 phút')).toBeInTheDocument();
    });
    expect(screen.queryByText('Đang tải bảng ứng dụng...')).not.toBeInTheDocument();
  });

  it('displays real Android device metadata, opens PairDeviceDialog with reload on close, and revokes active devices after confirmation', async () => {
    const childWithDevices = {
      ...BASE_CHILD,
      status: 'active',
      devices: [
        {
          id: 'd1',
          child_id: '10',
          name: 'Galaxy S24 (Real)',
          platform: 'android',
          os_version: 'Android 15',
          agent_version: '1.0.0',
          battery_level: 84,
          is_charging: true,
          is_demo: false,
          status: 'active',
          last_seen_at: '2026-12-20T09:00:00.000Z',
        },
        {
          id: 'd2',
          child_id: '10',
          name: 'Pixel Cũ',
          platform: 'android',
          os_version: 'Android 13',
          battery_level: 41,
          is_charging: false,
          is_demo: false,
          status: 'revoked',
          last_seen_at: '2026-12-18T09:00:00.000Z',
        },
      ],
    };

    const getChildSpy = vi.spyOn(api, 'getChild').mockResolvedValue({ data: childWithDevices });
    vi.spyOn(api, 'getChildUsage').mockResolvedValue(makeUsage());
    vi.spyOn(api, 'getChildApps').mockResolvedValue(makeApps());
    const createCodeSpy = vi.spyOn(api, 'createPairingCode').mockResolvedValue({
      code: 'REAL-7890',
      child_id: '10',
      expires_at: new Date(Date.now() + 600_000).toISOString(),
      ttl_seconds: 600,
    });
    const revokeSpy = vi.spyOn(api, 'revokeDevice').mockResolvedValue({
      device: { ...childWithDevices.devices[0], status: 'revoked' },
    });

    render(
      <ToastProvider>
        <MemoryRouter initialEntries={['/children/10']}>
          <Routes>
            <Route path="/children/:id" element={<ChildDetail />} />
          </Routes>
        </MemoryRouter>
      </ToastProvider>
    );

    await waitFor(() => {
      expect(screen.getByText('Galaxy S24 (Real)')).toBeInTheDocument();
    });

    const devicesCard = screen.getByRole('heading', { name: 'Thiết bị đang gắn' }).closest('section');
    expect(within(devicesCard).getByText('Trạng thái đồng bộ và pin gần nhất')).toBeInTheDocument();

    // Active real device metadata
    expect(within(devicesCard).getByText('Android 15')).toBeInTheDocument();
    expect(within(devicesCard).getByText('Đang sạc · 84%')).toBeInTheDocument();
    expect(within(devicesCard).getByText('Đang hoạt động')).toBeInTheDocument();

    // Revoked device metadata without revoke button
    expect(within(devicesCard).getByText('Pixel Cũ')).toBeInTheDocument();
    expect(within(devicesCard).getByText('Android 13')).toBeInTheDocument();
    expect(within(devicesCard).getByText('Pin 41%')).toBeInTheDocument();
    expect(within(devicesCard).getByText('Đã thu hồi')).toBeInTheDocument();

    // Only 1 revoke button (for active non-demo device)
    const revokeButtons = within(devicesCard).getAllByRole('button', { name: /Thu hồi/i });
    expect(revokeButtons).toHaveLength(1);

    // Compact "Ghép thiết bị" button opens PairDeviceDialog and reloads child detail on close
    fireEvent.click(within(devicesCard).getByRole('button', { name: /Ghép thiết bị/i }));
    await waitFor(() => {
      expect(createCodeSpy).toHaveBeenCalledWith('10', expect.any(Object));
      expect(screen.getByText('REAL-7890')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: 'Đóng' }));
    await waitFor(() => {
      expect(getChildSpy).toHaveBeenCalledTimes(2);
    });

    // Clicking "Thu hồi" opens ConfirmDialog -> calls api.revokeDevice + Toast + reloads child detail
    fireEvent.click(within(devicesCard).getByRole('button', { name: /Thu hồi/i }));
    expect(revokeSpy).not.toHaveBeenCalled();

    const confirmDialog = screen.getByRole('dialog', { name: 'Thu hồi quyền đồng bộ thiết bị' });
    expect(confirmDialog).toHaveTextContent('Galaxy S24 (Real)');
    fireEvent.click(within(confirmDialog).getByRole('button', { name: 'Thu hồi thiết bị' }));

    await waitFor(() => {
      expect(revokeSpy).toHaveBeenCalledWith('d1');
      expect(document.querySelector('.kds-toast--success')).toHaveTextContent(
        'Đã thu hồi quyền đồng bộ của thiết bị.'
      );
      expect(getChildSpy).toHaveBeenCalledTimes(3);
    });
  });

  it('hides Ghép thiết bị button for demo or archived children', async () => {
    vi.spyOn(api, 'getChild').mockResolvedValueOnce({
      data: { ...BASE_CHILD, is_demo: true, status: 'active', devices: [] },
    });
    vi.spyOn(api, 'getChildUsage').mockResolvedValue(makeUsage());
    vi.spyOn(api, 'getChildApps').mockResolvedValue(makeApps());

    const demoView = renderChildDetail();
    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'Thiết bị đang gắn' })).toBeInTheDocument();
    });
    expect(screen.queryByRole('button', { name: /Ghép thiết bị/i })).not.toBeInTheDocument();
    demoView.unmount();

    vi.spyOn(api, 'getChild').mockResolvedValueOnce({
      data: { ...BASE_CHILD, is_demo: false, status: 'archived', devices: [] },
    });

    renderChildDetail();
    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'Thiết bị đang gắn' })).toBeInTheDocument();
    });
    expect(screen.queryByRole('button', { name: /Ghép thiết bị/i })).not.toBeInTheDocument();
  });
});
