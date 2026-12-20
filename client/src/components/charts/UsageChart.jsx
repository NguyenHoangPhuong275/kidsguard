import { useMemo, useState } from 'react';
import '../../styles/components/usage-chart.css';
import {
  formatDuration,
  formatShortDate,
  isActivateKey,
  isLimitApplicable,
  roundedTopRectPath,
} from '../../utils/format.js';
import { Badge } from '../ui/Badge.jsx';
import { Icon } from '../ui/Icon.jsx';

const CHART_WIDTH = 680;
const CHART_HEIGHT = 248;
const SEAM_GAP = 1.5;
const MIN_TICK_SPACING_PX = 48;
const LIMIT_TAG_W = 88;
const LIMIT_TAG_H = 18;

function computeUsageChartLayout(data, dailyLimitMinutes) {
  const limitSeconds = dailyLimitMinutes && dailyLimitMinutes > 0 ? dailyLimitMinutes * 60 : 0;
  const pad = {
    top: 20,
    right: limitSeconds > 0 ? 96 : 16,
    bottom: 32,
    left: 56,
  };
  const plotW = CHART_WIDTH - pad.left - pad.right;
  const plotH = CHART_HEIGHT - pad.top - pad.bottom;
  const baselineY = pad.top + plotH;

  let maxDataSec = Math.max(limitSeconds ? Math.round(limitSeconds * 1.15) : 0, 1800);
  for (let i = 0; i < data.length; i += 1) {
    const secs = Number(data[i].foreground_seconds) || 0;
    if (secs > maxDataSec) maxDataSec = secs;
  }

  const maxHours = maxDataSec / 3600;
  const stepHours =
    maxHours <= 1
      ? 0.25
      : maxHours <= 2
        ? 0.5
        : maxHours <= 4
          ? 1
          : maxHours <= 8
            ? 2
            : Math.ceil(maxHours / 4);
  const stepSeconds = Math.round(stepHours * 3600);
  const tickCount = Math.max(2, Math.ceil(maxDataSec / stepSeconds));
  const yMax = tickCount * stepSeconds;

  const slotW = plotW / data.length;
  const barW = Math.max(8, Math.min(28, slotW * 0.56));
  const tickStep = Math.max(1, Math.ceil(MIN_TICK_SPACING_PX / slotW));

  const yTicks = Array.from({ length: tickCount + 1 }, (_, i) => {
    const secs = i * stepSeconds;
    return {
      secs,
      y: baselineY - (secs / yMax) * plotH,
      label: formatDuration(secs),
    };
  });

  const limitY =
    limitSeconds > 0 ? baselineY - Math.min(1, limitSeconds / yMax) * plotH : null;

  return {
    limitSeconds,
    pad,
    plotW,
    plotH,
    baselineY,
    yMax,
    slotW,
    barW,
    tickStep,
    yTicks,
    limitY,
  };
}

function shouldRenderXAxisTick(idx, total, tickStep) {
  if (idx === total - 1) return true;
  if (idx % tickStep !== 0) return false;
  return total - 1 - idx >= tickStep;
}

export function UsageChart({
  data = [],
  dailyLimitMinutes = null,
  dailyLimitDays = null,
  selectedDate = null,
  onSelectDate,
}) {
  const [hoveredDate, setHoveredDate] = useState(null);

  const model = useMemo(() => {
    if (!Array.isArray(data) || data.length === 0) return null;
    if (!data.some((d) => Number(d.foreground_seconds) > 0)) return null;

    const layout = computeUsageChartLayout(data, dailyLimitMinutes);
    const { limitSeconds, pad, plotW, plotH, baselineY, yMax, slotW, barW, tickStep, limitY } =
      layout;

    const itemsByDate = new Map();
    const bars = data.map((item, idx) => {
      itemsByDate.set(item.date, item);
      const secs = Number(item.foreground_seconds) || 0;
      const barH = secs > 0 ? Math.max(3, (secs / yMax) * plotH) : 0;
      const x = pad.left + idx * slotW + (slotW - barW) / 2;
      const topY = baselineY - barH;
      const limitApplies = isLimitApplicable(item.date, limitSeconds, dailyLimitDays);
      const overLimit = limitApplies && secs > limitSeconds && limitY !== null;

      const excessH = overLimit ? Math.max(2, limitY - topY - SEAM_GAP) : 0;
      const excessY = overLimit ? limitY - SEAM_GAP - excessH : topY;
      const visualTopY = overLimit ? Math.min(topY, excessY) : topY;

      return {
        date: item.date,
        secs,
        x,
        colBgX: pad.left + idx * slotW + 2,
        colBgW: Math.max(0, slotW - 4),
        centerX: pad.left + idx * slotW + slotW / 2,
        barCenterX: x + barW / 2,
        overLimit,
        basePath: secs > 0 && !overLimit ? roundedTopRectPath(x, topY, barW, barH, 3) : null,
        excessPath: secs > 0 && overLimit ? roundedTopRectPath(x, excessY, barW, excessH, 3) : null,
        selDotY: Math.max(6, visualTopY - 7),
        ariaLabel: `Ngày ${item.date}: ${formatDuration(secs)}`,
        xTickLabel: shouldRenderXAxisTick(idx, data.length, tickStep)
          ? formatShortDate(item.date)
          : null,
      };
    });

    const limitLabelText = dailyLimitMinutes ? `Giới hạn ${dailyLimitMinutes}p` : '';
    const limitLineY = limitY !== null ? limitY - 0.75 : 0;
    const limitTagX = pad.left + plotW + 6;
    const limitTagY =
      limitY !== null
        ? Math.max(2, Math.min(baselineY - LIMIT_TAG_H, limitLineY - LIMIT_TAG_H / 2))
        : 0;

    return {
      ...layout,
      itemsByDate,
      bars,
      limitLabelText,
      limitLineY,
      limitTagX,
      limitTagY,
    };
  }, [data, dailyLimitMinutes, dailyLimitDays]);

  if (!model) {
    return (
      <div className="kds-empty" role="status">
        <span className="kds-empty__icon" aria-hidden="true">
          <Icon name="activity" size={18} />
        </span>
        <p className="kds-empty__title">Chưa có dữ liệu sử dụng trong khoảng thời gian này</p>
        <p className="kds-field__hint">Chọn khoảng ngày khác hoặc kiểm tra nguồn dữ liệu của trẻ.</p>
      </div>
    );
  }

  const {
    limitSeconds,
    pad,
    plotW,
    plotH,
    baselineY,
    barW,
    yTicks,
    limitY,
    itemsByDate,
    bars,
    limitLabelText,
    limitLineY,
    limitTagX,
    limitTagY,
  } = model;

  const activeItem =
    (hoveredDate ? itemsByDate.get(hoveredDate) : null) ||
    (selectedDate ? itemsByDate.get(selectedDate) : null) ||
    null;

  const activeSecs = activeItem ? Number(activeItem.foreground_seconds) || 0 : 0;
  const activeLimitApplies = Boolean(
    activeItem && isLimitApplicable(activeItem.date, limitSeconds, dailyLimitDays)
  );
  const activeOverLimit = activeLimitApplies && activeSecs > limitSeconds;
  const activeOverageSec = activeOverLimit ? activeSecs - limitSeconds : 0;

  return (
    <div className="kds-usage-chart">
      <div className="kds-usage-chart__bar" aria-live="polite">
        <div className="kds-usage-chart__readout">
          {activeItem ? (
            <>
              <span className="kds-usage-chart__date kds-mono">{activeItem.date}</span>
              <span className="kds-usage-chart__val kds-num">
                {formatDuration(activeItem.foreground_seconds)}
              </span>
              <span className="kds-usage-chart__meta">{activeItem.launch_count} lượt mở app</span>
              {activeLimitApplies &&
                (activeOverLimit ? (
                  <Badge tone="danger">Vượt +{formatDuration(activeOverageSec)}</Badge>
                ) : (
                  <Badge tone="ok">Trong giới hạn</Badge>
                ))}
            </>
          ) : (
            <span className="kds-usage-chart__meta">
              Di chuột hoặc bấm vào một ngày để xem chi tiết ứng dụng
            </span>
          )}
        </div>

        <div className="kds-usage-chart__legend" aria-hidden="true">
          <span className="kds-usage-chart__legend-item">
            <span className="kds-usage-chart__swatch kds-usage-chart__swatch--base" />
            Trong hạn
          </span>
          <span className="kds-usage-chart__legend-item">
            <span className="kds-usage-chart__swatch kds-usage-chart__swatch--excess" />
            Vượt hạn
          </span>
        </div>
      </div>

      <div className="kds-usage-chart__frame">
        <svg
          className="kds-usage-chart__svg"
          viewBox={`0 0 ${CHART_WIDTH} ${CHART_HEIGHT}`}
          role="group"
          aria-label="Biểu đồ thời gian sử dụng thiết bị theo ngày"
        >
          {yTicks.map((t, idx) => (
            <g key={t.secs}>
              <line
                x1={pad.left}
                y1={t.y}
                x2={pad.left + plotW}
                y2={t.y}
                className={idx === 0 ? 'kds-usage-chart__baseline' : 'kds-usage-chart__grid'}
              />
              <text
                x={pad.left - 8}
                y={t.y + 4}
                textAnchor="end"
                className="kds-usage-chart__y-axis"
              >
                {t.label}
              </text>
            </g>
          ))}

          {bars.map((bar) => {
            const isSelected = selectedDate === bar.date;
            const isActive = isSelected || hoveredDate === bar.date;
            const baseClass = isActive
              ? 'kds-usage-chart__base kds-usage-chart__base--active'
              : 'kds-usage-chart__base';
            const excessClass = isActive
              ? 'kds-usage-chart__excess kds-usage-chart__excess--active'
              : 'kds-usage-chart__excess';

            return (
              <g
                key={bar.date}
                tabIndex={0}
                role="button"
                aria-pressed={isSelected}
                aria-label={bar.ariaLabel}
                className="kds-usage-chart__col"
                onMouseEnter={() => setHoveredDate(bar.date)}
                onMouseLeave={() => setHoveredDate(null)}
                onFocus={() => setHoveredDate(bar.date)}
                onBlur={() => setHoveredDate(null)}
                onClick={() => onSelectDate?.(bar.date)}
                onKeyDown={(e) => {
                  if (isActivateKey(e)) {
                    e.preventDefault();
                    onSelectDate?.(bar.date);
                  }
                }}
              >
                <rect
                  x={bar.colBgX}
                  y={pad.top}
                  width={bar.colBgW}
                  height={plotH}
                  rx={4}
                  className={
                    isSelected ? 'kds-usage-chart__col-bg--selected' : 'kds-usage-chart__col-bg'
                  }
                />

                {bar.basePath && <path d={bar.basePath} className={baseClass} />}

                {bar.excessPath && (
                  <>
                    <rect
                      x={bar.x}
                      y={limitY}
                      width={barW}
                      height={Math.max(0, baselineY - limitY)}
                      className={baseClass}
                    />
                    <rect
                      x={bar.x}
                      y={limitY - SEAM_GAP}
                      width={barW}
                      height={SEAM_GAP}
                      className="kds-usage-chart__seam"
                    />
                    <path d={bar.excessPath} className={excessClass} />
                  </>
                )}

                {isSelected && bar.secs > 0 && (
                  <circle
                    cx={bar.barCenterX}
                    cy={bar.selDotY}
                    r={2.5}
                    className="kds-usage-chart__sel-dot"
                  />
                )}

                {isSelected && bar.secs === 0 && (
                  <rect
                    x={bar.x}
                    y={baselineY - 3}
                    width={barW}
                    height={3}
                    rx={1.5}
                    className="kds-usage-chart__zero-selected"
                  />
                )}

                {bar.xTickLabel && (
                  <text
                    x={bar.centerX}
                    y={CHART_HEIGHT - 10}
                    textAnchor="middle"
                    className={
                      isSelected
                        ? 'kds-usage-chart__x-axis kds-usage-chart__x-axis--active'
                        : 'kds-usage-chart__x-axis'
                    }
                  >
                    {bar.xTickLabel}
                  </text>
                )}
              </g>
            );
          })}

          {limitY !== null && (
            <g className="kds-usage-chart__limit-overlay">
              <line
                x1={pad.left}
                y1={limitLineY}
                x2={pad.left + plotW + 4}
                y2={limitLineY}
                className="kds-usage-chart__limit-line"
              />
              <rect
                x={limitTagX}
                y={limitTagY}
                width={LIMIT_TAG_W}
                height={LIMIT_TAG_H}
                rx={4}
                className="kds-usage-chart__limit-badge"
              />
              <text
                x={limitTagX + LIMIT_TAG_W / 2}
                y={limitTagY + 12.5}
                textAnchor="middle"
                className="kds-usage-chart__limit-label"
              >
                {limitLabelText}
              </text>
            </g>
          )}
        </svg>
      </div>
    </div>
  );
}
