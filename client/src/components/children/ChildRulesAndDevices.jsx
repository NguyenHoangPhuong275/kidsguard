import { useState } from 'react';
import { Link } from 'react-router-dom';
import { api, formatApiError } from '../../api/client.js';
import {
  describeRuleSummary,
  formatDateTime,
  formatDevicePlatform,
  getDeviceFreshness,
  getDevicePlatformIcon,
  hasDemoLabel,
  RULE_TYPE_LABELS,
  RULE_TYPE_TONES,
} from '../../utils/format.js';
import { Badge } from '../ui/Badge.jsx';
import { Button } from '../ui/Button.jsx';
import { Card } from '../ui/Card.jsx';
import { ConfirmDialog } from '../ui/ConfirmDialog.jsx';
import { Icon } from '../ui/Icon.jsx';
import { useToast } from '../ui/Toast.jsx';
import { PairDeviceDialog } from './PairDeviceDialog.jsx';

const KNOWN_PLATFORMS = new Set([
  'android',
  'ios',
  'windows',
  'macos',
  'linux',
  'web',
  'router',
  'mock',
]);

function resolvePlatformKey(platform) {
  const key = String(platform || '').toLowerCase();
  return KNOWN_PLATFORMS.has(key) ? key : 'android';
}

export function ChildRulesAndDevices({ child, onDeviceMutated }) {
  const { showToast } = useToast();
  const [pairDialogOpen, setPairDialogOpen] = useState(false);
  const [revokingTarget, setRevokingTarget] = useState(null);
  const [revoking, setRevoking] = useState(false);
  const [revokeError, setRevokeError] = useState('');

  const canPairDevice = Boolean(child && !child.is_demo && child.status !== 'archived');

  function handlePairDialogClose() {
    setPairDialogOpen(false);
    onDeviceMutated?.();
  }

  async function handleConfirmRevoke() {
    if (!revokingTarget || revoking) return;
    setRevoking(true);
    setRevokeError('');
    try {
      await api.revokeDevice(revokingTarget.id);
      setRevokingTarget(null);
      showToast('Đã thu hồi quyền đồng bộ của thiết bị.', 'success');
      onDeviceMutated?.();
    } catch (err) {
      const msg = formatApiError(err, 'Thu hồi thiết bị thất bại.');
      setRevokeError(msg);
      showToast(msg, 'danger');
    } finally {
      setRevoking(false);
    }
  }

  return (
    <div className="kds-detail__bottom-side">
      <Card
        className="kds-card--flush"
        title="Quy tắc hiện tại"
        subtitle="Chỉ gửi cảnh báo, chưa khóa máy"
        actions={
          <Link
            to={`/rules?childId=${child.id}`}
            className="kds-btn kds-btn--ghost kds-btn--compact"
          >
            <span>Quản lý</span>
            <Icon name="chevron-right" size={14} />
          </Link>
        }
      >
        {child.rules.length === 0 ? (
          <div className="kds-detail__pad">
            <div className="kds-empty">
              <p className="kds-empty__title">Chưa có quy tắc nào</p>
            </div>
          </div>
        ) : (
          <ul className="kds-detail__list">
            {child.rules.map((r) => (
              <li key={r.id} className="kds-detail__rule-item">
                <div className="kds-detail__rule-head">
                  <Badge tone={RULE_TYPE_TONES[r.type] || 'neutral'}>
                    {RULE_TYPE_LABELS[r.type] || r.type}
                  </Badge>
                  <Badge tone={r.enabled ? 'ok' : 'neutral'}>
                    {r.enabled ? 'Đang bật' : 'Đang tắt'}
                  </Badge>
                </div>
                <p className="kds-detail__rule-summary">{describeRuleSummary(r)}</p>
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Card
        className="kds-card--flush kds-detail__devices-card"
        title="Thiết bị đang gắn"
        subtitle="Trạng thái đồng bộ và pin gần nhất"
        icon={<Icon name="smartphone" size={16} />}
        actions={
          canPairDevice ? (
            <Button
              variant="ghost"
              size="compact"
              onClick={() => setPairDialogOpen(true)}
            >
              <Icon name="plus" size={14} />
              <span>Ghép thiết bị</span>
            </Button>
          ) : null
        }
      >
        {child.devices.length === 0 ? (
          <div className="kds-detail__pad">
            <div className="kds-empty">
              <p className="kds-empty__title">Chưa có thiết bị nào</p>
              {canPairDevice && (
                <p className="kds-detail__empty-sub">
                  Tạo mã ghép nối để đồng bộ từ điện thoại, máy tính hoặc trình duyệt của trẻ.
                </p>
              )}
            </div>
          </div>
        ) : (
          <ul className="kds-detail__device-list">
            {child.devices.map((d) => {
              const isRevoked = d.status === 'revoked';
              const isRealActive = !d.is_demo && d.status === 'active';
              const hasBattery = d.battery_level !== null && d.battery_level !== undefined;
              const isLowBattery = hasBattery && !d.is_charging && Number(d.battery_level) <= 20;
              const platformKey = resolvePlatformKey(d.platform);
              const platformIcon = getDevicePlatformIcon(d.platform);
              const freshness = isRealActive ? getDeviceFreshness(d.last_seen_at) : null;

              return (
                <li
                  key={d.id}
                  className={`kds-detail__device-strip ${isRevoked ? 'kds-detail__device-strip--revoked' : ''}`.trim()}
                >
                  <div className="kds-detail__device-id">
                    <span
                      className={`kds-detail__device-badge kds-device-platform kds-device-platform--${platformKey}`}
                      aria-hidden="true"
                    >
                      <Icon name={platformIcon} size={15} />
                    </span>
                    <span className="kds-detail__device-name">{d.name}</span>
                    <span className={`kds-platform-chip kds-platform-chip--${platformKey}`}>
                      {formatDevicePlatform(d.platform)}
                    </span>
                    {d.os_version && (
                      <span className="kds-detail__device-os">{d.os_version}</span>
                    )}
                    {isRevoked && <Badge tone="danger">Đã thu hồi</Badge>}
                    {isRealActive && <Badge tone="ok">Đang hoạt động</Badge>}
                    {d.is_demo && !hasDemoLabel(d.name) && <Badge tone="neutral">Demo</Badge>}
                  </div>

                  <div className="kds-detail__device-footer">
                    <div className="kds-detail__device-meta">
                      {freshness && (
                        <span
                          className={`kds-detail__device-freshness kds-detail__device-freshness--${freshness.status}`}
                        >
                          <span className="kds-detail__device-dot" aria-hidden="true" />
                          <span>{freshness.label}</span>
                        </span>
                      )}
                      <span className="kds-detail__device-seen">
                        Cập nhật:{' '}
                        <span className="kds-num">
                          {formatDateTime(d.last_seen_at, child.effective_timezone)}
                        </span>
                      </span>
                      {hasBattery && (
                        <span
                          className={[
                            'kds-detail__battery',
                            'kds-num',
                            d.is_charging ? 'kds-detail__battery--charging' : '',
                            isLowBattery ? 'kds-detail__battery--low' : '',
                          ]
                            .filter(Boolean)
                            .join(' ')}
                        >
                          <Icon name="battery" size={14} />
                          <span>
                            {d.is_charging
                              ? `Đang sạc · ${d.battery_level}%`
                              : `Pin ${d.battery_level}%`}
                          </span>
                        </span>
                      )}
                    </div>

                    {isRealActive && (
                      <Button
                        variant="danger-ghost"
                        size="compact"
                        className="kds-detail__device-revoke-btn"
                        onClick={() => {
                          setRevokeError('');
                          setRevokingTarget(d);
                        }}
                      >
                        <Icon name="trash" size={14} />
                        <span>Thu hồi</span>
                      </Button>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </Card>

      <PairDeviceDialog
        open={pairDialogOpen}
        child={child}
        onClose={handlePairDialogClose}
      />

      <ConfirmDialog
        open={Boolean(revokingTarget)}
        busy={revoking}
        title="Thu hồi quyền đồng bộ thiết bị"
        confirmLabel="Thu hồi thiết bị"
        busyLabel="Đang thu hồi..."
        error={revokeError}
        onClose={() => {
          if (!revoking) setRevokingTarget(null);
        }}
        onConfirm={handleConfirmRevoke}
      >
        <p className="kds-detail__confirm-text">
          Thu hồi quyền đồng bộ của thiết bị{' '}
          <strong>{revokingTarget?.name || ''}</strong>? Thiết bị sẽ ngừng gửi dữ liệu sử dụng mới;
          lịch sử đã đồng bộ trước đó vẫn được giữ nguyên.
        </p>
      </ConfirmDialog>
    </div>
  );
}
