import { useId } from 'react';
import '../../styles/components/radial-quota-ring.css';
import { WARN_RATIO_THRESHOLD } from '../../utils/format.js';

const GRADIENT_STOPS = {
  cobalt: ['#2563eb', '#4f46e5'],
  warn: ['#f59e0b', '#d97706'],
  danger: ['#fb7185', '#e11d48'],
};

function getStrokeWidth(size) {
  if (size <= 58) return 5.5;
  if (size <= 68) return 6;
  if (size <= 84) return 7;
  return 8;
}

function getSizeClass(size) {
  if (size <= 58) return 'kds-ring--sm';
  if (size <= 68) return 'kds-ring--md';
  return 'kds-ring--lg';
}

export function RadialQuotaRing({
  size = 76,
  percent = 0,
  hasLimit = true,
  overLimit = undefined,
  warn = undefined,
  ariaLabel = '',
  className = '',
}) {
  const rawId = useId();
  const gradId = `kds-ring-grad-${rawId.replace(/[^a-zA-Z0-9_-]/g, '')}`;

  const safeSize = Math.max(44, Number(size) || 76);
  const strokeWidth = getStrokeWidth(safeSize);
  const center = safeSize / 2;
  const radius = (safeSize - strokeWidth) / 2;
  const circumference = 2 * Math.PI * radius;

  const safePercent = hasLimit ? Math.max(0, Math.round(Number(percent) || 0)) : 0;
  const isOver = hasLimit && (overLimit !== undefined ? Boolean(overLimit) : safePercent > 100);
  const isWarn =
    hasLimit &&
    !isOver &&
    (warn !== undefined ? Boolean(warn) : safePercent >= WARN_RATIO_THRESHOLD * 100);

  const visualRatio = hasLimit
    ? safePercent > 0
      ? Math.max(0.025, Math.min(1, safePercent / 100))
      : 0
    : 0;
  const dashOffset = circumference * (1 - visualRatio);

  const variantKey = isOver ? 'danger' : isWarn ? 'warn' : 'cobalt';
  const [startColor, endColor] = GRADIENT_STOPS[variantKey];
  const toneClass = !hasLimit
    ? 'kds-ring--muted'
    : isOver
      ? 'kds-ring--danger'
      : isWarn
        ? 'kds-ring--warn'
        : '';

  const compactText = hasLimit && safePercent >= 100 && safeSize <= 60;
  const accessibilityProps = ariaLabel
    ? { role: 'img', 'aria-label': ariaLabel }
    : { 'aria-hidden': true };

  return (
    <div
      className={['kds-ring', getSizeClass(safeSize), toneClass, className]
        .filter(Boolean)
        .join(' ')}
      style={{
        width: `${safeSize}px`,
        height: `${safeSize}px`,
        '--ring-circ': `${circumference.toFixed(2)}`,
        '--ring-offset': `${dashOffset.toFixed(2)}`,
      }}
      {...accessibilityProps}
    >
      <svg
        className="kds-ring__svg"
        width={safeSize}
        height={safeSize}
        viewBox={`0 0 ${safeSize} ${safeSize}`}
        aria-hidden="true"
      >
        <defs>
          <linearGradient id={gradId} x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor={startColor} />
            <stop offset="100%" stopColor={endColor} />
          </linearGradient>
        </defs>

        <circle
          cx={center}
          cy={center}
          r={radius}
          fill="none"
          strokeWidth={strokeWidth}
          className="kds-ring__track"
        />

        {hasLimit && visualRatio > 0 && (
          <circle
            cx={center}
            cy={center}
            r={radius}
            fill="none"
            stroke={`url(#${gradId})`}
            strokeWidth={strokeWidth}
            strokeLinecap="round"
            strokeDasharray={circumference}
            strokeDashoffset={dashOffset}
            transform={`rotate(-90 ${center} ${center})`}
            className="kds-ring__arc"
          />
        )}
      </svg>

      <span
        aria-hidden="true"
        className={`kds-ring__value kds-num ${compactText ? 'kds-ring__value--compact' : ''}`.trim()}
      >
        {hasLimit ? `${safePercent}%` : '—'}
      </span>
    </div>
  );
}
