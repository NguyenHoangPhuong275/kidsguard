import { useId } from 'react';
import { roundedTopRectPath } from '../../utils/format.js';
import { QuotaBullet } from '../charts/QuotaBullet.jsx';
import { RadialQuotaRing } from '../charts/RadialQuotaRing.jsx';
import { Avatar } from '../ui/Avatar.jsx';
import { Badge } from '../ui/Badge.jsx';

const LIMIT_MINUTES = 90;
const MAX_MINUTES = 150;
const BASE_Y = 92;
const CHART_H = 76;
const LIMIT_Y = BASE_Y - (LIMIT_MINUTES / MAX_MINUTES) * CHART_H;
const BAR_W = 30;
const BAR_STEP = 58;
const START_X = 21;
const SEAM_PX = 1.5;

const SAMPLE_DAYS = [
  { day: 'T2', minutes: 64 },
  { day: 'T3', minutes: 84 },
  { day: 'T4', minutes: 50 },
  { day: 'T5', minutes: 118 },
  { day: 'T6', minutes: 78 },
  { day: 'T7', minutes: 134 },
  { day: 'CN', minutes: 72 },
];

const SAMPLE_APPS = [
  { name: 'YouTube', seed: 'youtube', duration: '32p', launches: '14 lượt' },
  { name: 'Duolingo', seed: 'duolingo', duration: '24p', launches: '6 lượt' },
];

export function LoginPreview() {
  const rawId = useId();
  const idPrefix = `kds-lp-${rawId.replace(/[^a-zA-Z0-9_-]/g, '')}`;
  const baseGradId = `${idPrefix}-base`;
  const excessGradId = `${idPrefix}-exc`;

  return (
    <div className="kds-login-preview" aria-hidden="true">
      <div className="kds-login-preview__head">
        <div className="kds-login-preview__profile">
          <Avatar name="Minh Anh" seed="1" size="md" />
          <div className="kds-login-preview__id">
            <div className="kds-login-preview__name">Minh Anh</div>
            <div className="kds-login-preview__sub kds-num">Hôm nay · Giới hạn 90 phút</div>
          </div>
        </div>

        <div className="kds-login-preview__ring-wrap">
          <div className="kds-login-preview__figure">
            <span className="kds-login-preview__total kds-num">1g 12p</span>
            <Badge tone="ok">Trong giới hạn</Badge>
          </div>
          <RadialQuotaRing size={56} percent={80} hasLimit />
        </div>
      </div>

      <div className="kds-login-preview__quota">
        <QuotaBullet usedSeconds={4320} limitMinutes={LIMIT_MINUTES} />
      </div>

      <div className="kds-login-preview__chart">
        <div className="kds-login-preview__chart-head">
          <span className="kds-login-preview__overline">BIỂU ĐỒ 7 NGÀY GẦN NHẤT</span>
          <span className="kds-login-preview__limit-tag kds-num">Hạn 90p/ngày</span>
        </div>

        <svg viewBox="0 0 420 116" className="kds-login-preview__svg" fill="none">
          <defs>
            <linearGradient id={baseGradId} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="var(--kds-chart-base)" />
              <stop offset="100%" stopColor="var(--kds-chart-base-bar)" />
            </linearGradient>
            <linearGradient id={excessGradId} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#fb7185" />
              <stop offset="100%" stopColor="var(--kds-chart-excess)" />
            </linearGradient>
          </defs>

          <line
            x1="0"
            y1="16"
            x2="420"
            y2="16"
            stroke="var(--kds-chart-grid)"
            strokeDasharray="2 3"
          />
          <line x1="0" y1={BASE_Y} x2="420" y2={BASE_Y} stroke="var(--kds-chart-baseline)" />

          {SAMPLE_DAYS.map((item, idx) => {
            const x = START_X + idx * BAR_STEP;
            const totalH = (item.minutes / MAX_MINUTES) * CHART_H;
            const topY = BASE_Y - totalH;
            const isOver = item.minutes > LIMIT_MINUTES;

            return (
              <g key={item.day}>
                {isOver ? (
                  <>
                    <rect
                      x={x}
                      y={LIMIT_Y}
                      width={BAR_W}
                      height={BASE_Y - LIMIT_Y}
                      fill={`url(#${baseGradId})`}
                    />
                    <path
                      d={roundedTopRectPath(
                        x,
                        topY,
                        BAR_W,
                        Math.max(3, LIMIT_Y - SEAM_PX - topY),
                        6
                      )}
                      fill={`url(#${excessGradId})`}
                    />
                    <line
                      x1={x}
                      y1={LIMIT_Y - SEAM_PX / 2}
                      x2={x + BAR_W}
                      y2={LIMIT_Y - SEAM_PX / 2}
                      stroke="var(--kds-surface)"
                      strokeWidth={SEAM_PX}
                    />
                  </>
                ) : (
                  <path
                    d={roundedTopRectPath(x, topY, BAR_W, totalH, 6)}
                    fill={`url(#${baseGradId})`}
                  />
                )}
                <text
                  x={x + BAR_W / 2}
                  y="110"
                  textAnchor="middle"
                  fill="var(--kds-ink-3)"
                  fontSize="11"
                  fontWeight="500"
                  fontFamily="var(--kds-font-sans)"
                >
                  {item.day}
                </text>
              </g>
            );
          })}

          <line
            x1="0"
            y1={LIMIT_Y}
            x2="420"
            y2={LIMIT_Y}
            stroke="var(--kds-chart-limit-bar)"
            strokeWidth="1.5"
            strokeDasharray="4 4"
          />
        </svg>
      </div>

      <div className="kds-login-preview__apps">
        {SAMPLE_APPS.map((app) => (
          <div key={app.name} className="kds-login-preview__app-pill">
            <span className="kds-login-preview__app-id">
              <Avatar name={app.name} seed={app.seed} size="xs" />
              <span className="kds-login-preview__app-name">{app.name}</span>
            </span>
            <span className="kds-login-preview__app-stats kds-num">
              <strong className="kds-login-preview__app-dur">{app.duration}</strong>
              <span className="kds-login-preview__app-launches">{app.launches}</span>
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}
