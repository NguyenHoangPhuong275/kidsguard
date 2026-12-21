import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  api,
  formatApiError,
  setCsrfToken,
} from '../../client/src/api/client.js';
import { ChildFormDialog } from '../../client/src/components/children/ChildFormDialog.jsx';
import { PairDeviceDialog } from '../../client/src/components/children/PairDeviceDialog.jsx';
import { RuleFormDialog } from '../../client/src/components/rules/RuleFormDialog.jsx';
import { ConnectorsSection } from '../../client/src/components/settings/ConnectorsSection.jsx';
import { ToastProvider } from '../../client/src/components/ui/Toast.jsx';
import { ChildDetail } from '../../client/src/pages/ChildDetail.jsx';
import {
  formatConnectorStatus,
  formatConnectorType,
  formatDeliveryDirection,
  formatDevicePlatform,
  getConnectorCategory,
  getConnectorStatusTone,
  getDeviceFreshness,
  getDevicePlatformIcon,
} from '../../client/src/utils/format.js';

const BANNED_JARGON_RE =
  /Phase 1|Phase 2|Top app|\bforeground\b|Calendar grid|audit log|\bredact\b|target_package|\bbackend\b|\busage\b|\bMVP\b|\bdashboard\b|\bOAuth\b|\bbase32\b|\bBearer\b|POST \/api\/usage|\bis_demo\b|\bSSRF\b|\bHMAC\b|\bJSONB\b/i;

const ACTIVE_CHILDREN = [
  { id: '10', display_name: 'Bảo An', is_demo: false, status: 'active', devices_count: 2 },
  { id: '11', display_name: 'Gia Minh', is_demo: false, status: 'active', devices_count: 0 },
  { id: '12', display_name: 'Hồ sơ lưu trữ', is_demo: false, status: 'archived', devices_count: 0 },
  { id: '13', display_name: 'Minh Anh (Demo)', is_demo: true, status: 'active', devices_count: 1 },
];

const SAMPLE_TELEGRAM = {
  id: 'c1',
  parent_id: '1',
  child_id: null,
  child_name: null,
  type: 'telegram',
  name: 'Telegram gia đình',
  enabled: true,
  config: { chat_id: '-100123456' },
  has_secret: true,
  secret_preview: '••••9876',
  status: 'active',
  last_tested_at: '2026-12-21T08:00:00.000Z',
  last_synced_at: null,
  last_error: null,
  created_at: '2026-12-20T08:00:00.000Z',
  updated_at: '2026-12-21T08:00:00.000Z',
};

const SAMPLE_NEXTDNS = {
  id: 'c2',
  parent_id: '1',
  child_id: '10',
  child_name: 'Bảo An',
  type: 'nextdns',
  name: 'NextDNS nhà',
  enabled: true,
  config: { profile_id: 'abc123' },
  has_secret: true,
  secret_preview: '••••4321',
  status: 'active',
  last_tested_at: '2026-12-21T07:30:00.000Z',
  last_synced_at: '2026-12-21T08:15:00.000Z',
  last_error: null,
  created_at: '2026-12-20T09:00:00.000Z',
  updated_at: '2026-12-21T08:15:00.000Z',
};

const SAMPLE_WEBHOOK = {
  id: 'c3',
  parent_id: '1',
  child_id: '10',
  child_name: 'Bảo An',
  type: 'webhook',
  name: 'Webhook n8n',
  enabled: true,
  config: { url: 'https://hooks.example.com/kg' },
  has_secret: true,
  secret_preview: '••••1122',
  status: 'error',
  last_tested_at: '2026-12-21T08:10:00.000Z',
  last_synced_at: null,
  last_error: 'HTTP 502 Bad Gateway',
  created_at: '2026-12-20T10:00:00.000Z',
  updated_at: '2026-12-21T08:10:00.000Z',
};

function makeUsage({ source = 'agent', to = '2026-12-21' } = {}) {
  return {
    source,
    days: 14,
    from: '2026-12-20',
    to,
    daily_limit_minutes: 90,
    daily_limit_days: [1, 2, 3, 4, 5, 6, 7],
    daily: [
      { date: '2026-12-20', foreground_seconds: 1800, launch_count: 3 },
      { date: '2026-12-21', foreground_seconds: 4200, launch_count: 9 },
    ],
    summary: {
      total_foreground_seconds: 6000,
      average_foreground_seconds: 3000,
      peak_foreground_seconds: 4200,
      peak_date: '2026-12-21',
    },
    top_apps: [
      {
        package_name: 'web:youtube.com',
        app_name: 'YouTube',
        foreground_seconds: 2400,
        launch_count: 5,
        share_percent: 40,
        is_watched: false,
        limit_minutes: 30,
      },
    ],
  };
}

function makeApps({ date = '2026-12-21' } = {}) {
  return {
    date,
    total_foreground_seconds: 4200,
    apps: [
      {
        package_name: 'web:youtube.com',
        app_name: 'YouTube',
        foreground_seconds: 2400,
        launch_count: 5,
        share_percent: 57.1,
        is_watched: false,
        limit_minutes: 30,
      },
      {
        package_name: 'win:chrome',
        app_name: 'Google Chrome',
        foreground_seconds: 1800,
        launch_count: 4,
        share_percent: 42.9,
        is_watched: false,
        limit_minutes: null,
      },
    ],
  };
}

describe('Multi-Platform PairDeviceDialog', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('switches across all 5 platform tabs via click & keyboard, copies CLI commands, keeps Web path copyable on expiry, and has 0 banned jargon', async () => {
    vi.useFakeTimers();
    const baseNow = new Date('2026-12-21T06:00:00.000Z').getTime();
    vi.setSystemTime(baseNow);

    const writeTextMock = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(window.navigator, 'clipboard', {
      configurable: true,
      value: { writeText: writeTextMock },
    });

    vi.spyOn(api, 'createPairingCode').mockResolvedValue({
      code: 'MPLT-9876',
      child_id: '10',
      expires_at: new Date(baseNow + 2000).toISOString(),
      ttl_seconds: 2,
    });

    render(
      <ToastProvider>
        <PairDeviceDialog open child={ACTIVE_CHILDREN[0]} onClose={vi.fn()} />
      </ToastProvider>
    );

    await act(async () => {
      await Promise.resolve();
    });

    const dialog = screen.getByRole('dialog', { name: 'Kết nối thiết bị đa nền tảng' });
    expect(document.querySelectorAll('select').length).toBe(0);

    const tablist = within(dialog).getByRole('tablist', { name: 'Chọn nền tảng thiết bị' });
    const tabs = within(tablist).getAllByRole('tab');
    expect(tabs.map((t) => t.textContent.trim())).toEqual([
      'Android',
      'Windows',
      'macOS / Linux',
      'Trình duyệt Web',
      'iOS',
    ]);

    // Default Android tab shows adb:sync command and copies it
    expect(within(dialog).getByText('npm run adb:sync -- --pair-code MPLT-9876')).toBeInTheDocument();
    expect(dialog.textContent || '').not.toMatch(BANNED_JARGON_RE);

    // ArrowRight -> Windows tab
    fireEvent.keyDown(tabs[0], { key: 'ArrowRight' });
    expect(tabs[1]).toHaveAttribute('aria-selected', 'true');
    expect(
      within(dialog).getByText('npm run windows:sync -- --pair-code MPLT-9876')
    ).toBeInTheDocument();

    await act(async () => {
      fireEvent.click(within(dialog).getByRole('button', { name: /Sao chép lệnh/i }));
      await Promise.resolve();
    });
    expect(writeTextMock).toHaveBeenCalledWith('npm run windows:sync -- --pair-code MPLT-9876');
    expect(document.querySelector('.kds-toast--success')).toHaveTextContent(
      'Đã sao chép lệnh ghép nối Windows.'
    );
    expect(dialog.textContent || '').not.toMatch(BANNED_JARGON_RE);

    // ArrowRight -> macOS / Linux tab
    fireEvent.keyDown(tabs[1], { key: 'ArrowRight' });
    expect(tabs[2]).toHaveAttribute('aria-selected', 'true');
    expect(
      within(dialog).getByText('npm run desktop:sync -- --pair-code MPLT-9876')
    ).toBeInTheDocument();
    expect(dialog.textContent || '').not.toMatch(BANNED_JARGON_RE);

    // End -> iOS tab
    fireEvent.keyDown(tabs[2], { key: 'End' });
    expect(tabs[4]).toHaveAttribute('aria-selected', 'true');
    expect(
      within(dialog).getByText('npm run ios:sync -- --pair-code MPLT-9876')
    ).toBeInTheDocument();
    expect(dialog.textContent || '').not.toMatch(BANNED_JARGON_RE);

    // ArrowLeft -> Trình duyệt Web tab
    fireEvent.keyDown(tabs[4], { key: 'ArrowLeft' });
    expect(tabs[3]).toHaveAttribute('aria-selected', 'true');
    expect(within(dialog).getByText('extensions/browser-tracker')).toBeInTheDocument();
    expect(dialog.textContent || '').not.toMatch(BANNED_JARGON_RE);

    // Expire the code: Web path copy stays enabled (requiresCode: false), CLI copy disables
    act(() => {
      vi.advanceTimersByTime(2500);
    });
    expect(within(dialog).getByText('Mã đã hết hạn — tạo mã mới')).toBeInTheDocument();
    const copyPathBtn = within(dialog).getByRole('button', { name: /Sao chép đường dẫn/i });
    expect(copyPathBtn).not.toBeDisabled();

    // Home -> Android tab: CLI command copy button must be disabled once expired
    fireEvent.keyDown(tabs[3], { key: 'Home' });
    expect(tabs[0]).toHaveAttribute('aria-selected', 'true');
    expect(within(dialog).getByRole('button', { name: /Sao chép lệnh/i })).toBeDisabled();
  });
});

describe('Settings ConnectorsSection & ConnectorFormDialog', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('renders empty state, creates Telegram/Discord/Webhook/NextDNS/AdGuard connectors with strict validation & zero native selects', async () => {
    const listSpy = vi.spyOn(api, 'listConnectors').mockResolvedValue({ connectors: [] });
    const createSpy = vi.spyOn(api, 'createConnector').mockImplementation(async (payload) => ({
      connector: {
        id: 'new-1',
        parent_id: '1',
        child_id: payload.child_id,
        child_name: payload.child_id === '10' ? 'Bảo An' : null,
        type: payload.type,
        name: payload.name,
        enabled: payload.enabled,
        config: payload.config,
        has_secret: Boolean(payload.secret),
        secret_preview: payload.secret ? '••••9999' : null,
        status: payload.enabled ? 'active' : 'disabled',
        last_tested_at: null,
        last_synced_at: null,
        last_error: null,
      },
    }));

    const { container } = render(
      <ToastProvider>
        <MemoryRouter>
          <ConnectorsSection childrenList={ACTIVE_CHILDREN} />
        </MemoryRouter>
      </ToastProvider>
    );

    await screen.findByText(/Chưa có kết nối ngoài nào/i);
    expect(document.querySelectorAll('select').length).toBe(0);
    expect(container.textContent || '').not.toMatch(BANNED_JARGON_RE);

    // Open create dialog via empty-state CTA
    fireEvent.click(screen.getByRole('button', { name: /Thêm kết nối đầu tiên/i }));
    const dialog = screen.getByRole('dialog', { name: 'Thêm kết nối nền tảng ngoài' });
    expect(document.querySelectorAll('select').length).toBe(0);
    expect(dialog.querySelector('form')).toHaveAttribute('novalidate');

    // Empty submit validates name first and focuses #kds-conn-name
    fireEvent.click(within(dialog).getByRole('button', { name: 'Lưu kết nối' }));
    const nameInput = within(dialog).getByLabelText(/Tên hiển thị kết nối/i);
    expect(document.activeElement).toBe(nameInput);
    expect(nameInput).toHaveAttribute('aria-invalid', 'true');
    expect(nameInput).toHaveAttribute('aria-describedby', 'kds-conn-name-error');
    expect(createSpy).not.toHaveBeenCalled();

    // Switch to Discord -> reject non-Discord URL with aria-invalid + focus on #kds-conn-secret
    fireEvent.change(nameInput, { target: { value: 'Discord gia đình' } });
    fireEvent.click(within(dialog).getByLabelText(/Loại kết nối/i));
    fireEvent.click(screen.getByRole('option', { name: /^Discord/i }));

    const secretInput = within(dialog).getByLabelText(/Đường dẫn nhận tin Discord/i);
    fireEvent.change(secretInput, { target: { value: 'http://evil.example.com/api/webhooks/1/2' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Lưu kết nối' }));
    expect(document.activeElement).toBe(secretInput);
    expect(secretInput).toHaveAttribute('aria-invalid', 'true');
    expect(within(dialog).getByRole('alert')).toHaveTextContent(/discord\.com/i);

    // Switch to AdGuard Home -> auto-selects first active real child, rejects username without password
    fireEvent.click(within(dialog).getByLabelText(/Loại kết nối/i));
    fireEvent.click(screen.getByRole('option', { name: /^AdGuard Home/i }));

    const childCombo = within(dialog).getByLabelText(/Hồ sơ trẻ thật cần đồng bộ/i);
    expect(childCombo.value).toBe('10');

    // Verify archived & demo children are excluded from connector child binding
    fireEvent.click(childCombo);
    const childListbox = screen.getByRole('listbox', { name: 'Hồ sơ trẻ thật cần đồng bộ' });
    expect(within(childListbox).getByRole('option', { name: 'Bảo An' })).toBeInTheDocument();
    expect(within(childListbox).getByRole('option', { name: 'Gia Minh' })).toBeInTheDocument();
    expect(within(childListbox).queryByRole('option', { name: /Hồ sơ lưu trữ/i })).not.toBeInTheDocument();
    expect(within(childListbox).queryByRole('option', { name: /Demo/i })).not.toBeInTheDocument();
    fireEvent.keyDown(window, { key: 'Escape' });

    fireEvent.change(within(dialog).getByLabelText(/Địa chỉ AdGuard Home/i), {
      target: { value: 'http://192.168.1.2:3000' },
    });
    fireEvent.change(within(dialog).getByLabelText(/Tên đăng nhập/i), {
      target: { value: 'admin' },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Lưu kết nối' }));
    expect(within(dialog).getByRole('alert')).toHaveTextContent(/Cần nhập mật khẩu/i);
    expect(createSpy).not.toHaveBeenCalled();

    // Switch to NextDNS -> invalid profile ID fails, valid payload creates connector cleanly
    fireEvent.click(within(dialog).getByLabelText(/Loại kết nối/i));
    fireEvent.click(screen.getByRole('option', { name: /^NextDNS/i }));
    const profileInput = within(dialog).getByLabelText(/Mã hồ sơ NextDNS/i);
    fireEvent.change(profileInput, { target: { value: 'bad profile!' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Lưu kết nối' }));
    expect(document.activeElement).toBe(profileInput);
    expect(profileInput).toHaveAttribute('aria-invalid', 'true');

    fireEvent.change(nameInput, { target: { value: 'NextDNS Bảo An' } });
    fireEvent.change(profileInput, { target: { value: 'prof_42' } });
    fireEvent.change(within(dialog).getByLabelText(/Khóa truy cập NextDNS/i), {
      target: { value: 'ndns-secret-key' },
    });

    listSpy.mockResolvedValueOnce({
      connectors: [
        {
          ...SAMPLE_NEXTDNS,
          id: 'new-1',
          name: 'NextDNS Bảo An',
          config: { profile_id: 'prof_42' },
        },
      ],
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Lưu kết nối' }));

    await waitFor(() => {
      expect(createSpy).toHaveBeenCalledWith({
        type: 'nextdns',
        name: 'NextDNS Bảo An',
        child_id: '10',
        enabled: true,
        config: { profile_id: 'prof_42' },
        secret: 'ndns-secret-key',
      });
      expect(document.querySelector('.kds-toast--success')).toHaveTextContent(
        'Đã thêm kết nối NextDNS Bảo An.'
      );
    });
  });

  it('supports editing with masked secret hint & optional secret clearing, live Test, DNS Sync, expandable Deliveries, optimistic Switch rollback, and ConfirmDialog delete', async () => {
    const onDataMutated = vi.fn();
    vi.spyOn(api, 'listConnectors').mockResolvedValue({
      connectors: [SAMPLE_TELEGRAM, SAMPLE_NEXTDNS, SAMPLE_WEBHOOK],
    });

    const updateSpy = vi
      .spyOn(api, 'updateConnector')
      .mockRejectedValueOnce(new Error('Lỗi tắt Telegram'))
      .mockResolvedValueOnce({
        connector: { ...SAMPLE_WEBHOOK, has_secret: false, secret_preview: null },
      });

    const testSpy = vi
      .spyOn(api, 'testConnector')
      .mockResolvedValueOnce({
        ok: true,
        http_status: 200,
        latency_ms: 42,
        message: 'Kết nối Telegram thành công',
        connector: {
          ...SAMPLE_TELEGRAM,
          status: 'active',
          last_tested_at: '2026-12-21T09:00:00.000Z',
          last_error: null,
        },
      })
      .mockResolvedValueOnce({
        ok: false,
        http_status: 502,
        latency_ms: 120,
        message: 'Máy chủ đích trả về 502',
        connector: {
          ...SAMPLE_WEBHOOK,
          status: 'error',
          last_error: 'Máy chủ đích trả về 502',
        },
      });

    const syncSpy = vi.spyOn(api, 'syncConnector').mockResolvedValue({
      accepted: 12,
      ignored_stale: 0,
      alerts_created: 1,
      device_id: 'dev-router-1',
      source_switched: true,
      connector: {
        ...SAMPLE_NEXTDNS,
        last_synced_at: '2026-12-21T09:05:00.000Z',
      },
    });

    const deliveriesSpy = vi.spyOn(api, 'listConnectorDeliveries').mockResolvedValue({
      deliveries: [
        {
          id: 'del-1',
          connector_id: 'c1',
          direction: 'test',
          status: 'success',
          http_status: 200,
          latency_ms: 42,
          summary: 'Bot @KidsGuardBot sẵn sàng',
          error_message: null,
          created_at: '2026-12-21T09:00:00.000Z',
        },
        {
          id: 'del-2',
          connector_id: 'c1',
          direction: 'outbound_alert',
          status: 'failed',
          http_status: 429,
          latency_ms: 85,
          summary: 'Cảnh báo vượt hạn YouTube',
          error_message: 'Quá giới hạn gửi Telegram',
          created_at: '2026-12-21T08:50:00.000Z',
        },
      ],
    });

    const deleteSpy = vi.spyOn(api, 'deleteConnector').mockResolvedValue({
      deleted: true,
      id: 'c3',
    });

    const { container } = render(
      <ToastProvider>
        <MemoryRouter>
          <ConnectorsSection
            childrenList={ACTIVE_CHILDREN}
            parentTimezone="Asia/Ho_Chi_Minh"
            onDataMutated={onDataMutated}
          />
        </MemoryRouter>
      </ToastProvider>
    );

    const tgCard = await waitFor(() => {
      const el = container.querySelector('[data-connector-card="Telegram gia đình"]');
      expect(el).toBeInTheDocument();
      return el;
    });
    const ndnsCard = container.querySelector('[data-connector-card="NextDNS nhà"]');
    const whCard = container.querySelector('[data-connector-card="Webhook n8n"]');
    expect(ndnsCard).toBeInTheDocument();
    expect(whCard).toBeInTheDocument();

    // Sync button appears ONLY on DNS connectors (NextDNS), NEVER on Telegram/Webhook
    expect(within(tgCard).queryByRole('button', { name: /Đồng bộ ngay/i })).not.toBeInTheDocument();
    expect(within(whCard).queryByRole('button', { name: /Đồng bộ ngay/i })).not.toBeInTheDocument();
    expect(within(ndnsCard).getByRole('button', { name: /Đồng bộ ngay/i })).toBeInTheDocument();

    // Expand Lịch sử on Telegram -> fetches deliveries and renders direction/HTTP/latency/error
    const historyBtn = within(tgCard).getByRole('button', { name: /Lịch sử/i });
    expect(historyBtn).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(historyBtn);
    expect(historyBtn).toHaveAttribute('aria-expanded', 'true');

    await waitFor(() => {
      expect(deliveriesSpy).toHaveBeenCalledWith('c1', expect.objectContaining({ signal: expect.any(AbortSignal) }));
      expect(within(tgCard).getByText('Bot @KidsGuardBot sẵn sàng')).toBeInTheDocument();
      expect(within(tgCard).getByText('Quá giới hạn gửi Telegram')).toBeInTheDocument();
      expect(within(tgCard).getByText('HTTP 200')).toBeInTheDocument();
      expect(within(tgCard).getByText('HTTP 429')).toBeInTheDocument();
      expect(within(tgCard).getByText('42 ms')).toBeInTheDocument();
    });

    // Live Test on Telegram (ok: true) -> toast with latency + refreshes open Lịch sử panel
    fireEvent.click(within(tgCard).getByRole('button', { name: /Kiểm tra/i }));
    await waitFor(() => {
      expect(testSpy).toHaveBeenCalledWith('c1');
      expect(document.querySelector('.kds-toast--success')).toHaveTextContent(
        'Kết nối Telegram thành công (42 ms)'
      );
      expect(deliveriesSpy).toHaveBeenCalledTimes(2);
    });

    // Live Test on Webhook (ok: false) -> danger toast + error notice
    fireEvent.click(within(whCard).getByRole('button', { name: /Kiểm tra/i }));
    await waitFor(() => {
      expect(testSpy).toHaveBeenCalledWith('c3');
      expect(document.querySelector('.kds-toast--danger')).toHaveTextContent(
        /Kiểm tra Webhook n8n thất bại.*120 ms/i
      );
      expect(within(whCard).getByText('Máy chủ đích trả về 502')).toBeInTheDocument();
    });

    // Live DNS Sync on NextDNS -> success toast + onDataMutated
    fireEvent.click(within(ndnsCard).getByRole('button', { name: /Đồng bộ ngay/i }));
    await waitFor(() => {
      expect(syncSpy).toHaveBeenCalledWith('c2');
      expect(onDataMutated).toHaveBeenCalledTimes(1);
      const successToasts = Array.from(document.querySelectorAll('.kds-toast--success')).map(
        (n) => n.textContent
      );
      expect(
        successToasts.some((t) =>
          t.includes('Đã đồng bộ 12 mục dữ liệu từ NextDNS nhà (1 cảnh báo mới).')
        )
      ).toBe(true);
    });

    // Optimistic Switch toggle failure on Telegram -> rolls back to checked=true + danger toast
    const tgSwitch = within(tgCard).getByRole('switch', { name: 'Tắt kết nối Telegram gia đình' });
    fireEvent.click(tgSwitch);
    await waitFor(() => {
      expect(updateSpy).toHaveBeenCalledWith('c1', { enabled: false });
      expect(tgSwitch).toHaveAttribute('aria-checked', 'true');
      const dangerToasts = Array.from(document.querySelectorAll('.kds-toast--danger')).map(
        (n) => n.textContent
      );
      expect(dangerToasts.some((t) => t.includes('Lỗi tắt Telegram'))).toBe(true);
    });

    // Edit Webhook -> type locked, masked secret hint shown, toggle "Xóa khóa đã lưu" sends secret: null
    fireEvent.click(within(whCard).getByRole('button', { name: /Sửa/i }));
    const editDialog = screen.getByRole('dialog', { name: 'Sửa kết nối: Webhook n8n' });
    expect(within(editDialog).getByLabelText(/Loại kết nối/i)).toBeDisabled();
    expect(editDialog.querySelector('.kds-field-lock-hint')).toBeInTheDocument();
    expect(within(editDialog).getByText(/Để trống nếu giữ nguyên khóa hiện tại \(••••1122\)/i)).toBeInTheDocument();

    fireEvent.click(
      within(editDialog).getByRole('switch', { name: /Xóa khóa xác thực đã lưu/i })
    );
    expect(within(editDialog).getByLabelText(/Khóa ký xác thực/i)).toBeDisabled();

    fireEvent.click(within(editDialog).getByRole('button', { name: 'Lưu kết nối' }));
    await waitFor(() => {
      expect(updateSpy).toHaveBeenLastCalledWith('c3', {
        name: 'Webhook n8n',
        child_id: '10',
        enabled: true,
        config: { url: 'https://hooks.example.com/kg' },
        secret: null,
      });
    });

    // Delete Webhook via ConfirmDialog -> requires explicit confirmation
    fireEvent.click(within(whCard).getByRole('button', { name: /Xóa/i }));
    expect(deleteSpy).not.toHaveBeenCalled();
    const confirmDialog = screen.getByRole('dialog', { name: 'Xác nhận xóa kết nối' });
    fireEvent.click(within(confirmDialog).getByRole('button', { name: 'Xóa kết nối' }));

    await waitFor(() => {
      expect(deleteSpy).toHaveBeenCalledWith('c3');
      expect(container.querySelector('[data-connector-card="Webhook n8n"]')).toBeNull();
    });
  });

  it('keeps validation usable on DNS connector when zero active real children exist', async () => {
    vi.spyOn(api, 'listConnectors').mockResolvedValue({ connectors: [] });
    const createSpy = vi.spyOn(api, 'createConnector');

    render(
      <ToastProvider>
        <MemoryRouter>
          <ConnectorsSection childrenList={[]} />
        </MemoryRouter>
      </ToastProvider>
    );

    await screen.findByText(/Chưa có kết nối ngoài nào/i);
    fireEvent.click(screen.getByRole('button', { name: /Thêm kết nối$/i }));

    const dialog = screen.getByRole('dialog', { name: 'Thêm kết nối nền tảng ngoài' });
    fireEvent.click(within(dialog).getByLabelText(/Loại kết nối/i));
    fireEvent.click(screen.getByRole('option', { name: /^NextDNS/i }));
    fireEvent.change(within(dialog).getByLabelText(/Tên hiển thị kết nối/i), {
      target: { value: 'NextDNS Test' },
    });

    fireEvent.click(within(dialog).getByRole('button', { name: 'Lưu kết nối' }));
    expect(within(dialog).getByRole('alert')).toHaveTextContent(
      /bắt buộc gắn với một hồ sơ trẻ thật/i
    );
    expect(createSpy).not.toHaveBeenCalled();
  });

  it('refreshes deliveries when Lịch sử opens mid-test and preserves concurrent metadata on toggle rollback', async () => {
    vi.spyOn(api, 'listConnectors').mockResolvedValue({
      connectors: [SAMPLE_TELEGRAM],
    });

    let resolveTest;
    vi.spyOn(api, 'testConnector').mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveTest = resolve;
        })
    );

    let rejectToggle;
    vi.spyOn(api, 'updateConnector').mockImplementationOnce(
      () =>
        new Promise((_resolve, reject) => {
          rejectToggle = reject;
        })
    );

    const deliveriesSpy = vi
      .spyOn(api, 'listConnectorDeliveries')
      .mockResolvedValueOnce({ deliveries: [] })
      .mockResolvedValueOnce({
        deliveries: [
          {
            id: 'del-fresh',
            connector_id: 'c1',
            direction: 'test',
            status: 'success',
            http_status: 200,
            latency_ms: 19,
            summary: 'Lượt kiểm tra mới hoàn tất',
            error_message: null,
            created_at: '2026-12-21T09:10:00.000Z',
          },
        ],
      });

    const { container } = render(
      <ToastProvider>
        <MemoryRouter>
          <ConnectorsSection childrenList={ACTIVE_CHILDREN} />
        </MemoryRouter>
      </ToastProvider>
    );

    const tgCard = await waitFor(() => {
      const el = container.querySelector('[data-connector-card="Telegram gia đình"]');
      expect(el).toBeInTheDocument();
      return el;
    });

    // Start Test while Lịch sử is still CLOSED, and concurrently start Switch toggle
    fireEvent.click(within(tgCard).getByRole('button', { name: /Kiểm tra/i }));
    fireEvent.click(
      within(tgCard).getByRole('switch', { name: 'Tắt kết nối Telegram gia đình' })
    );

    // Expand Lịch sử while Test is STILL in-flight
    fireEvent.click(within(tgCard).getByRole('button', { name: /Lịch sử/i }));
    await waitFor(() => {
      expect(deliveriesSpy).toHaveBeenCalledTimes(1);
    });

    // Test finishes first with fresh last_error metadata -> MUST auto-refresh open Lịch sử panel
    resolveTest({
      ok: false,
      http_status: 500,
      latency_ms: 19,
      message: 'Lỗi tạm thời',
      connector: {
        ...SAMPLE_TELEGRAM,
        enabled: false,
        status: 'error',
        last_error: 'Lỗi tạm thời mới nhất',
      },
    });
    await waitFor(() => {
      expect(deliveriesSpy).toHaveBeenCalledTimes(2);
      expect(within(tgCard).getByText('Lượt kiểm tra mới hoàn tất')).toBeInTheDocument();
      expect(within(tgCard).getByText('Lỗi tạm thời mới nhất')).toBeInTheDocument();
    });

    // Now Switch PATCH fails -> rollback MUST restore enabled=true WITHOUT erasing last_error!
    rejectToggle(new Error('Toggle failed'));
    await waitFor(() => {
      expect(
        within(tgCard).getByRole('switch', { name: 'Tắt kết nối Telegram gia đình' })
      ).toHaveAttribute('aria-checked', 'true');
    });
    expect(within(tgCard).getByText('Lỗi tạm thời mới nhất')).toBeInTheDocument();
  });
});

describe('ChildDetail multi-platform devices, source unlock, and multi-platform forms', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('renders all 7 real platform badges/freshness/nullable battery and unlocks primary_source_locked via API', async () => {
    const nowMs = Date.now();
    const multiPlatformChild = {
      id: '10',
      display_name: 'Bảo An',
      google_email: 'baoan@example.com',
      is_demo: false,
      status: 'active',
      primary_source: 'mock',
      primary_source_locked: true,
      effective_timezone: 'Asia/Ho_Chi_Minh',
      today_date: '2026-12-21',
      today_foreground_seconds: 4200,
      unread_alerts_count: 1,
      rules: [],
      devices: [
        {
          id: 'd-win',
          name: 'Surface Laptop',
          platform: 'windows',
          os_version: 'Windows 11 24H2',
          battery_level: 76,
          is_charging: true,
          is_demo: false,
          status: 'active',
          last_seen_at: new Date(nowMs - 15 * 60 * 1000).toISOString(),
        },
        {
          id: 'd-web',
          name: 'Chrome Kids',
          platform: 'web',
          os_version: 'Chrome 134',
          battery_level: null,
          is_charging: null,
          is_demo: false,
          status: 'active',
          last_seen_at: new Date(nowMs - 5 * 60 * 60 * 1000).toISOString(),
        },
        {
          id: 'd-router',
          name: 'NextDNS Bộ lọc',
          platform: 'router',
          os_version: null,
          battery_level: null,
          is_charging: null,
          is_demo: false,
          status: 'active',
          last_seen_at: new Date(nowMs - 30 * 60 * 60 * 1000).toISOString(),
        },
        {
          id: 'd-mac',
          name: 'MacBook Air',
          platform: 'macos',
          os_version: 'macOS 15.2',
          battery_level: 18,
          is_charging: false,
          is_demo: false,
          status: 'active',
          last_seen_at: null,
        },
        {
          id: 'd-linux',
          name: 'Ubuntu Desktop',
          platform: 'linux',
          os_version: 'Ubuntu 24.04',
          battery_level: null,
          is_charging: null,
          is_demo: false,
          status: 'active',
          last_seen_at: new Date(nowMs - 5 * 60 * 1000).toISOString(),
        },
        {
          id: 'd-ios',
          name: 'iPad Mini',
          platform: 'ios',
          os_version: 'iPadOS 18',
          battery_level: 90,
          is_charging: false,
          is_demo: false,
          status: 'active',
          last_seen_at: new Date(nowMs - 10 * 60 * 1000).toISOString(),
        },
        {
          id: 'd-and',
          name: 'Galaxy A55',
          platform: 'android',
          os_version: 'Android 15',
          battery_level: 65,
          is_charging: false,
          is_demo: false,
          status: 'active',
          last_seen_at: new Date(nowMs - 10 * 60 * 1000).toISOString(),
        },
      ],
    };

    const getChildSpy = vi
      .spyOn(api, 'getChild')
      .mockResolvedValueOnce({ data: multiPlatformChild })
      .mockResolvedValueOnce({
        data: { ...multiPlatformChild, primary_source_locked: false },
      });
    vi.spyOn(api, 'getChildUsage').mockResolvedValue(makeUsage({ source: 'mock' }));
    vi.spyOn(api, 'getChildApps').mockResolvedValue(makeApps());
    const updateChildSpy = vi.spyOn(api, 'updateChild').mockResolvedValue({
      data: { ...multiPlatformChild, primary_source_locked: false },
    });

    const { container } = render(
      <ToastProvider>
        <MemoryRouter initialEntries={['/children/10']}>
          <Routes>
            <Route path="/children/:id" element={<ChildDetail />} />
          </Routes>
        </MemoryRouter>
      </ToastProvider>
    );

    await screen.findByRole('heading', { name: 'Bảo An' });

    const devicesCard = screen.getByRole('heading', { name: 'Thiết bị đang gắn' }).closest('section');
    for (const label of ['Windows', 'Trình duyệt Web', 'Bộ lọc DNS', 'macOS', 'Linux', 'iOS', 'Android']) {
      expect(within(devicesCard).getByText(label)).toBeInTheDocument();
    }

    // Freshness statuses rendered cleanly
    expect(within(devicesCard).getAllByText('Vừa đồng bộ').length).toBeGreaterThanOrEqual(4);
    expect(within(devicesCard).getByText('Đồng bộ trong 24g')).toBeInTheDocument();
    expect(within(devicesCard).getByText('Quá 24g chưa đồng bộ')).toBeInTheDocument();
    expect(within(devicesCard).getByText('Chưa đồng bộ')).toBeInTheDocument();

    // Battery omitted on desktop/web/router devices with null battery_level
    const webRow = within(devicesCard).getByText('Chrome Kids').closest('li');
    expect(within(webRow).queryByText(/Pin|Đang sạc/i)).not.toBeInTheDocument();
    const winRow = within(devicesCard).getByText('Surface Laptop').closest('li');
    expect(within(winRow).getByText('Đang sạc · 76%')).toBeInTheDocument();
    const macRow = within(devicesCard).getByText('MacBook Air').closest('li');
    expect(macRow.querySelector('.kds-detail__battery--low')).toHaveTextContent('Pin 18%');

    // Source-unlock bar visible when primary_source_locked === true
    const lockBar = screen.getByRole('region', { name: 'Khóa nguồn dữ liệu' });
    expect(lockBar).toBeInTheDocument();
    fireEvent.click(within(lockBar).getByRole('button', { name: /Mở khóa tự động nguồn/i }));

    await waitFor(() => {
      expect(updateChildSpy).toHaveBeenCalledWith('10', { primary_source_locked: false });
      expect(getChildSpy).toHaveBeenCalledTimes(2);
      expect(document.querySelector('.kds-toast--success')).toHaveTextContent(
        /Đã mở khóa tự động nguồn/i
      );
      expect(screen.queryByRole('region', { name: 'Khóa nguồn dữ liệu' })).not.toBeInTheDocument();
    });
    expect(container.textContent || '').not.toMatch(BANNED_JARGON_RE);
  });

  it('RuleFormDialog accepts multi-platform IDs (web:youtube.com, win:chrome) and rejects malformed colons; ChildFormDialog has no stale coming-soon copy', async () => {
    const createRuleSpy = vi.spyOn(api, 'createRule').mockResolvedValue({ data: { id: 'r1' } });
    const onSaved = vi.fn();

    const { rerender } = render(
      <RuleFormDialog
        open
        editingRule={null}
        defaultChildId="10"
        childrenList={ACTIVE_CHILDREN.slice(0, 1)}
        onClose={vi.fn()}
        onSaved={onSaved}
      />
    );

    fireEvent.click(screen.getByLabelText(/Loại quy tắc/i));
    fireEvent.click(screen.getByRole('option', { name: 'App cần cảnh báo' }));

    const pkgInput = screen.getByLabelText(/Mã gói ứng dụng/i);

    for (const badPkg of [':bad', 'bad:', 'a::b', 'a:b:c']) {
      fireEvent.change(pkgInput, { target: { value: badPkg } });
      fireEvent.click(screen.getByRole('button', { name: 'Lưu quy tắc' }));
      expect(pkgInput).toHaveAttribute('aria-invalid', 'true');
      expect(createRuleSpy).not.toHaveBeenCalled();
    }

    fireEvent.change(pkgInput, { target: { value: 'web:youtube.com' } });
    fireEvent.click(screen.getByRole('button', { name: 'Lưu quy tắc' }));
    await waitFor(() => {
      expect(createRuleSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          child_id: '10',
          type: 'app_block',
          target_package: 'web:youtube.com',
        })
      );
    });

    // ChildFormDialog must NOT contain stale "sắp ra mắt" copy
    rerender(<ChildFormDialog open editingChild={null} onClose={vi.fn()} onSaved={vi.fn()} />);
    fireEvent.click(screen.getByLabelText(/Nguồn dữ liệu mặc định/i));
    const listbox = screen.getByRole('listbox');
    expect(listbox.textContent || '').not.toMatch(/sắp ra mắt/i);
    expect(within(listbox).getByRole('option', { name: /Thiết bị trẻ/i })).toBeInTheDocument();
  });
});

describe('Multi-platform formatters & connector API client', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    setCsrfToken(null);
  });

  it('formats all 8 platforms, icons, freshness buckets, and connector labels cleanly', () => {
    expect(formatDevicePlatform('windows')).toBe('Windows');
    expect(formatDevicePlatform('macos')).toBe('macOS');
    expect(formatDevicePlatform('linux')).toBe('Linux');
    expect(formatDevicePlatform('web')).toBe('Trình duyệt Web');
    expect(formatDevicePlatform('router')).toBe('Bộ lọc DNS');
    expect(formatDevicePlatform('ios')).toBe('iOS');
    expect(formatDevicePlatform('android')).toBe('Android');
    expect(formatDevicePlatform('mock')).toBe('Dữ liệu mẫu');

    expect(getDevicePlatformIcon('windows')).toBe('monitor');
    expect(getDevicePlatformIcon('macos')).toBe('laptop');
    expect(getDevicePlatformIcon('web')).toBe('globe');
    expect(getDevicePlatformIcon('router')).toBe('router');

    const now = Date.parse('2026-12-21T10:00:00.000Z');
    expect(getDeviceFreshness('2026-12-21T09:30:00.000Z', now).status).toBe('online');
    expect(getDeviceFreshness('2026-12-21T02:00:00.000Z', now).status).toBe('stale');
    expect(getDeviceFreshness('2026-12-19T10:00:00.000Z', now).status).toBe('offline');
    expect(getDeviceFreshness(null, now)).toEqual({ status: 'offline', label: 'Chưa đồng bộ' });

    expect(formatConnectorType('telegram')).toBe('Telegram');
    expect(formatConnectorType('discord')).toBe('Discord');
    expect(formatConnectorType('webhook')).toBe('Webhook tùy chỉnh');
    expect(formatConnectorType('nextdns')).toBe('NextDNS');
    expect(formatConnectorType('adguard_home')).toBe('AdGuard Home');

    expect(getConnectorCategory('nextdns')).toBe('dns_sync');
    expect(getConnectorCategory('adguard_home')).toBe('dns_sync');
    expect(getConnectorCategory('telegram')).toBe('outbound_alert');
    expect(getConnectorCategory('webhook')).toBe('outbound_alert');

    expect(formatConnectorStatus('active')).toBe('Đang hoạt động');
    expect(formatConnectorStatus('error')).toBe('Lỗi kết nối');
    expect(formatConnectorStatus('disabled')).toBe('Tạm tắt');
    expect(getConnectorStatusTone('active')).toBe('ok');
    expect(getConnectorStatusTone('error')).toBe('danger');
    expect(getConnectorStatusTone('disabled')).toBe('neutral');

    expect(formatDeliveryDirection('outbound_alert')).toBe('Gửi cảnh báo');
    expect(formatDeliveryDirection('inbound_sync')).toBe('Đồng bộ DNS');
    expect(formatDeliveryDirection('test')).toBe('Kiểm tra kết nối');
  });

  it('invokes all 7 connector API methods with CSRF headers & maps connector error field labels', async () => {
    setCsrfToken('csrf-conn-test');
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      headers: new Headers({ 'content-type': 'application/json' }),
      json: async () => ({ ok: true, connectors: [], deliveries: [] }),
    });
    vi.stubGlobal('fetch', fetchMock);

    await api.listConnectors({ type: 'nextdns', childId: '10' });
    await api.createConnector({ type: 'webhook', name: 'WH', config: { url: 'https://a.test' } });
    await api.updateConnector('c/1', { enabled: false });
    await api.testConnector('c/1');
    await api.syncConnector('c/1', { days: 7 });
    await api.listConnectorDeliveries('c/1');
    await api.deleteConnector('c/1');

    expect(fetchMock.mock.calls[0][0]).toBe('/api/connectors?type=nextdns&childId=10');
    expect(fetchMock.mock.calls[0][1].headers['X-CSRF-Token']).toBeUndefined();

    expect(fetchMock.mock.calls[1][0]).toBe('/api/connectors');
    expect(fetchMock.mock.calls[1][1].method).toBe('POST');
    expect(fetchMock.mock.calls[1][1].headers['X-CSRF-Token']).toBe('csrf-conn-test');

    expect(fetchMock.mock.calls[2][0]).toBe('/api/connectors/c%2F1');
    expect(fetchMock.mock.calls[2][1].method).toBe('PATCH');

    expect(fetchMock.mock.calls[3][0]).toBe('/api/connectors/c%2F1/test');
    expect(fetchMock.mock.calls[3][1].method).toBe('POST');

    expect(fetchMock.mock.calls[4][0]).toBe('/api/connectors/c%2F1/sync');
    expect(fetchMock.mock.calls[4][1].body).toBe('{"days":7}');

    expect(fetchMock.mock.calls[5][0]).toBe('/api/connectors/c%2F1/deliveries');
    expect(fetchMock.mock.calls[5][1].method).toBe('GET');

    expect(fetchMock.mock.calls[6][0]).toBe('/api/connectors/c%2F1');
    expect(fetchMock.mock.calls[6][1].method).toBe('DELETE');

    const formatted = formatApiError({
      message: 'Dữ liệu không hợp lệ.',
      details: [
        { field: 'primary_source_locked', message: 'Phải là boolean' },
        { field: 'config.chat_id', message: 'Thiếu mã chat' },
        { field: 'config.profile_id', message: 'Sai định dạng' },
        { field: 'config.base_url', message: 'URL không hợp lệ' },
        { field: 'secret', message: 'Bắt buộc' },
      ],
    });
    expect(formatted).toContain('Khóa nguồn tự động');
    expect(formatted).toContain('Mã phòng chat');
    expect(formatted).toContain('Mã hồ sơ NextDNS');
    expect(formatted).toContain('Địa chỉ AdGuard Home');
    expect(formatted).toContain('Khóa kết nối');
    expect(formatted).not.toContain('primary_source_locked');
    expect(formatted).not.toContain('chat_id');
    expect(formatted).not.toContain('profile_id');
    expect(formatted).not.toContain('base_url');
  });
});
