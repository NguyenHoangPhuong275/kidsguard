import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { api, formatApiError } from '../../api/client.js';
import '../../styles/components/pair-device-dialog.css';
import { Avatar } from '../ui/Avatar.jsx';
import { Badge } from '../ui/Badge.jsx';
import { Button } from '../ui/Button.jsx';
import { Dialog } from '../ui/Dialog.jsx';
import { ErrorBanner } from '../ui/ErrorBanner.jsx';
import { Icon } from '../ui/Icon.jsx';
import { useToast } from '../ui/Toast.jsx';

const DEFAULT_TTL_SECONDS = 600;
const WARN_SECONDS_THRESHOLD = 60;
const COPIED_RESET_MS = 2000;

const PLATFORM_GUIDES = [
  {
    id: 'android',
    label: 'Android',
    icon: 'smartphone',
    note: 'Đồng bộ thời lượng ứng dụng, lượt mở và tình trạng pin từ điện thoại hoặc máy tính bảng Android qua cáp USB hoặc Wi-Fi.',
    commandLabel: 'Lệnh ghép nối nhanh (chạy trong thư mục server)',
    copyLabel: 'Sao chép lệnh',
    copyToast: 'Đã sao chép lệnh ghép nối Android.',
    requiresCode: true,
    buildCommand: (code) => `npm run adb:sync -- --pair-code ${code}`,
    stepsTitle: 'Các bước kết nối thiết bị Android',
    steps: [
      {
        lead: 'Kết nối máy Android của trẻ:',
        body: 'Bật gỡ lỗi USB trên thiết bị và cắm vào máy tính (hoặc ghép chung mạng Wi-Fi).',
      },
      {
        lead: 'Chạy lệnh ghép nối:',
        body: 'Sao chép lệnh ở trên và chạy khi mã 8 ký tự còn hiệu lực (mỗi mã chỉ dùng một lần).',
      },
      {
        lead: 'Tự động cập nhật định kỳ:',
        body: 'Sau khi ghép nối xong, chạy kèm --watch 300 để tự động gửi lịch sử sử dụng mỗi 5 phút.',
      },
    ],
  },
  {
    id: 'windows',
    label: 'Windows',
    icon: 'monitor',
    note: 'Theo dõi ứng dụng đang mở và mức pin trên máy tính Windows 10 hoặc Windows 11 của trẻ.',
    commandLabel: 'Lệnh ghép nối Windows (chạy trong thư mục server)',
    copyLabel: 'Sao chép lệnh',
    copyToast: 'Đã sao chép lệnh ghép nối Windows.',
    requiresCode: true,
    buildCommand: (code) => `npm run windows:sync -- --pair-code ${code}`,
    stepsTitle: 'Các bước kết nối máy tính Windows',
    steps: [
      {
        lead: 'Mở dòng lệnh trên máy Windows của trẻ:',
        body: 'Chuyển vào thư mục công cụ đồng bộ của KidsGuard trên máy cần theo dõi.',
      },
      {
        lead: 'Chạy lệnh ghép nối một lần:',
        body: 'Dán lệnh ở trên và nhấn Enter khi mã còn hiệu lực để cấp quyền đồng bộ an toàn.',
      },
      {
        lead: 'Duy trì đồng bộ tự động:',
        body: 'Chạy kèm tùy chọn --watch 300 để tự động ghi nhận và gửi thời lượng ứng dụng định kỳ.',
      },
    ],
  },
  {
    id: 'desktop',
    label: 'macOS / Linux',
    icon: 'laptop',
    note: 'Thu thập thời lượng ứng dụng trên máy tính Mac hoặc Linux (tự động nhận diện hệ điều hành và mức pin).',
    commandLabel: 'Lệnh ghép nối macOS / Linux (chạy trong thư mục server)',
    copyLabel: 'Sao chép lệnh',
    copyToast: 'Đã sao chép lệnh ghép nối macOS / Linux.',
    requiresCode: true,
    buildCommand: (code) => `npm run desktop:sync -- --pair-code ${code}`,
    stepsTitle: 'Các bước kết nối máy tính macOS hoặc Linux',
    steps: [
      {
        lead: 'Chuẩn bị máy tính của trẻ:',
        body: 'Mở cửa sổ dòng lệnh trên macOS hoặc Linux (cần Node.js 22 trở lên).',
      },
      {
        lead: 'Chạy lệnh ghép nối bằng mã 8 ký tự:',
        body: 'Sao chép lệnh ở trên và chạy trước khi bộ đếm thời gian kết thúc.',
      },
      {
        lead: 'Cấp quyền và bật theo dõi định kỳ:',
        body: 'Trên macOS, cấp quyền đọc Thời gian sử dụng nếu được hỏi; thêm --watch 300 để đồng bộ định kỳ.',
      },
    ],
  },
  {
    id: 'web',
    label: 'Trình duyệt Web',
    icon: 'globe',
    note: 'Ghi nhận thời gian truy cập từng trang web trên Chrome, Edge, Brave hoặc Cốc Cốc và tự bỏ qua trang KidsGuard.',
    commandLabel: 'Thư mục tiện ích cần nạp trên trình duyệt',
    copyLabel: 'Sao chép đường dẫn',
    copyToast: 'Đã sao chép đường dẫn thư mục tiện ích.',
    requiresCode: false,
    buildCommand: () => 'extensions/browser-tracker',
    stepsTitle: 'Các bước cài tiện ích KidsGuard Web Tracker',
    steps: [
      {
        lead: 'Mở trang Tiện ích của trình duyệt:',
        body: 'Vào mục quản lý tiện ích, bật Chế độ dành cho nhà phát triển và chọn Tải tiện ích đã giải nén.',
      },
      {
        lead: 'Chọn đúng thư mục tiện ích:',
        body: 'Trỏ tới thư mục extensions/browser-tracker để nạp tiện ích KidsGuard Web Tracker.',
      },
      {
        lead: 'Nhập mã 8 ký tự trong hộp tiện ích:',
        body: 'Nhấn biểu tượng KidsGuard trên thanh trình duyệt, nhập địa chỉ máy chủ và mã ghép nối ở trên.',
      },
    ],
  },
  {
    id: 'ios',
    label: 'iOS',
    icon: 'smartphone',
    note: 'Đồng bộ lịch sử sử dụng từ iPhone hoặc iPad bằng tệp xuất Phím tắt Apple, CSV hoặc kết nối cáp USB.',
    commandLabel: 'Lệnh ghép nối iOS (chạy trong thư mục server)',
    copyLabel: 'Sao chép lệnh',
    copyToast: 'Đã sao chép lệnh ghép nối iOS.',
    requiresCode: true,
    buildCommand: (code) => `npm run ios:sync -- --pair-code ${code}`,
    stepsTitle: 'Các bước kết nối iPhone / iPad',
    steps: [
      {
        lead: 'Ghép nối thiết bị vào hồ sơ của trẻ:',
        body: 'Chạy lệnh ở trên trong thư mục server khi mã 8 ký tự còn hiệu lực.',
      },
      {
        lead: 'Lấy mẫu Phím tắt tự động:',
        body: 'Chạy npm run ios:sync -- --print-shortcut để xem hướng dẫn tự động gửi báo cáo hằng ngày trên iPhone / iPad.',
      },
      {
        lead: 'Hoặc nhập tệp dữ liệu thủ công:',
        body: 'Dùng thêm --import (tệp JSON) hoặc --import-csv (tệp CSV) để đồng bộ lịch sử sử dụng bất cứ lúc nào.',
      },
    ],
  },
];

function resolveExpiryMs(res) {
  const parsed = res?.expires_at ? Date.parse(res.expires_at) : Number.NaN;
  if (Number.isFinite(parsed)) return parsed;
  const ttl = Number(res?.ttl_seconds);
  if (Number.isFinite(ttl) && ttl >= 0) return Date.now() + ttl * 1000;
  return Date.now() + DEFAULT_TTL_SECONDS * 1000;
}

function getRemainingSeconds(expiryMs) {
  if (!Number.isFinite(expiryMs)) return 0;
  return Math.max(0, Math.ceil((expiryMs - Date.now()) / 1000));
}

function formatCountdown(totalSeconds) {
  const safe = Math.max(0, Math.floor(Number(totalSeconds) || 0));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

async function copyTextToClipboard(text) {
  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
    if (typeof document !== 'undefined' && typeof document.execCommand === 'function') {
      const temp = document.createElement('textarea');
      temp.value = text;
      temp.setAttribute('readonly', '');
      temp.style.position = 'fixed';
      temp.style.opacity = '0';
      document.body.appendChild(temp);
      temp.select();
      const ok = document.execCommand('copy');
      document.body.removeChild(temp);
      return ok;
    }
  } catch {
    return false;
  }
  return false;
}

export function PairDeviceDialog({ open, child, onClose, onPaired }) {
  const { showToast } = useToast();
  const tabBaseId = useId();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [codeData, setCodeData] = useState(null);
  const [expiryMs, setExpiryMs] = useState(null);
  const [remainingSeconds, setRemainingSeconds] = useState(0);
  const [copied, setCopied] = useState(false);
  const [copiedCmd, setCopiedCmd] = useState(false);
  const [selectedPlatform, setSelectedPlatform] = useState('android');

  const abortRef = useRef(null);
  const requestSeqRef = useRef(0);
  const copiedTimerRef = useRef(null);
  const copiedCmdTimerRef = useRef(null);
  const hasGeneratedRef = useRef(false);
  const tabRefs = useRef([]);

  const childId = child?.id ?? null;
  const isEligibleChild = Boolean(childId && !child?.is_demo && child?.status !== 'archived');

  const clearCopiedTimer = useCallback(() => {
    if (copiedTimerRef.current) {
      window.clearTimeout(copiedTimerRef.current);
      copiedTimerRef.current = null;
    }
  }, []);

  const clearCopiedCmdTimer = useCallback(() => {
    if (copiedCmdTimerRef.current) {
      window.clearTimeout(copiedCmdTimerRef.current);
      copiedCmdTimerRef.current = null;
    }
  }, []);

  const generateCode = useCallback(async () => {
    if (!childId || !isEligibleChild) {
      setLoading(false);
      setCodeData(null);
      setExpiryMs(null);
      setRemainingSeconds(0);
      setError('Chỉ hồ sơ trẻ thật đang hoạt động mới có thể tạo mã ghép nối.');
      return;
    }

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    requestSeqRef.current += 1;
    const seq = requestSeqRef.current;

    clearCopiedTimer();
    clearCopiedCmdTimer();
    setCopied(false);
    setCopiedCmd(false);
    setLoading(true);
    setError('');

    try {
      const res = await api.createPairingCode(childId, { signal: controller.signal });
      if (controller.signal.aborted || seq !== requestSeqRef.current) return;
      const nextExpiryMs = resolveExpiryMs(res);
      hasGeneratedRef.current = true;
      setCodeData(res);
      setExpiryMs(nextExpiryMs);
      setRemainingSeconds(getRemainingSeconds(nextExpiryMs));
    } catch (err) {
      if (err?.name === 'AbortError' || controller.signal.aborted || seq !== requestSeqRef.current) {
        return;
      }
      const msg = formatApiError(err, 'Không tạo được mã ghép nối. Vui lòng thử lại.');
      setError(msg);
    } finally {
      if (seq === requestSeqRef.current) {
        setLoading(false);
      }
      if (abortRef.current === controller) {
        abortRef.current = null;
      }
    }
  }, [childId, isEligibleChild, clearCopiedTimer, clearCopiedCmdTimer]);

  useEffect(() => {
    if (!open) {
      abortRef.current?.abort();
      abortRef.current = null;
      requestSeqRef.current += 1;
      clearCopiedTimer();
      clearCopiedCmdTimer();
      hasGeneratedRef.current = false;
      setLoading(false);
      setError('');
      setCodeData(null);
      setExpiryMs(null);
      setRemainingSeconds(0);
      setCopied(false);
      setCopiedCmd(false);
      setSelectedPlatform('android');
      return undefined;
    }

    generateCode();
    return () => {
      abortRef.current?.abort();
      abortRef.current = null;
      clearCopiedTimer();
      clearCopiedCmdTimer();
    };
  }, [open, generateCode, clearCopiedTimer, clearCopiedCmdTimer]);

  const isCountdownRunning = Boolean(open && expiryMs && remainingSeconds > 0);

  useEffect(() => {
    if (!isCountdownRunning) return undefined;
    const intervalId = window.setInterval(() => {
      const next = getRemainingSeconds(expiryMs);
      setRemainingSeconds(next);
      if (next <= 0) {
        window.clearInterval(intervalId);
      }
    }, 1000);
    return () => window.clearInterval(intervalId);
  }, [isCountdownRunning, expiryMs]);

  const isPending = loading || (open && isEligibleChild && !codeData && !error);
  const isExpired = Boolean(codeData) && !isPending && remainingSeconds <= 0;
  const isWarn =
    Boolean(codeData) && !isPending && remainingSeconds > 0 && remainingSeconds <= WARN_SECONDS_THRESHOLD;

  const activeGuide =
    PLATFORM_GUIDES.find((g) => g.id === selectedPlatform) || PLATFORM_GUIDES[0];
  const displayCodeToken = codeData?.code || 'XXXX-XXXX';
  const commandText = activeGuide.buildCommand(displayCodeToken);
  const isCmdCopyDisabled = activeGuide.requiresCode && (isPending || isExpired || !codeData?.code);

  async function handleCopyCode() {
    const rawCode = codeData?.code;
    if (!rawCode || isExpired) return;

    const didCopy = await copyTextToClipboard(rawCode);
    if (didCopy) {
      setCopied(true);
      clearCopiedTimer();
      copiedTimerRef.current = window.setTimeout(() => {
        setCopied(false);
        copiedTimerRef.current = null;
      }, COPIED_RESET_MS);
      showToast('Đã sao chép mã ghép nối.', 'success');
    } else {
      showToast('Không thể sao chép tự động. Vui lòng chọn mã để sao chép thủ công.', 'warn');
    }
  }

  async function handleCopyCommand() {
    if (isCmdCopyDisabled) return;

    const didCopy = await copyTextToClipboard(commandText);
    if (didCopy) {
      setCopiedCmd(true);
      clearCopiedCmdTimer();
      copiedCmdTimerRef.current = window.setTimeout(() => {
        setCopiedCmd(false);
        copiedCmdTimerRef.current = null;
      }, COPIED_RESET_MS);
      showToast(activeGuide.copyToast, 'success');
    } else {
      showToast('Không thể sao chép tự động. Vui lòng chọn dòng lệnh để sao chép thủ công.', 'warn');
    }
  }

  function handleSelectPlatform(platformId) {
    setSelectedPlatform(platformId);
    clearCopiedCmdTimer();
    setCopiedCmd(false);
  }

  function handleTabKeyDown(e, index) {
    const total = PLATFORM_GUIDES.length;
    let nextIndex = null;
    if (e.key === 'ArrowRight') nextIndex = (index + 1) % total;
    else if (e.key === 'ArrowLeft') nextIndex = (index - 1 + total) % total;
    else if (e.key === 'Home') nextIndex = 0;
    else if (e.key === 'End') nextIndex = total - 1;

    if (nextIndex !== null) {
      e.preventDefault();
      handleSelectPlatform(PLATFORM_GUIDES[nextIndex].id);
      tabRefs.current[nextIndex]?.focus?.();
    }
  }

  function handleClose() {
    const shouldNotifyPaired = hasGeneratedRef.current;
    onClose?.();
    if (shouldNotifyPaired) {
      onPaired?.();
    }
  }

  const timerClass = [
    'kds-pair-dialog__timer',
    isExpired ? 'kds-pair-dialog__timer--expired' : isWarn ? 'kds-pair-dialog__timer--warn' : '',
  ]
    .filter(Boolean)
    .join(' ');

  const activeTabId = `${tabBaseId}-tab-${activeGuide.id}`;
  const activePanelId = `${tabBaseId}-panel-${activeGuide.id}`;

  return (
    <Dialog
      open={open}
      title="Kết nối thiết bị đa nền tảng"
      onClose={handleClose}
      footer={<Button onClick={handleClose}>Đóng</Button>}
    >
      <div className="kds-pair-dialog">
        {child && (
          <div className="kds-pair-dialog__child-strip">
            <div className="kds-pair-dialog__child-id">
              <Avatar name={child.display_name} seed={child.id} size="sm" />
              <div className="kds-pair-dialog__child-copy">
                <span className="kds-pair-dialog__child-label">Hồ sơ đang ghép nối</span>
                <span className="kds-pair-dialog__child-name">{child.display_name}</span>
              </div>
            </div>
            <Badge tone="accent" variant="outline">
              Hồ sơ thật
            </Badge>
          </div>
        )}

        {error && (
          <ErrorBanner message={error} onRetry={isEligibleChild ? generateCode : undefined} />
        )}

        {(isPending || codeData) && (
          <div
            className={`kds-pair-dialog__code-box ${isExpired ? 'kds-pair-dialog__code-box--expired' : ''}`.trim()}
          >
            <span className="kds-pair-dialog__code-eyebrow">Mã ghép nối dùng một lần</span>

            {isPending ? (
              <div className="kds-pair-dialog__skeleton" role="status">
                <span className="kds-sr-only">Đang tạo mã ghép nối...</span>
                <div
                  className="kds-skeleton-row kds-pair-dialog__skeleton-code"
                  aria-hidden="true"
                />
                <div
                  className="kds-skeleton-line kds-pair-dialog__skeleton-meta"
                  aria-hidden="true"
                />
              </div>
            ) : (
              <>
                <div
                  className={`kds-pair-dialog__code kds-mono ${isExpired ? 'kds-pair-dialog__code--expired' : ''}`.trim()}
                  data-pairing-code={codeData.code}
                  aria-label="Mã ghép nối"
                >
                  {codeData.code}
                </div>

                <div className={timerClass} role="status" aria-live="polite">
                  <Icon name="clock" size={14} />
                  {isExpired ? (
                    <span>Mã đã hết hạn — tạo mã mới</span>
                  ) : (
                    <span>
                      Còn hiệu lực{' '}
                      <span className="kds-num">{formatCountdown(remainingSeconds)}</span>
                    </span>
                  )}
                </div>

                <div className="kds-pair-dialog__actions">
                  <Button
                    variant={isExpired ? 'default' : 'primary'}
                    onClick={handleCopyCode}
                    disabled={isPending || isExpired}
                  >
                    {copied ? <Icon name="check" size={15} /> : <Icon name="copy" size={15} />}
                    <span>Sao chép mã</span>
                  </Button>
                  <Button
                    variant={isExpired ? 'primary' : 'default'}
                    onClick={generateCode}
                    disabled={isPending}
                  >
                    <Icon name="refresh" size={15} />
                    <span>Tạo mã mới</span>
                  </Button>
                </div>
              </>
            )}
          </div>
        )}

        <div
          className="kds-platform-tabs"
          role="tablist"
          aria-label="Chọn nền tảng thiết bị"
        >
          {PLATFORM_GUIDES.map((guide, idx) => {
            const isActive = guide.id === activeGuide.id;
            return (
              <button
                key={guide.id}
                ref={(el) => {
                  tabRefs.current[idx] = el;
                }}
                id={`${tabBaseId}-tab-${guide.id}`}
                type="button"
                role="tab"
                aria-selected={isActive}
                aria-controls={`${tabBaseId}-panel-${guide.id}`}
                tabIndex={isActive ? 0 : -1}
                className={`kds-platform-tab ${isActive ? 'kds-platform-tab--active' : ''}`.trim()}
                onClick={() => handleSelectPlatform(guide.id)}
                onKeyDown={(e) => handleTabKeyDown(e, idx)}
              >
                <span className="kds-platform-tab__icon" aria-hidden="true">
                  <Icon name={guide.icon} size={14} />
                </span>
                <span>{guide.label}</span>
              </button>
            );
          })}
        </div>

        <div
          id={activePanelId}
          role="tabpanel"
          aria-labelledby={activeTabId}
          className="kds-pair-dialog__guide"
        >
          <p className="kds-pair-dialog__guide-note">{activeGuide.note}</p>

          <div className="kds-pair-dialog__cmd">
            <div className="kds-pair-dialog__cmd-head">
              <span className="kds-pair-dialog__cmd-label">{activeGuide.commandLabel}</span>
            </div>
            <div className="kds-pair-dialog__cmd-row">
              <code className="kds-pair-dialog__cmd-code kds-mono">{commandText}</code>
              <Button
                size="compact"
                className="kds-pair-dialog__cmd-copy"
                onClick={handleCopyCommand}
                disabled={isCmdCopyDisabled}
              >
                <Icon name={copiedCmd ? 'check' : 'copy'} size={14} />
                <span>{copiedCmd ? 'Đã chép' : activeGuide.copyLabel}</span>
              </Button>
            </div>
          </div>

          <div className="kds-pair-dialog__steps-card">
            <p className="kds-pair-dialog__steps-title">{activeGuide.stepsTitle}</p>
            <ol className="kds-pair-dialog__steps">
              {activeGuide.steps.map((step, idx) => (
                <li key={step.lead} className="kds-pair-dialog__step">
                  <span className="kds-pair-dialog__step-num kds-num" aria-hidden="true">
                    {idx + 1}
                  </span>
                  <span className="kds-pair-dialog__step-text">
                    <strong>{step.lead}</strong> {step.body}
                  </span>
                </li>
              ))}
            </ol>
          </div>
        </div>
      </div>
    </Dialog>
  );
}
