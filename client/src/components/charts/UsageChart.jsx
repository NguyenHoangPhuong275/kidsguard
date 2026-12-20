import { useEffect, useId, useMemo, useRef, useState } from 'react';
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
const MIN_TICK_SPACING_PX = 52;
const LIMIT_TAG_H = 20;

function computeXAxisTickIndices(total, slotW) {
  const indices = new Set();
  if (total <= 0) return indices;
  if (total === 1) {
    indices.add(0);
    return indices;
  }
  const minStep = Math.max(1, Math.ceil(MIN_TICK_SPACING_PX / slotW));
  if (minStep === 1) {
    for (let i = 0; i < total; i += 1) indices.add(i);
    return indices;
  }
  const intervals = Math.max(1, Math.floor((total - 1) / minStep));
  for (let k = 0; k <= intervals; k += 1) {
    indices.add(Math.round((k * (total - 1)) / intervals));
  }
  return indices;
}

function computeUsageChartLayout(data, dailyLimitMinutes) {
  const limitSeconds = dailyLimitMinutes && dailyLimitMinutes > 0 ? dailyLimitMinutes * 60 : 0;
  const limitLabelText = limitSeconds > 0 ? `Giới hạn ${dailyLimitMinutes}p` : '';
  const limitTagW = limitLabelText
    ? Math.max(86, Math.ceil(limitLabelText.length * 6.5 + 18))
    : 0;

  const pad = {
    top: 22,
    right: limitSeconds > 0 ? limitTagW + 14 : 16,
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
  const barW = Math.max(8, Math.min(30, slotW * 0.58));
  const xTickIndices = computeXAxisTickIndices(data.length, slotW);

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
    limitLabelText,
    limitTagW,
    pad,
    plotW,
    plotH,
    baselineY,
    yMax,
    slotW,
    barW,
    xTickIndices,
    yTicks,
    limitY,
  };
}

export function UsageChart({
  data = [],
  dailyLimitMinutes = null,
  dailyLimitDays = null,
  selectedDate = null,
  onSelectDate,
}) {
  const [hoveredDate, setHoveredDate] = useState(null);
  const [focusedDate, setFocusedDate] = useState(null);
  const barRefs = useRef(new Map());
  const frameRef = useRef(null);

  const rawId = useId();
  const idPrefix = `kds-uc-${rawId.replace(/[^a-zA-Z0-9_-]/g, '')}`;
  const gradIds = {
    base: `${idPrefix}-base`,
    baseActive: `${idPrefix}-base-act`,
    excess: `${idPrefix}-exc`,
    excessActive: `${idPrefix}-exc-act`,
  };

  const model = useMemo(() => {
    if (!Array.isArray(data) || data.length === 0) return null;
    if (!data.some((d) => Number(d.foreground_seconds) > 0)) return null;

    const layout = computeUsageChartLayout(data, dailyLimitMinutes);
    const {
      limitSeconds,
      limitLabelText,
      limitTagW,
      pad,
      plotW,
      plotH,
      baselineY,
      yMax,
      slotW,
      barW,
      xTickIndices,
      limitY,
    } = layout;

    const barRadius = Math.min(6, barW / 2);
    const itemsByDate = new Map();
    const bars = data.map((item, idx) => {
      itemsByDate.set(item.date, item);
      const secs = Number(item.foreground_seconds) || 0;
      const barH = secs > 0 ? Math.max(4, (secs / yMax) * plotH) : 0;
      const x = pad.left + idx * slotW + (slotW - barW) / 2;
      const topY = baselineY - barH;
      const limitApplies = isLimitApplicable(item.date, limitSeconds, dailyLimitDays);
      const overLimit = limitApplies && secs > limitSeconds && limitY !== null;

      const excessH = overLimit ? Math.max(3, limitY - topY - SEAM_GAP) : 0;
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
        basePath: secs > 0 && !overLimit ? roundedTopRectPath(x, topY, barW, barH, barRadius) : null,
        excessPath:
          secs > 0 && overLimit ? roundedTopRectPath(x, excessY, barW, excessH, barRadius) : null,
        selDotY: Math.max(6, visualTopY - 8),
        ariaLabel: `Ngày ${item.date}: ${formatDuration(secs)}`,
        xTickLabel: xTickIndices.has(idx) ? formatShortDate(item.date) : null,
      };
    });

    const limitLineY = limitY !== null ? limitY - 0.75 : 0;
    const limitTagX = pad.left + plotW + 8;
    const limitTagY =
      limitY !== null
        ? Math.max(2, Math.min(baselineY - LIMIT_TAG_H, limitLineY - LIMIT_TAG_H / 2))
        : 0;
    const animKey = `${data.length}-${data[0]?.date || ''}-${data[data.length - 1]?.date || ''}`;

    return {
      ...layout,
      itemsByDate,
      bars,
      limitLabelText,
      limitTagW,
      limitLineY,
      limitTagX,
      limitTagY,
      animKey,
    };
  }, [data, dailyLimitMinutes, dailyLimitDays]);

  const animKeyForScroll = model?.animKey || '';
  const barsForScroll = model?.bars || null;

  useEffect(() => {
    const syncScroll = () => {
      const el = frameRef.current;
      if (!el || !barsForScroll || barsForScroll.length === 0) return;
      const maxScroll = el.scrollWidth - el.clientWidth;
      if (maxScroll <= 0) return;

      if (selectedDate) {
        const idx = barsForScroll.findIndex((b) => b.date === selectedDate);
        if (idx >= 0) {
          const ratio = barsForScroll.length > 1 ? idx / (barsForScroll.length - 1) : 1;
          if (ratio >= 0.65) {
            el.scrollLeft = maxScroll;
            return;
          }
          const targetCenter = (barsForScroll[idx].centerX / CHART_WIDTH) * el.scrollWidth;
          el.scrollLeft = Math.max(
            0,
            Math.min(maxScroll, Math.round(targetCenter - el.clientWidth / 2))
          );
          return;
        }
      }
      el.scrollLeft = maxScroll;
    };

    syncScroll();
    const rafId =
      typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function'
        ? window.requestAnimationFrame(syncScroll)
        : null;
    return () => {
      if (rafId !== null && typeof window.cancelAnimationFrame === 'function') {
        window.cancelAnimationFrame(rafId);
      }
    };
  }, [animKeyForScroll, barsForScroll, selectedDate]);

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
    limitTagW,
    limitLineY,
    limitTagX,
    limitTagY,
    animKey,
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

  const rovingDate =
    (focusedDate && itemsByDate.has(focusedDate) ? focusedDate : null) ||
    (selectedDate && itemsByDate.has(selectedDate) ? selectedDate : null) ||
    bars[bars.length - 1]?.date ||
    null;

  const focusBarByIndex = (targetIdx) => {
    const clamped = Math.max(0, Math.min(bars.length - 1, targetIdx));
    const targetDate = bars[clamped]?.date;
    if (!targetDate) return;
    setFocusedDate(targetDate);
    setHoveredDate(targetDate);
    barRefs.current.get(targetDate)?.focus();
  };

  return (
    <div className="kds-usage-chart">
      <div className="kds-usage-chart__bar" aria-live="polite">
        <div className="kds-usage-chart__readout">
          {activeItem ? (
            <>
              <span className="kds-usage-chart__date kds-num">{activeItem.date}</span>
              <span className="kds-usage-chart__val kds-num">
                {formatDuration(activeItem.foreground_seconds)}
              </span>
              <span className="kds-usage-chart__meta kds-num">
                {activeItem.launch_count} lượt mở app
              </span>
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

      <div ref={frameRef} className="kds-usage-chart__frame">
        <svg
          className="kds-usage-chart__svg"
          viewBox={`0 0 ${CHART_WIDTH} ${CHART_HEIGHT}`}
          role="group"
          aria-label="Biểu đồ thời gian sử dụng thiết bị theo ngày"
        >
          <defs>
            <linearGradient id={gradIds.base} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="var(--kds-chart-base)" />
              <stop offset="100%" stopColor="var(--kds-chart-base-bar)" />
            </linearGradient>
            <linearGradient id={gradIds.baseActive} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="var(--kds-chart-base-active)" />
              <stop offset="100%" stopColor="#4f46e5" />
            </linearGradient>
            <linearGradient id={gradIds.excess} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#fb7185" />
              <stop offset="100%" stopColor="var(--kds-chart-excess)" />
            </linearGradient>
            <linearGradient id={gradIds.excessActive} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#f43f5e" />
              <stop offset="100%" stopColor="var(--kds-chart-excess-active)" />
            </linearGradient>
          </defs>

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
                x={pad.left - 10}
                y={t.y + 4}
                textAnchor="end"
                className="kds-usage-chart__y-axis"
              >
                {t.label}
              </text>
            </g>
          ))}

          <g key={animKey}>
            {bars.map((bar, idx) => {
              const isSelected = selectedDate === bar.date;
              const isActive = isSelected || hoveredDate === bar.date;
              const baseFill = `url(#${isActive ? gradIds.baseActive : gradIds.base})`;
              const excessFill = `url(#${isActive ? gradIds.excessActive : gradIds.excess})`;
              const baseClass = isActive
                ? 'kds-usage-chart__base kds-usage-chart__base--active'
                : 'kds-usage-chart__base';
              const excessClass = isActive
                ? 'kds-usage-chart__excess kds-usage-chart__excess--active'
                : 'kds-usage-chart__excess';

              return (
                <g
                  key={bar.date}
                  ref={(node) => {
                    if (node) barRefs.current.set(bar.date, node);
                    else barRefs.current.delete(bar.date);
                  }}
                  tabIndex={rovingDate === bar.date ? 0 : -1}
                  role="button"
                  aria-pressed={isSelected}
                  aria-label={bar.ariaLabel}
                  className="kds-usage-chart__col"
                  style={{ '--bar-delay': `${Math.min(idx * 14, 168)}ms` }}
                  onMouseEnter={() => setHoveredDate(bar.date)}
                  onMouseLeave={() => setHoveredDate(null)}
                  onFocus={() => {
                    setFocusedDate(bar.date);
                    setHoveredDate(bar.date);
                  }}
                  onBlur={() => setHoveredDate(null)}
                  onClick={() => {
                    setFocusedDate(bar.date);
                    onSelectDate?.(bar.date);
                  }}
                  onKeyDown={(e) => {
                    if (isActivateKey(e)) {
                      e.preventDefault();
                      onSelectDate?.(bar.date);
                    } else if (e.key === 'ArrowRight') {
                      e.preventDefault();
                      focusBarByIndex(idx + 1);
                    } else if (e.key === 'ArrowLeft') {
                      e.preventDefault();
                      focusBarByIndex(idx - 1);
                    } else if (e.key === 'Home') {
                      e.preventDefault();
                      focusBarByIndex(0);
                    } else if (e.key === 'End') {
                      e.preventDefault();
                      focusBarByIndex(bars.length - 1);
                    }
                  }}
                >
                  <rect
                    x={bar.colBgX}
                    y={pad.top}
                    width={bar.colBgW}
                    height={plotH}
                    rx={8}
                    className={
                      isSelected ? 'kds-usage-chart__col-bg--selected' : 'kds-usage-chart__col-bg'
                    }
                  />

                  {(bar.basePath || bar.excessPath) && (
                    <g className="kds-usage-chart__bar-group">
                      {bar.basePath && (
                        <path d={bar.basePath} fill={baseFill} className={baseClass} />
                      )}

                      {bar.excessPath && (
                        <>
                          <rect
                            x={bar.x}
                            y={limitY}
                            width={barW}
                            height={Math.max(0, baselineY - limitY)}
                            fill={baseFill}
                            className={baseClass}
                          />
                          <rect
                            x={bar.x}
                            y={limitY - SEAM_GAP}
                            width={barW}
                            height={SEAM_GAP}
                            className="kds-usage-chart__seam"
                          />
                          <path d={bar.excessPath} fill={excessFill} className={excessClass} />
                        </>
                      )}
                    </g>
                  )}

                  {isSelected && bar.secs > 0 && (
                    <circle
                      cx={bar.barCenterX}
                      cy={bar.selDotY}
                      r={3}
                      className={
                        bar.overLimit
                          ? 'kds-usage-chart__sel-dot kds-usage-chart__sel-dot--danger'
                          : 'kds-usage-chart__sel-dot'
                      }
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
          </g>

          {limitY !== null && (
            <g className="kds-usage-chart__limit-overlay">
              <line
                x1={pad.left}
                y1={limitLineY}
                x2={pad.left + plotW + 6}
                y2={limitLineY}
                className="kds-usage-chart__limit-line"
              />
              <rect
                x={limitTagX}
                y={limitTagY}
                width={limitTagW}
                height={LIMIT_TAG_H}
                rx={10}
                className="kds-usage-chart__limit-badge"
              />
              <text
                x={limitTagX + limitTagW / 2}
                y={limitTagY + 13.5}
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
