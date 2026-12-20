import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import '../../styles/components/daily-heatmap.css';
import {
  formatCompactDuration,
  formatDuration,
  formatShortDate,
  getIsoWeekday,
  isActivateKey,
  isLimitApplicable,
  ISO_WEEKDAYS,
  parseDateUtcMs,
} from '../../utils/format.js';
import { Badge } from '../ui/Badge.jsx';
import { Icon } from '../ui/Icon.jsx';

const CELL_W = 52;
const CELL_GAP = 5;
const TOP_OFFSET = 24;
const SIDE_PAD = 3;
const MIN_TOUCH_FRAME_PX = 316;
const MS_PER_DAY = 86_400_000;

function getHeatTier(seconds, maxSeconds, limitSeconds) {
  if (!seconds || seconds <= 0) return 0;
  if (limitSeconds > 0) {
    const ratio = seconds / limitSeconds;
    if (ratio <= 0.5) return 1;
    if (ratio <= 1.0) return 2;
    if (ratio <= 1.5) return 3;
    return 4;
  }
  if (maxSeconds <= 0) return 0;
  const ratio = seconds / maxSeconds;
  if (ratio <= 0.25) return 1;
  if (ratio <= 0.5) return 2;
  if (ratio <= 0.75) return 3;
  return 4;
}

function buildCalendarGrid(data) {
  const firstMs = parseDateUtcMs(data[0].date);
  const firstDow = getIsoWeekday(data[0].date);
  const placed = [];
  let maxSlot = 0;

  for (let i = 0; i < data.length; i += 1) {
    const item = data[i];
    const itemMs = parseDateUtcMs(item.date);
    const dayOffset =
      firstMs !== null && itemMs !== null ? Math.round((itemMs - firstMs) / MS_PER_DAY) : i;
    const slot = Math.max(0, firstDow - 1 + dayOffset);
    if (slot > maxSlot) maxSlot = slot;
    placed.push({ item, col: slot % 7, row: Math.floor(slot / 7) });
  }

  return { placed, weeks: Math.floor(maxSlot / 7) + 1 };
}

export function DailyHeatmap({
  data = [],
  dailyLimitMinutes = null,
  dailyLimitDays = null,
  selectedDate = null,
  onSelectDate,
}) {
  const [hoveredDate, setHoveredDate] = useState(null);
  const [focusedDate, setFocusedDate] = useState(null);
  const [frameWidth, setFrameWidth] = useState(0);
  const cellRefs = useRef(new Map());
  const frameRef = useRef(null);

  const model = useMemo(() => {
    if (!Array.isArray(data) || data.length === 0) return null;

    const limitSeconds = dailyLimitMinutes && dailyLimitMinutes > 0 ? dailyLimitMinutes * 60 : 0;
    const itemsByDate = new Map();
    let maxSeconds = 0;
    let activeDays = 0;
    let applicableDays = 0;
    let overLimitDays = 0;
    let totalSeconds = 0;
    let peakSeconds = 0;
    let peakDate = '';

    for (let i = 0; i < data.length; i += 1) {
      const item = data[i];
      itemsByDate.set(item.date, item);
      const secs = Number(item.foreground_seconds) || 0;
      totalSeconds += secs;
      if (secs > 0) activeDays += 1;
      if (secs > maxSeconds) maxSeconds = secs;
      if (secs > peakSeconds) {
        peakSeconds = secs;
        peakDate = item.date;
      }
      if (isLimitApplicable(item.date, limitSeconds, dailyLimitDays)) {
        applicableDays += 1;
        if (secs > limitSeconds) overLimitDays += 1;
      }
    }

    if (activeDays === 0) return null;

    const safeMaxSeconds = Math.max(maxSeconds, 1);
    const avgSeconds = Math.round(totalSeconds / data.length);
    const { placed, weeks } = buildCalendarGrid(data);
    const cellH = weeks <= 2 ? 60 : weeks === 3 ? 54 : 52;
    const showCellDuration = weeks <= 3;

    const width = 7 * CELL_W + 6 * CELL_GAP + SIDE_PAD * 2;
    const height = TOP_OFFSET + weeks * cellH + Math.max(0, weeks - 1) * CELL_GAP + SIDE_PAD * 2;

    const cellIndexByCoord = new Map();
    const cells = placed.map(({ item, col, row }, idx) => {
      cellIndexByCoord.set(`${col}:${row}`, idx);
      const x = SIDE_PAD + col * (CELL_W + CELL_GAP);
      const y = TOP_OFFSET + row * (cellH + CELL_GAP);
      const secs = Number(item.foreground_seconds) || 0;
      const tier = getHeatTier(secs, safeMaxSeconds, limitSeconds);
      const overLimit =
        isLimitApplicable(item.date, limitSeconds, dailyLimitDays) && secs > limitSeconds;
      const inkVariant = tier >= 3 ? 'light' : tier >= 1 ? 'dark' : 't0';

      return {
        date: item.date,
        x,
        y,
        col,
        row,
        tier,
        dayNum: item.date.slice(8, 10),
        compactDur: showCellDuration ? formatCompactDuration(secs) : '',
        overLimit,
        inkVariant,
        ariaLabel: overLimit
          ? `Ngày ${item.date}: ${formatDuration(secs)}, vượt giới hạn`
          : `Ngày ${item.date}: ${formatDuration(secs)}`,
      };
    });

    return {
      limitSeconds,
      weeks,
      cellH,
      showCellDuration,
      width,
      height,
      activeDays,
      applicableDays,
      overLimitDays,
      peakSeconds,
      peakDate,
      avgSeconds,
      itemsByDate,
      cellIndexByCoord,
      cells,
    };
  }, [data, dailyLimitMinutes, dailyLimitDays]);

  const hasModel = Boolean(model);

  useLayoutEffect(() => {
    if (!hasModel) return undefined;
    const el = frameRef.current;
    if (!el) return undefined;

    const measure = () => {
      const next = Math.round(el.clientWidth || 0);
      setFrameWidth((prev) => (prev === next ? prev : next));
    };

    measure();
    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', measure);
      return () => window.removeEventListener('resize', measure);
    }

    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [hasModel]);

  if (!model) {
    return (
      <div className="kds-empty" role="status">
        <span className="kds-empty__icon" aria-hidden="true">
          <Icon name="clock" size={18} />
        </span>
        <p className="kds-empty__title">Chưa có dữ liệu cho biểu đồ nhiệt theo ngày</p>
      </div>
    );
  }

  const {
    limitSeconds,
    weeks,
    cellH,
    showCellDuration,
    width,
    height,
    activeDays,
    applicableDays,
    overLimitDays,
    peakSeconds,
    peakDate,
    avgSeconds,
    itemsByDate,
    cellIndexByCoord,
    cells,
  } = model;

  const activeItem =
    (hoveredDate ? itemsByDate.get(hoveredDate) : null) ||
    (selectedDate ? itemsByDate.get(selectedDate) : null) ||
    null;

  const activeOverLimit = Boolean(
    activeItem &&
      isLimitApplicable(activeItem.date, limitSeconds, dailyLimitDays) &&
      (Number(activeItem.foreground_seconds) || 0) > limitSeconds
  );

  const rovingDate =
    (focusedDate && itemsByDate.has(focusedDate) ? focusedDate : null) ||
    (selectedDate && itemsByDate.has(selectedDate) ? selectedDate : null) ||
    cells[cells.length - 1]?.date ||
    null;

  const focusCellByIndex = (targetIdx) => {
    const clamped = Math.max(0, Math.min(cells.length - 1, targetIdx));
    const targetDate = cells[clamped]?.date;
    if (!targetDate) return;
    setFocusedDate(targetDate);
    setHoveredDate(targetDate);
    cellRefs.current.get(targetDate)?.focus();
  };

  const findVerticalNeighbor = (col, row, deltaRow) => {
    for (let r = row + deltaRow; r >= 0 && r < weeks; r += deltaRow) {
      const matchIdx = cellIndexByCoord.get(`${col}:${r}`);
      if (matchIdx !== undefined) return matchIdx;
    }
    return -1;
  };

  const needsTouchMinWidth = frameWidth > 0 && frameWidth < MIN_TOUCH_FRAME_PX;

  return (
    <div className="kds-heatmap">
      <div className="kds-heatmap__meta" aria-live="polite">
        {activeItem ? (
          <div className="kds-heatmap__readout">
            <span className="kds-heatmap__date kds-num">{activeItem.date}</span>
            <span className="kds-heatmap__val kds-num">
              {formatDuration(activeItem.foreground_seconds)}
            </span>
            {activeOverLimit && <Badge tone="danger">Vượt hạn</Badge>}
          </div>
        ) : (
          <span className="kds-heatmap__hint">Cường độ theo tổng thời gian từng ngày (T2–CN)</span>
        )}
      </div>

      <div className="kds-heatmap__body">
        <div
          ref={frameRef}
          className="kds-heatmap__frame"
          style={needsTouchMinWidth ? { overflowX: 'auto' } : undefined}
        >
          <svg
            className="kds-heatmap__svg"
            style={
              needsTouchMinWidth
                ? {
                    minWidth: `${MIN_TOUCH_FRAME_PX}px`,
                    maxWidth: 'none',
                  }
                : undefined
            }
            viewBox={`0 0 ${width} ${height}`}
            role="group"
            aria-label="Biểu đồ nhiệt thời gian sử dụng theo ngày"
          >
            {ISO_WEEKDAYS.map((w, colIdx) => (
              <text
                key={w.value}
                x={SIDE_PAD + colIdx * (CELL_W + CELL_GAP) + CELL_W / 2}
                y={15}
                textAnchor="middle"
                aria-hidden="true"
                className="kds-heatmap__dow"
              >
                {w.short}
              </text>
            ))}

            {cells.map((cell, idx) => {
              const isSelected = selectedDate === cell.date;

              return (
                <g
                  key={cell.date}
                  ref={(node) => {
                    if (node) cellRefs.current.set(cell.date, node);
                    else cellRefs.current.delete(cell.date);
                  }}
                  tabIndex={rovingDate === cell.date ? 0 : -1}
                  role="button"
                  aria-pressed={isSelected}
                  aria-label={cell.ariaLabel}
                  className="kds-heatmap__cell-group"
                  onMouseEnter={() => setHoveredDate(cell.date)}
                  onMouseLeave={() => setHoveredDate(null)}
                  onFocus={() => {
                    setFocusedDate(cell.date);
                    setHoveredDate(cell.date);
                  }}
                  onBlur={() => setHoveredDate(null)}
                  onClick={() => {
                    setFocusedDate(cell.date);
                    onSelectDate?.(cell.date);
                  }}
                  onKeyDown={(e) => {
                    if (isActivateKey(e)) {
                      e.preventDefault();
                      onSelectDate?.(cell.date);
                    } else if (e.key === 'ArrowRight') {
                      e.preventDefault();
                      focusCellByIndex(idx + 1);
                    } else if (e.key === 'ArrowLeft') {
                      e.preventDefault();
                      focusCellByIndex(idx - 1);
                    } else if (e.key === 'ArrowDown') {
                      e.preventDefault();
                      const nextIdx = findVerticalNeighbor(cell.col, cell.row, 1);
                      if (nextIdx >= 0) focusCellByIndex(nextIdx);
                    } else if (e.key === 'ArrowUp') {
                      e.preventDefault();
                      const prevIdx = findVerticalNeighbor(cell.col, cell.row, -1);
                      if (prevIdx >= 0) focusCellByIndex(prevIdx);
                    } else if (e.key === 'Home') {
                      e.preventDefault();
                      focusCellByIndex(0);
                    } else if (e.key === 'End') {
                      e.preventDefault();
                      focusCellByIndex(cells.length - 1);
                    }
                  }}
                >
                  <rect
                    x={cell.x - CELL_GAP / 2}
                    y={cell.y - CELL_GAP / 2}
                    width={CELL_W + CELL_GAP}
                    height={cellH + CELL_GAP}
                    fill="transparent"
                  />
                  <rect
                    x={cell.x}
                    y={cell.y}
                    width={CELL_W}
                    height={cellH}
                    rx={10}
                    className={`kds-heatmap__cell kds-heatmap__cell--t${cell.tier} ${isSelected ? 'kds-heatmap__cell--selected' : ''}`}
                  />
                  <text
                    x={cell.x + CELL_W / 2}
                    y={showCellDuration ? cell.y + cellH * 0.44 : cell.y + cellH / 2 + 4}
                    textAnchor="middle"
                    aria-hidden="true"
                    className={`kds-heatmap__day kds-heatmap__day--${cell.inkVariant}`}
                  >
                    {cell.dayNum}
                  </text>
                  {showCellDuration && (
                    <text
                      x={cell.x + CELL_W / 2}
                      y={cell.y + cellH * 0.72}
                      textAnchor="middle"
                      aria-hidden="true"
                      className={`kds-heatmap__dur kds-heatmap__dur--${cell.inkVariant}`}
                    >
                      {cell.compactDur}
                    </text>
                  )}
                  {cell.overLimit && (
                    <circle
                      cx={cell.x + CELL_W - 10}
                      cy={cell.y + 10}
                      r={3.5}
                      aria-hidden="true"
                      className="kds-heatmap__over-dot"
                    />
                  )}
                </g>
              );
            })}
          </svg>
        </div>

        <div
          className={`kds-heatmap__legend ${limitSeconds > 0 ? 'kds-heatmap__legend--split' : ''}`}
          aria-hidden="true"
        >
          {limitSeconds > 0 && (
            <span className="kds-heatmap__legend-key">
              <span className="kds-heatmap__legend-dot" />
              Vượt hạn
            </span>
          )}
          <div className="kds-heatmap__legend-ramp">
            <span>Ít</span>
            {[0, 1, 2, 3, 4].map((t) => (
              <span key={t} className={`kds-heatmap__swatch kds-heatmap__swatch--t${t}`} />
            ))}
            <span>Nhiều</span>
          </div>
        </div>
      </div>

      <div className="kds-heatmap__summary">
        <div className="kds-heatmap__stat">
          <span className="kds-heatmap__stat-label">Ngày hoạt động</span>
          <span className="kds-heatmap__stat-val kds-num">
            {activeDays}/{data.length}
          </span>
        </div>

        {limitSeconds > 0 ? (
          <div className="kds-heatmap__stat">
            <span className="kds-heatmap__stat-label">Vượt giới hạn</span>
            <span
              className={`kds-heatmap__stat-val kds-num ${overLimitDays > 0 ? 'kds-heatmap__stat-val--danger' : ''}`}
            >
              {overLimitDays}/{applicableDays}
            </span>
          </div>
        ) : (
          <div className="kds-heatmap__stat">
            <span className="kds-heatmap__stat-label">Cao nhất</span>
            <span className="kds-heatmap__stat-val kds-num">{formatDuration(peakSeconds)}</span>
            {peakDate && (
              <span className="kds-heatmap__stat-sub kds-num">{formatShortDate(peakDate)}</span>
            )}
          </div>
        )}

        <div className="kds-heatmap__stat">
          <span className="kds-heatmap__stat-label">Trung bình/ngày</span>
          <span className="kds-heatmap__stat-val kds-num">{formatDuration(avgSeconds)}</span>
          <span className="kds-heatmap__stat-sub kds-num">
            Đỉnh {formatCompactDuration(peakSeconds)}
          </span>
        </div>
      </div>
    </div>
  );
}
