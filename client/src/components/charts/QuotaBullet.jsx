import '../../styles/components/quota-bullet.css';
import { computeQuotaMetrics, formatDuration } from '../../utils/format.js';

const UNLIMITED_REF_SECONDS = 4 * 3600;

export function QuotaBullet({
  usedSeconds = 0,
  limitMinutes = null,
  scaleMaxRatio = null,
  className = '',
}) {
  const safeUsed = Math.max(0, Number(usedSeconds) || 0);
  const {
    hasLimit,
    limitSeconds: limitSec,
    ratio,
    percent: rawPercent,
    isOver,
    isWarn,
  } = computeQuotaMetrics(safeUsed, limitMinutes);

  if (!hasLimit) {
    const unlimitedPct =
      safeUsed > 0
        ? Math.min(78, Math.max(7, Math.round((safeUsed / UNLIMITED_REF_SECONDS) * 100)))
        : 0;

    return (
      <div
        className={`kds-bullet ${className}`.trim()}
        role="img"
        aria-label={`Đã dùng ${formatDuration(safeUsed)}, chưa đặt giới hạn ngày`}
      >
        <div className="kds-bullet__bar-wrap" aria-hidden="true">
          <div className="kds-bullet__track">
            {unlimitedPct > 0 && (
              <span
                className="kds-bullet__fill kds-bullet__fill--muted"
                style={{ width: `${unlimitedPct}%` }}
              />
            )}
          </div>
        </div>
        <div className="kds-bullet__scale" aria-hidden="true">
          <span className="kds-bullet__label kds-bullet__label--start">Chưa đặt giới hạn ngày</span>
        </div>
      </div>
    );
  }

  const clampedPercent = Math.min(100, Math.max(0, rawPercent));
  const safeScale =
    scaleMaxRatio !== null && scaleMaxRatio !== undefined && Number(scaleMaxRatio) > 0
      ? Number(scaleMaxRatio)
      : null;
  const domainMax = Math.max(1, safeScale ?? ratio, ratio);

  const limitPct = Math.max(2, Math.min(99, (1 / domainMax) * 100));
  const usedPct = Math.max(0, Math.min(100, (ratio / domainMax) * 100));
  const baseTone = isWarn ? 'warn' : 'base';

  const basePct = isOver ? limitPct : usedPct;
  const excessPct = isOver ? Math.max(0.5, usedPct - limitPct) : 0;

  let labelAlignClass = 'kds-bullet__label--center';
  let labelStyle = { left: `${limitPct.toFixed(2)}%` };
  if (limitPct < 26) {
    labelAlignClass = 'kds-bullet__label--start';
    labelStyle = { left: '0%' };
  } else if (limitPct > 74) {
    labelAlignClass = 'kds-bullet__label--end';
    labelStyle = { right: '0%' };
  }

  const baseSplitClass = isOver ? 'kds-bullet__fill--split-left' : '';
  const valueText = isOver
    ? `${formatDuration(safeUsed)} trên ${formatDuration(limitSec)} (${rawPercent}%), vượt giới hạn`
    : `${formatDuration(safeUsed)} trên ${formatDuration(limitSec)} (${rawPercent}%)`;

  return (
    <div
      className={`kds-bullet ${className}`.trim()}
      role="progressbar"
      aria-valuenow={clampedPercent}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuetext={valueText}
      aria-label="Mức sử dụng so với giới hạn ngày"
    >
      <div className="kds-bullet__bar-wrap" aria-hidden="true">
        <div className="kds-bullet__track">
          {basePct > 0 && (
            <span
              className={`kds-bullet__fill kds-bullet__fill--${baseTone} ${baseSplitClass}`.trim()}
              style={{ width: `${basePct.toFixed(2)}%` }}
            />
          )}
          {excessPct > 0 && (
            <span
              className="kds-bullet__fill kds-bullet__fill--excess"
              style={{
                left: `calc(${limitPct.toFixed(2)}% + 2px)`,
                width: `max(4px, calc(${excessPct.toFixed(2)}% - 2px))`,
              }}
            />
          )}
        </div>
        <span
          className="kds-bullet__notch"
          style={{ left: `${limitPct.toFixed(2)}%` }}
        />
      </div>

      <div className="kds-bullet__scale" aria-hidden="true">
        <span className={`kds-bullet__label ${labelAlignClass} kds-num`} style={labelStyle}>
          Hạn {formatDuration(limitSec)}
        </span>
      </div>
    </div>
  );
}
