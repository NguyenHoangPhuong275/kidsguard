import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { api } from '../../client/src/api/client.js';
import { ConnectorsSection } from '../../client/src/components/settings/ConnectorsSection.jsx';
import { WorkflowTemplatesDialog } from '../../client/src/components/settings/WorkflowTemplatesDialog.jsx';
import { ToastProvider } from '../../client/src/components/ui/Toast.jsx';

const BANNED_JARGON_RE =
  /Phase 1|Phase 2|Top app|\bforeground\b|Calendar grid|audit log|\bredact\b|target_package|\bbackend\b|\busage\b|\bMVP\b|\bdashboard\b|\bOAuth\b|\bbase32\b|\bBearer\b|POST \/api\/usage|\bis_demo\b|\bSSRF\b|\bHMAC\b|\bJSONB\b/i;

function readBlobText(blob) {
  if (typeof blob.text === 'function') {
    return blob.text();
  }
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(reader.error || new Error('FileReader error'));
    reader.readAsText(blob);
  });
}

describe('WorkflowTemplatesDialog & ConnectorsSection trigger', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('opens from ConnectorsSection "Mẫu tự động hóa" button, preserves "+ Thêm kết nối", and closes cleanly', async () => {
    vi.spyOn(api, 'listConnectors').mockResolvedValue({ connectors: [] });

    render(
      <ToastProvider>
        <MemoryRouter>
          <ConnectorsSection childrenList={[]} />
        </MemoryRouter>
      </ToastProvider>
    );

    await screen.findByText(/Chưa có kết nối ngoài nào/i);

    const triggerBtn = screen.getByRole('button', { name: /Mẫu tự động hóa/i });
    const addBtn = screen.getByRole('button', { name: /Thêm kết nối$/i });
    expect(triggerBtn).toBeInTheDocument();
    expect(addBtn).toBeInTheDocument();

    fireEvent.click(triggerBtn);
    const dialog = screen.getByRole('dialog', { name: 'Quy trình tự động hóa' });
    expect(dialog).toBeInTheDocument();
    expect(document.querySelectorAll('select').length).toBe(0);

    fireEvent.click(within(dialog).getByRole('button', { name: 'Đóng' }));
    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: 'Quy trình tự động hóa' })).not.toBeInTheDocument();
    });
  });

  it('navigates all 4 tabs via click and ArrowRight/ArrowLeft/Home/End keys with zero banned jargon', () => {
    render(
      <ToastProvider>
        <WorkflowTemplatesDialog open onClose={vi.fn()} />
      </ToastProvider>
    );

    const dialog = screen.getByRole('dialog', { name: 'Quy trình tự động hóa' });
    const tablist = within(dialog).getByRole('tablist', {
      name: 'Chọn mẫu quy trình tự động hóa',
    });
    const tabs = within(tablist).getAllByRole('tab');
    expect(tabs.map((t) => t.textContent.trim())).toEqual([
      'Tự chạy nền',
      'n8n',
      'Home Assistant',
      'Phím tắt iOS',
    ]);

    // Default tab 1: Tự chạy nền
    expect(tabs[0]).toHaveAttribute('aria-selected', 'true');
    expect(
      within(dialog).getByText('npm run workflow:windows -- -Action install')
    ).toBeInTheDocument();
    expect(within(dialog).getByText('npm run workflow:init')).toBeInTheDocument();
    expect(within(dialog).getByText('npm run ext:package')).toBeInTheDocument();
    expect(
      within(dialog).getByText('bash scripts/workflows/install-macos.sh install')
    ).toBeInTheDocument();
    expect(
      within(dialog).getByText('bash scripts/workflows/install-linux.sh install')
    ).toBeInTheDocument();
    expect(dialog.textContent || '').not.toMatch(BANNED_JARGON_RE);

    // ArrowRight -> tab 2: n8n
    fireEvent.keyDown(tabs[0], { key: 'ArrowRight' });
    expect(tabs[1]).toHaveAttribute('aria-selected', 'true');
    expect(document.activeElement).toBe(tabs[1]);
    expect(within(dialog).getByText('workflows/n8n-kidsguard-alerts.json')).toBeInTheDocument();
    expect(dialog.textContent || '').not.toMatch(BANNED_JARGON_RE);

    // ArrowRight -> tab 3: Home Assistant
    fireEvent.keyDown(tabs[1], { key: 'ArrowRight' });
    expect(tabs[2]).toHaveAttribute('aria-selected', 'true');
    expect(document.activeElement).toBe(tabs[2]);
    expect(
      within(dialog).getByText('workflows/home-assistant-kidsguard.yaml')
    ).toBeInTheDocument();
    expect(dialog.textContent || '').not.toMatch(BANNED_JARGON_RE);

    // End -> tab 4: Phím tắt iOS
    fireEvent.keyDown(tabs[2], { key: 'End' });
    expect(tabs[3]).toHaveAttribute('aria-selected', 'true');
    expect(document.activeElement).toBe(tabs[3]);
    expect(within(dialog).getByText('npm run ios:sync -- --print-shortcut')).toBeInTheDocument();
    expect(within(dialog).getByText('workflows/ios-shortcut-sync.json')).toBeInTheDocument();
    expect(dialog.textContent || '').not.toMatch(BANNED_JARGON_RE);

    // ArrowLeft -> back to tab 3: Home Assistant
    fireEvent.keyDown(tabs[3], { key: 'ArrowLeft' });
    expect(tabs[2]).toHaveAttribute('aria-selected', 'true');
    expect(document.activeElement).toBe(tabs[2]);

    // Home -> back to tab 1: Tự chạy nền
    fireEvent.keyDown(tabs[2], { key: 'Home' });
    expect(tabs[0]).toHaveAttribute('aria-selected', 'true');
    expect(document.activeElement).toBe(tabs[0]);

    // Click -> tab 4: Phím tắt iOS
    fireEvent.click(tabs[3]);
    expect(tabs[3]).toHaveAttribute('aria-selected', 'true');
  });

  it('copies CLI commands and paths with toast confirmation and downloads n8n JSON & Home Assistant YAML via Blob URLs', async () => {
    const writeTextMock = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(window.navigator, 'clipboard', {
      configurable: true,
      value: { writeText: writeTextMock },
    });

    const createdBlobs = [];
    const originalCreateObjectURL = URL.createObjectURL;
    const originalRevokeObjectURL = URL.revokeObjectURL;
    const createUrlMock = vi.fn((blob) => {
      createdBlobs.push(blob);
      return `blob:kidsguard-test-${createdBlobs.length}`;
    });
    const revokeUrlMock = vi.fn();
    URL.createObjectURL = createUrlMock;
    URL.revokeObjectURL = revokeUrlMock;

    const anchorClicks = [];
    const anchorClickSpy = vi
      .spyOn(HTMLAnchorElement.prototype, 'click')
      .mockImplementation(function mockClick() {
        anchorClicks.push({ download: this.download, href: this.href });
      });

    try {
      render(
        <ToastProvider>
          <WorkflowTemplatesDialog open onClose={vi.fn()} />
        </ToastProvider>
      );

      const dialog = screen.getByRole('dialog', { name: 'Quy trình tự động hóa' });

      // Copy Windows background command
      const copyButtons = within(dialog).getAllByRole('button', { name: /Sao chép lệnh/i });
      await act(async () => {
        fireEvent.click(copyButtons[0]);
        await Promise.resolve();
      });
      expect(writeTextMock).toHaveBeenCalledWith('npm run workflow:windows -- -Action install');
      expect(document.querySelector('.kds-toast--success')).toHaveTextContent(
        'Đã sao chép lệnh tự chạy nền Windows.'
      );

      // Switch to n8n tab: copy path + download JSON
      fireEvent.click(within(dialog).getByRole('tab', { name: 'n8n' }));
      await act(async () => {
        fireEvent.click(within(dialog).getByRole('button', { name: /Sao chép đường dẫn/i }));
        await Promise.resolve();
      });
      expect(writeTextMock).toHaveBeenCalledWith('workflows/n8n-kidsguard-alerts.json');

      fireEvent.click(within(dialog).getByRole('button', { name: /Tải mẫu JSON/i }));
      expect(createUrlMock).toHaveBeenCalledTimes(1);
      expect(anchorClickSpy).toHaveBeenCalledTimes(1);
      expect(anchorClicks[0]).toEqual({
        download: 'n8n-kidsguard-alerts.json',
        href: 'blob:kidsguard-test-1',
      });
      const n8nJsonText = await readBlobText(createdBlobs[0]);
      const parsedN8n = JSON.parse(n8nJsonText);
      expect(Array.isArray(parsedN8n.nodes)).toBe(true);
      expect(parsedN8n.nodes.some((n) => n.type === 'n8n-nodes-base.webhook')).toBe(true);
      expect(parsedN8n.nodes.some((n) => n.type === 'n8n-nodes-base.code')).toBe(true);
      expect(parsedN8n.nodes.some((n) => n.type === 'n8n-nodes-base.switch')).toBe(true);
      expect(parsedN8n.nodes.some((n) => n.type === 'n8n-nodes-base.respondToWebhook')).toBe(true);
      expect(n8nJsonText).toContain('KIDSGUARD_WEBHOOK_SECRET');
      expect(n8nJsonText).toContain('TELEGRAM_PARENT_CHAT_ID');
      const emailNode = parsedN8n.nodes.find((n) => n.type === 'n8n-nodes-base.emailSend');
      const respondNode = parsedN8n.nodes.find((n) => n.type === 'n8n-nodes-base.respondToWebhook');
      expect(emailNode?.parameters?.subject).toContain("$('Xác thực chữ ký SHA-256').item.json");
      expect(emailNode?.parameters?.text).toContain("$('Xác thực chữ ký SHA-256').item.json");
      expect(respondNode?.parameters?.responseBody).toContain(
        "$('Xác thực chữ ký SHA-256').item.json"
      );
      await waitFor(() => {
        expect(revokeUrlMock).toHaveBeenCalledWith('blob:kidsguard-test-1');
      });

      // Switch to Home Assistant tab: copy YAML + download YAML
      fireEvent.click(within(dialog).getByRole('tab', { name: 'Home Assistant' }));
      await act(async () => {
        fireEvent.click(within(dialog).getByRole('button', { name: /Sao chép cấu hình/i }));
        await Promise.resolve();
      });
      expect(writeTextMock).toHaveBeenLastCalledWith(
        expect.stringContaining('webhook_id: kidsguard_parent_alerts')
      );

      fireEvent.click(within(dialog).getByRole('button', { name: /Tải tệp YAML/i }));
      expect(createUrlMock).toHaveBeenCalledTimes(2);
      expect(anchorClicks[1]).toEqual({
        download: 'home-assistant-kidsguard.yaml',
        href: 'blob:kidsguard-test-2',
      });
      const haYamlText = await readBlobText(createdBlobs[1]);
      expect(haYamlText).toContain('id: kidsguard_parent_alerts_webhook');
      expect(haYamlText).toContain('platform: webhook');
      expect(haYamlText).toContain('blocked_app_used');
      expect(haYamlText).toContain('daily_limit_exceeded');
      expect(haYamlText).toContain('app_limit_exceeded');
      expect(haYamlText).toContain('device_offline');
      await waitFor(() => {
        expect(revokeUrlMock).toHaveBeenCalledWith('blob:kidsguard-test-2');
      });

      // Switch to Phím tắt iOS tab: copy shortcut command
      fireEvent.click(within(dialog).getByRole('tab', { name: 'Phím tắt iOS' }));
      await act(async () => {
        fireEvent.click(within(dialog).getByRole('button', { name: /Sao chép lệnh/i }));
        await Promise.resolve();
      });
      expect(writeTextMock).toHaveBeenLastCalledWith('npm run ios:sync -- --print-shortcut');
    } finally {
      URL.createObjectURL = originalCreateObjectURL;
      URL.revokeObjectURL = originalRevokeObjectURL;
    }
  });
});
