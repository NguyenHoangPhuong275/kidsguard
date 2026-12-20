import { useCallback, useEffect, useRef, useState } from 'react';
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

function CopyGlyph() {
  return (
    <svg
      width={15}
      height={15}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      style={{ flexShrink: 0 }}
    >
      <rect x="9" y="9" width="13" height="13" rx="2" />
      <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
    </svg>
  );
}

function RefreshGlyph() {
  return (
    <svg
      width={15}
      height={15}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      style={{ flexShrink: 0 }}
    >
      <path d="M21 12a9 9 0 1 1-2.64-6.36" />
      <polyline points="21 3 21 9 15 9" />
    </svg>
  );
}

export function PairDeviceDialog({ open, child, onClose, onPaired }) {
  const { showToast } = useToast();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [codeData, setCodeData] = useState(null);
  const [expiryMs, setExpiryMs] = useState(null);
  const [remainingSeconds, setRemainingSeconds] = useState(0);
  const [copied, setCopied] = useState(false);

  const abortRef = useRef(null);
  const requestSeqRef = useRef(0);
  const copiedTimerRef = useRef(null);
  const hasGeneratedRef = useRef(false);

  const childId = child?.id ?? null;
  const isEligibleChild = Boolean(childId && !child?.is_demo && child?.status !== 'archived');

  const clearCopiedTimer = useCallback(() => {
    if (copiedTimerRef.current) {
      window.clearTimeout(copiedTimerRef.current);
      copiedTimerRef.current = null;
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
    setCopied(false);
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
  }, [childId, isEligibleChild, clearCopiedTimer]);

  useEffect(() => {
    if (!open) {
      abortRef.current?.abort();
      abortRef.current = null;
      requestSeqRef.current += 1;
      clearCopiedTimer();
      hasGeneratedRef.current = false;
      setLoading(false);
      setError('');
      setCodeData(null);
      setExpiryMs(null);
      setRemainingSeconds(0);
      setCopied(false);
      return undefined;
    }

    generateCode();
    return () => {
      abortRef.current?.abort();
      abortRef.current = null;
      clearCopiedTimer();
    };
  }, [open, generateCode, clearCopiedTimer]);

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

  async function handleCopyCode() {
    const rawCode = codeData?.code;
    if (!rawCode || isExpired) return;

    let didCopy = false;
    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(rawCode);
        didCopy = true;
      } else if (typeof document !== 'undefined' && typeof document.execCommand === 'function') {
        const temp = document.createElement('textarea');
        temp.value = rawCode;
        temp.setAttribute('readonly', '');
        temp.style.position = 'fixed';
        temp.style.opacity = '0';
        document.body.appendChild(temp);
        temp.select();
        didCopy = document.execCommand('copy');
        document.body.removeChild(temp);
      }
    } catch {
      didCopy = false;
    }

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

  return (
    <Dialog
      open={open}
      title="Ghép nối thiết bị Android"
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
                    {copied ? <Icon name="check" size={15} /> : <CopyGlyph />}
                    <span>Sao chép mã</span>
                  </Button>
                  <Button
                    variant={isExpired ? 'primary' : 'default'}
                    onClick={generateCode}
                    disabled={isPending}
                  >
                    <RefreshGlyph />
                    <span>Tạo mã mới</span>
                  </Button>
                </div>
              </>
            )}
          </div>
        )}

        <div className="kds-pair-dialog__steps-card">
          <p className="kds-pair-dialog__steps-title">Các bước ghép nối thiết bị Android</p>
          <ol className="kds-pair-dialog__steps">
            <li className="kds-pair-dialog__step">
              <span className="kds-pair-dialog__step-num kds-num" aria-hidden="true">
                1
              </span>
              <span className="kds-pair-dialog__step-text">
                <strong>Chuẩn bị thiết bị Android của trẻ:</strong> Mở ứng dụng hoặc công cụ kết nối
                KidsGuard trên máy cần theo dõi.
              </span>
            </li>
            <li className="kds-pair-dialog__step">
              <span className="kds-pair-dialog__step-num kds-num" aria-hidden="true">
                2
              </span>
              <span className="kds-pair-dialog__step-text">
                <strong>Nhập mã ghép nối:</strong> Điền chính xác 8 ký tự ở trên khi mã còn hiệu
                lực (mỗi mã chỉ dùng một lần).
              </span>
            </li>
            <li className="kds-pair-dialog__step">
              <span className="kds-pair-dialog__step-num kds-num" aria-hidden="true">
                3
              </span>
              <span className="kds-pair-dialog__step-text">
                <strong>Tự động đồng bộ dữ liệu:</strong> Sau khi ghép nối thành công, thông tin
                thiết bị, pin và lịch sử sử dụng sẽ hiển thị trong hồ sơ của trẻ.
              </span>
            </li>
          </ol>
        </div>
      </div>
    </Dialog>
  );
}
