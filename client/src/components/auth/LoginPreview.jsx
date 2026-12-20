import { roundedTopRectPath } from '../../utils/format.js';
import { Avatar } from '../ui/Avatar.jsx';
import { Badge } from '../ui/Badge.jsx';
import { QuotaBullet } from '../ui/QuotaBullet.jsx';

const LIMIT_MINUTES = 90;
const MAX_MINUTES = 150;
const BASE_Y = 90;
const CHART_H = 75;
const LIMIT_Y = BASE_Y - (LIMIT_MINUTES / MAX_MINUTES) * CHART_H;
const BAR_W = 32;
const BAR_STEP = 58;
const START_X = 20;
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
  { name: 'YouTube', seed: 'youtube', duration: '32p' },
  { name: 'Duolingo', seed: 'duolingo', duration: '24p' },
];

export function LoginPreview() {
  return (
    <div className="kds-login-preview" aria-hidden="true">
      <div className="kds-login-preview__head">
        <div className="kds-login-preview__profile">
          <Avatar name="Minh Anh" seed="1" size="sm" />
          <div>
            <div className="kds-login-preview__name">Minh Anh</div>
            <div className="kds-login-preview__sub">Hôm nay · Giới hạn 90 phút</div>
          </div>
        </div>
        <div className="kds-login-preview__figure">
          <span className="kds-login-preview__total kds-num">1g 12p</span>
          <Badge tone="ok">
            Trong giới hạn
          </Badge>
        </div>
      </div>

      <div className="kds-login-preview__quota">
        <QuotaBullet usedSeconds={4320} limitMinutes={LIMIT_MINUTES} />
      </div>

      <div className="kds-login-preview__chart">
        <div className="kds-login-preview__chart-head">
          <span className="kds-login-preview__overline">BIỂU ĐỒ 7 NGÀY GẦN NHẤT</span>
          <span className="kds-login-preview__limit-tag kds-mono">Hạn 90p/ngày</span>
        </div>

        <svg viewBox="0 0 420 112" className="kds-login-preview__svg" fill="none">
          <line x1="0" y1="15" x2="420" y2="15" stroke="var(--kds-chart-grid)" />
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
                      fill="var(--kds-chart-base)"
                    />
                    <path
                      d={roundedTopRectPath(
                        x,
                        topY,
                        BAR_W,
                        Math.max(2, LIMIT_Y - SEAM_PX - topY),
                        3
                      )}
                      fill="var(--kds-chart-excess)"
                    />
                    <line
                      x1={x}
                      y1={LIMIT_Y - SEAM_PX / 2}
                      x2={x + BAR_W}
                      y2={LIMIT_Y - SEAM_PX / 2}
                      stroke="var(--kds-surface-1)"
                      strokeWidth={SEAM_PX}
                    />
                  </>
                ) : (
                  <path
                    d={roundedTopRectPath(x, topY, BAR_W, totalH, 3)}
                    fill="var(--kds-chart-base)"
                  />
                )}
                <text
                  x={x + BAR_W / 2}
                  y="106"
                  textAnchor="middle"
                  fill="var(--kds-ink-tertiary)"
                  fontSize="11"
                  fontFamily="var(--kds-font-mono)"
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
          <div key={app.name} className="kds-login-preview__app-row">
            <span className="kds-login-preview__app-id">
              <Avatar name={app.name} seed={app.seed} size="xs" />
              <span>{app.name}</span>
            </span>
            <strong className="kds-login-preview__app-dur kds-num">{app.duration}</strong>
          </div>
        ))}
      </div>
    </div>
  );
}
