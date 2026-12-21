import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { api } from '../../client/src/api/client.js';
import { PairDeviceDialog } from '../../client/src/components/children/PairDeviceDialog.jsx';
import { ToastProvider } from '../../client/src/components/ui/Toast.jsx';

const REAL_CHILD = {
  id: '10',
  display_name: 'Bảo An',
  is_demo: false,
  status: 'active',
};

describe('PairDeviceDialog component', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('auto-generates pairing code on open, ticks countdown to expiry, copies to clipboard with toast, and regenerates code', async () => {
    vi.useFakeTimers();
    const baseNow = new Date('2026-12-21T05:00:00.000Z').getTime();
    vi.setSystemTime(baseNow);

    const writeTextMock = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(window.navigator, 'clipboard', {
      configurable: true,
      value: { writeText: writeTextMock },
    });

    const createCodeSpy = vi
      .spyOn(api, 'createPairingCode')
      .mockResolvedValueOnce({
        code: 'ABCD-2345',
        child_id: '10',
        expires_at: new Date(baseNow + 3000).toISOString(),
        ttl_seconds: 3,
      })
      .mockResolvedValueOnce({
        code: 'WXYZ-6789',
        child_id: '10',
        expires_at: new Date(baseNow + 603_000).toISOString(),
        ttl_seconds: 600,
      });

    const onClose = vi.fn();
    const onPaired = vi.fn();

    render(
      <ToastProvider>
        <PairDeviceDialog open child={REAL_CHILD} onClose={onClose} onPaired={onPaired} />
      </ToastProvider>
    );

    expect(createCodeSpy).toHaveBeenCalledTimes(1);
    expect(createCodeSpy).toHaveBeenCalledWith('10', expect.objectContaining({ signal: expect.any(AbortSignal) }));

    await act(async () => {
      await Promise.resolve();
    });

    const dialog = screen.getByRole('dialog', { name: 'Kết nối thiết bị đa nền tảng' });
    expect(dialog).toBeInTheDocument();
    expect(screen.getByText('ABCD-2345')).toHaveClass('kds-mono');
    expect(screen.getByText('00:03')).toBeInTheDocument();

    // Parent-facing copy contains zero banned developer jargon
    const dialogText = dialog.textContent || '';
    expect(dialogText).not.toMatch(/Phase 2|POST \/api\/usage|Bearer|base32|\bAPI\b|endpoint/i);

    // 1-click copy writes to clipboard and triggers exact Vietnamese toast
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /Sao chép mã/i }));
      await Promise.resolve();
    });
    expect(writeTextMock).toHaveBeenCalledWith('ABCD-2345');
    expect(document.querySelector('.kds-toast--success')).toHaveTextContent(
      'Đã sao chép mã ghép nối.'
    );

    // Countdown ticks down every second and transitions cleanly at 00:00
    act(() => {
      vi.advanceTimersByTime(1000);
    });
    expect(screen.getByText('00:02')).toBeInTheDocument();

    act(() => {
      vi.advanceTimersByTime(2000);
    });
    expect(screen.getByText('Mã đã hết hạn — tạo mã mới')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Sao chép mã/i })).toBeDisabled();

    // Regenerate creates a fresh code and restarts the live timer
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /Tạo mã mới/i }));
      await Promise.resolve();
    });
    expect(createCodeSpy).toHaveBeenCalledTimes(2);
    expect(screen.getByText('WXYZ-6789')).toBeInTheDocument();
    expect(screen.getByText('10:00')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Sao chép mã/i })).not.toBeDisabled();

    // Closing notifies both onClose and onPaired
    fireEvent.click(screen.getByRole('button', { name: 'Đóng' }));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onPaired).toHaveBeenCalledTimes(1);
  });

  it('shows retryable ErrorBanner when createPairingCode fails and recovers on retry', async () => {
    const createCodeSpy = vi
      .spyOn(api, 'createPairingCode')
      .mockRejectedValueOnce(new Error('Không thể tạo mã lúc này.'))
      .mockResolvedValueOnce({
        code: 'HJKM-4567',
        child_id: '10',
        expires_at: new Date(Date.now() + 600_000).toISOString(),
        ttl_seconds: 600,
      });

    render(
      <ToastProvider>
        <PairDeviceDialog open child={REAL_CHILD} onClose={vi.fn()} />
      </ToastProvider>
    );

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent('Không thể tạo mã lúc này.');
    });

    fireEvent.click(screen.getByRole('button', { name: /Thử lại/i }));
    await waitFor(() => {
      expect(createCodeSpy).toHaveBeenCalledTimes(2);
      expect(screen.getByText('HJKM-4567')).toBeInTheDocument();
    });
  });

  it('blocks code generation for demo or archived child without calling the server', async () => {
    const createCodeSpy = vi.spyOn(api, 'createPairingCode');

    render(
      <ToastProvider>
        <PairDeviceDialog
          open
          child={{ id: '11', display_name: 'Minh Anh (Demo)', is_demo: true, status: 'active' }}
          onClose={vi.fn()}
        />
      </ToastProvider>
    );

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent(/Chỉ hồ sơ trẻ thật đang hoạt động/i);
    });
    expect(createCodeSpy).not.toHaveBeenCalled();
  });
});
