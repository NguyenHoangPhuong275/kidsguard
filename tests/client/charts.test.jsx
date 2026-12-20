import { act, fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { AppRanking } from '../../client/src/components/charts/AppRanking.jsx';
import { DailyHeatmap } from '../../client/src/components/charts/DailyHeatmap.jsx';
import { QuotaBullet } from '../../client/src/components/charts/QuotaBullet.jsx';
import { RadialQuotaRing } from '../../client/src/components/charts/RadialQuotaRing.jsx';
import { UsageChart } from '../../client/src/components/charts/UsageChart.jsx';
import { computeQuotaMetrics, WARN_RATIO_THRESHOLD } from '../../client/src/utils/format.js';

describe('SVG Chart components', () => {
  it('UsageChart renders empty state when data has no usage', () => {
    render(<UsageChart data={[{ date: '2026-12-20', foreground_seconds: 0, launch_count: 0 }]} />);
    expect(screen.getByText(/Chưa có dữ liệu sử dụng/i)).toBeInTheDocument();
  });

  it('UsageChart renders accessible group SVG, respects dailyLimitDays, and supports date selection & touch readout', () => {
    const onSelectDate = vi.fn();
    render(
      <UsageChart
        data={[
          { date: '2026-12-19', foreground_seconds: 7200, launch_count: 5 }, // Sat (6)
          { date: '2026-12-20', foreground_seconds: 7200, launch_count: 10 }, // Sun (7)
        ]}
        dailyLimitMinutes={90}
        dailyLimitDays={[7]}
        selectedDate="2026-12-20"
        onSelectDate={onSelectDate}
      />
    );

    const svg = screen.getByRole('group', { name: /Biểu đồ thời gian sử dụng/i });
    expect(svg).toHaveAttribute('viewBox', '0 0 680 248');
    expect(screen.getByText(/Giới hạn 90p/i)).toBeInTheDocument();
    // Touch readout persists selectedDate even without hover
    expect(screen.getByText('10 lượt mở app')).toBeInTheDocument();

    const satBtn = screen.getByRole('button', { name: /2026-12-19/i });
    const sunBtn = screen.getByRole('button', { name: /2026-12-20/i });
    expect(sunBtn).toHaveAttribute('aria-pressed', 'true');

    // Saturday (ISO weekday 6) is NOT in dailyLimitDays=[7], so it must not be marked over-limit
    expect(satBtn.querySelector('.kds-usage-chart__excess')).toBeNull();
    expect(sunBtn.querySelector('.kds-usage-chart__excess')).not.toBeNull();

    fireEvent.focus(satBtn);
    expect(screen.queryByText(/Vượt \+/i)).not.toBeInTheDocument();
    fireEvent.blur(satBtn);
    expect(screen.getByText(/Vượt \+30 phút/i)).toBeInTheDocument();

    fireEvent.click(sunBtn);
    expect(onSelectDate).toHaveBeenCalledWith('2026-12-20');

    // Keyboard Enter and Space activation
    fireEvent.keyDown(satBtn, { key: 'Enter' });
    expect(onSelectDate).toHaveBeenCalledWith('2026-12-19');
    fireEvent.keyDown(sunBtn, { key: ' ' });
    expect(onSelectDate).toHaveBeenCalledTimes(3);
    expect(onSelectDate).toHaveBeenLastCalledWith('2026-12-20');
  });

  it('UsageChart supports arrow-key, Home, and End roving tabindex navigation', () => {
    render(
      <UsageChart
        data={[
          { date: '2026-12-18', foreground_seconds: 1800, launch_count: 2 },
          { date: '2026-12-19', foreground_seconds: 3600, launch_count: 4 },
          { date: '2026-12-20', foreground_seconds: 5400, launch_count: 6 },
        ]}
        selectedDate="2026-12-19"
      />
    );

    const b0 = screen.getByRole('button', { name: /2026-12-18/i });
    const b1 = screen.getByRole('button', { name: /2026-12-19/i });
    const b2 = screen.getByRole('button', { name: /2026-12-20/i });

    expect(b0).toHaveAttribute('tabindex', '-1');
    expect(b1).toHaveAttribute('tabindex', '0');
    expect(b2).toHaveAttribute('tabindex', '-1');

    act(() => {
      b1.focus();
    });
    fireEvent.keyDown(b1, { key: 'ArrowRight' });
    expect(document.activeElement).toBe(b2);
    expect(b2).toHaveAttribute('tabindex', '0');
    expect(screen.getByText('6 lượt mở app')).toBeInTheDocument();

    fireEvent.keyDown(b2, { key: 'Home' });
    expect(document.activeElement).toBe(b0);
    expect(b0).toHaveAttribute('tabindex', '0');
    expect(screen.getByText('2 lượt mở app')).toBeInTheDocument();

    fireEvent.keyDown(b0, { key: 'End' });
    expect(document.activeElement).toBe(b2);
    expect(b2).toHaveAttribute('tabindex', '0');

    fireEvent.keyDown(b2, { key: 'ArrowLeft' });
    expect(document.activeElement).toBe(b1);
    expect(b1).toHaveAttribute('tabindex', '0');
  });

  it('AppRanking renders empty state and populated horizontal bars with hover & click tooltip', () => {
    const { rerender } = render(<AppRanking apps={[]} />);
    expect(screen.getByText(/Chưa có dữ liệu ứng dụng/i)).toBeInTheDocument();

    rerender(
      <AppRanking
        apps={[
          {
            package_name: 'com.google.android.youtube',
            app_name: 'YouTube',
            foreground_seconds: 3300,
            launch_count: 7,
            is_watched: false,
            limit_minutes: 45,
          },
          {
            package_name: 'com.zhiliaoapp.musically',
            app_name: 'TikTok',
            foreground_seconds: 900,
            launch_count: 3,
            is_watched: true,
            limit_minutes: null,
          },
        ]}
      />
    );

    expect(screen.getByRole('group', { name: /Xếp hạng ứng dụng/i })).toBeInTheDocument();
    const ytBtn = screen.getByRole('button', { name: /YouTube/i });
    fireEvent.click(ytBtn);
    expect(screen.getByText('com.google.android.youtube')).toBeInTheDocument();
    expect(screen.getByText('7 lượt mở')).toBeInTheDocument();
  });

  it('DailyHeatmap renders empty state and ISO weekday calendar grid with gap alignment', () => {
    const { rerender } = render(<DailyHeatmap data={[]} />);
    expect(screen.getByText(/Chưa có dữ liệu cho biểu đồ nhiệt/i)).toBeInTheDocument();

    const onSelectDate = vi.fn();
    rerender(
      <DailyHeatmap
        data={[
          { date: '2026-12-18', foreground_seconds: 1800 }, // Friday
          { date: '2026-12-20', foreground_seconds: 5400 }, // Sunday (gap on Sat 19)
        ]}
        selectedDate="2026-12-20"
        onSelectDate={onSelectDate}
      />
    );

    expect(screen.getByRole('group', { name: /Biểu đồ nhiệt thời gian sử dụng/i })).toBeInTheDocument();
    expect(screen.getByText('T2')).toBeInTheDocument();
    expect(screen.getByText('CN')).toBeInTheDocument();

    const friCell = screen.getByRole('button', { name: /2026-12-18/i });
    const sunCell = screen.getByRole('button', { name: /2026-12-20/i });
    expect(sunCell).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(sunCell);
    expect(onSelectDate).toHaveBeenCalledWith('2026-12-20');

    // Keyboard Enter and Space activation
    fireEvent.keyDown(friCell, { key: 'Enter' });
    expect(onSelectDate).toHaveBeenCalledWith('2026-12-18');
    fireEvent.keyDown(sunCell, { key: ' ' });
    expect(onSelectDate).toHaveBeenCalledTimes(3);
    expect(onSelectDate).toHaveBeenLastCalledWith('2026-12-20');

    // Respects dailyLimitDays: Saturday (6) is not marked over-limit when dailyLimitDays=[7]
    rerender(
      <DailyHeatmap
        data={[
          { date: '2026-12-19', foreground_seconds: 7200 }, // Sat (6)
          { date: '2026-12-20', foreground_seconds: 7200 }, // Sun (7)
        ]}
        dailyLimitMinutes={90}
        dailyLimitDays={[7]}
        selectedDate="2026-12-20"
        onSelectDate={onSelectDate}
      />
    );
    const satCell = screen.getByRole('button', { name: /2026-12-19/i });
    const sunLimitCell = screen.getByRole('button', { name: /2026-12-20/i });
    expect(satCell.querySelector('.kds-heatmap__over-dot')).toBeNull();
    expect(sunLimitCell.querySelector('.kds-heatmap__over-dot')).not.toBeNull();
  });

  it('DailyHeatmap supports ArrowLeft/Right/Up/Down, Home, and End roving tabindex across weeks', () => {
    const days = Array.from({ length: 10 }, (_, idx) => ({
      date: `2026-12-${String(7 + idx).padStart(2, '0')}`, // Mon Dec 7 -> Wed Dec 16
      foreground_seconds: (idx + 1) * 600,
    }));

    render(<DailyHeatmap data={days} selectedDate="2026-12-08" />);

    const cell0 = screen.getByRole('button', { name: /2026-12-07/i });
    const cell1 = screen.getByRole('button', { name: /2026-12-08/i });
    const cell2 = screen.getByRole('button', { name: /2026-12-09/i });
    const cell8 = screen.getByRole('button', { name: /2026-12-15/i }); // idx 1 + 7 = 8
    const cell9 = screen.getByRole('button', { name: /2026-12-16/i });

    expect(cell1).toHaveAttribute('tabindex', '0');
    expect(cell0).toHaveAttribute('tabindex', '-1');

    act(() => {
      cell1.focus();
    });
    fireEvent.keyDown(cell1, { key: 'ArrowDown' });
    expect(document.activeElement).toBe(cell8);
    expect(cell8).toHaveAttribute('tabindex', '0');

    fireEvent.keyDown(cell8, { key: 'ArrowUp' });
    expect(document.activeElement).toBe(cell1);

    fireEvent.keyDown(cell1, { key: 'ArrowRight' });
    expect(document.activeElement).toBe(cell2);

    fireEvent.keyDown(cell2, { key: 'ArrowLeft' });
    expect(document.activeElement).toBe(cell1);

    fireEvent.keyDown(cell1, { key: 'End' });
    expect(document.activeElement).toBe(cell9);

    fireEvent.keyDown(cell9, { key: 'Home' });
    expect(document.activeElement).toBe(cell0);
  });

  it('DailyHeatmap resolves ArrowDown and ArrowUp by (col, row ± 1) across date gaps and enriches SR labels', () => {
    const sparseDays = [
      { date: '2026-12-07', foreground_seconds: 1800 }, // Mon (col 0, row 0)
      { date: '2026-12-09', foreground_seconds: 7200 }, // Wed (col 2, row 0) - over limit
      { date: '2026-12-11', foreground_seconds: 1200 }, // Fri (col 4, row 0)
      { date: '2026-12-14', foreground_seconds: 2400 }, // Mon (col 0, row 1)
      { date: '2026-12-15', foreground_seconds: 1800 }, // Tue (col 1, row 1)
      { date: '2026-12-18', foreground_seconds: 3000 }, // Fri (col 4, row 1) — Wed 16 is missing
      { date: '2026-12-23', foreground_seconds: 3600 }, // Wed (col 2, row 2)
    ];

    const { container } = render(
      <DailyHeatmap
        data={sparseDays}
        dailyLimitMinutes={90}
        dailyLimitDays={[1, 2, 3, 4, 5, 6, 7]}
        selectedDate="2026-12-07"
      />
    );

    const monRow0 = screen.getByRole('button', { name: /2026-12-07/i });
    const wedRow0 = screen.getByRole('button', { name: /2026-12-09.*vượt giới hạn/i });
    const monRow1 = screen.getByRole('button', { name: /2026-12-14/i });
    const wedRow2 = screen.getByRole('button', { name: /2026-12-23/i });

    // Decorative SVG day/weekday labels are hidden from screen readers
    const decorativeTexts = container.querySelectorAll('.kds-heatmap__svg text');
    expect(decorativeTexts.length).toBeGreaterThan(0);
    for (const txt of decorativeTexts) {
      expect(txt).toHaveAttribute('aria-hidden', 'true');
    }

    // Mon row 0 -> ArrowDown -> Mon row 1 (same col 0, even though array delta is 3 not 7)
    act(() => {
      monRow0.focus();
    });
    fireEvent.keyDown(monRow0, { key: 'ArrowDown' });
    expect(document.activeElement).toBe(monRow1);

    // Wed row 0 -> ArrowDown skips missing Wed row 1 -> lands on Wed row 2 (col 2)
    act(() => {
      wedRow0.focus();
    });
    fireEvent.keyDown(wedRow0, { key: 'ArrowDown' });
    expect(document.activeElement).toBe(wedRow2);

    // Wed row 2 -> ArrowUp returns directly to Wed row 0
    fireEvent.keyDown(wedRow2, { key: 'ArrowUp' });
    expect(document.activeElement).toBe(wedRow0);
  });
});

describe('Quota metrics, RadialQuotaRing, and QuotaBullet boundaries', () => {
  it('computeQuotaMetrics enforces 0.85 warn threshold without 0.846 rounding drift', () => {
    expect(WARN_RATIO_THRESHOLD).toBe(0.85);

    // 0.846 rounds to 85%, yet ratio < 0.85 -> MUST NOT be warn
    const belowWarn = computeQuotaMetrics(5076, 100);
    expect(belowWarn.hasLimit).toBe(true);
    expect(belowWarn.ratio).toBeCloseTo(0.846, 5);
    expect(belowWarn.percent).toBe(85);
    expect(belowWarn.isWarn).toBe(false);
    expect(belowWarn.isOver).toBe(false);
    expect(belowWarn.tone).toBe('ok');
    expect(belowWarn.excessSeconds).toBe(0);
    expect(belowWarn.remainingSeconds).toBe(924);

    // Exactly 0.85 -> warn
    const atWarn = computeQuotaMetrics(5100, 100);
    expect(atWarn.percent).toBe(85);
    expect(atWarn.isWarn).toBe(true);
    expect(atWarn.isOver).toBe(false);
    expect(atWarn.tone).toBe('warn');

    // Exactly 1.0 -> still warn (not over limit)
    const atExactLimit = computeQuotaMetrics(6000, 100);
    expect(atExactLimit.percent).toBe(100);
    expect(atExactLimit.isWarn).toBe(true);
    expect(atExactLimit.isOver).toBe(false);
    expect(atExactLimit.tone).toBe('warn');
    expect(atExactLimit.remainingSeconds).toBe(0);

    // Over 1.0 -> danger
    const overLimit = computeQuotaMetrics(6600, 100);
    expect(overLimit.percent).toBe(110);
    expect(overLimit.isOver).toBe(true);
    expect(overLimit.isWarn).toBe(false);
    expect(overLimit.excessSeconds).toBe(600);
    expect(overLimit.remainingSeconds).toBe(0);
    expect(overLimit.tone).toBe('danger');

    // Unlimited -> neutral
    const unlimited = computeQuotaMetrics(3600, null);
    expect(unlimited).toMatchObject({
      hasLimit: false,
      limitSeconds: 0,
      ratio: 0,
      percent: 0,
      isOver: false,
      isWarn: false,
      excessSeconds: 0,
      remainingSeconds: 0,
      tone: 'neutral',
    });
  });

  it('RadialQuotaRing respects explicit warn={false} at 85% rounded (0.846 boundary) and renders states cleanly', () => {
    const { container, rerender } = render(
      <RadialQuotaRing percent={85} hasLimit warn={false} overLimit={false} />
    );
    expect(container.querySelector('.kds-ring')).not.toHaveClass('kds-ring--warn');
    expect(container.querySelector('.kds-ring')).not.toHaveClass('kds-ring--danger');
    expect(screen.getByText('85%')).toBeInTheDocument();

    // When warn prop is omitted, >= 85% defaults to warn
    rerender(<RadialQuotaRing percent={85} hasLimit />);
    expect(container.querySelector('.kds-ring')).toHaveClass('kds-ring--warn');

    // Over-limit renders danger
    rerender(<RadialQuotaRing percent={115} hasLimit overLimit warn={false} />);
    expect(container.querySelector('.kds-ring')).toHaveClass('kds-ring--danger');

    // No limit renders dash
    rerender(<RadialQuotaRing percent={0} hasLimit={false} />);
    expect(screen.getByText('—')).toBeInTheDocument();
  });

  it('QuotaBullet distinguishes 0.846 (ok), 0.85 (warn), 1.0 (warn), >1.0 (danger), and unlimited', () => {
    const { container, rerender } = render(<QuotaBullet usedSeconds={5076} limitMinutes={100} />);
    expect(container.querySelector('.kds-bullet__fill--base')).toBeInTheDocument();
    expect(container.querySelector('.kds-bullet__fill--warn')).toBeNull();
    expect(container.querySelector('.kds-bullet__fill--excess')).toBeNull();
    expect(screen.getByText(/Hạn 1g 40p/i)).toBeInTheDocument();

    rerender(<QuotaBullet usedSeconds={5100} limitMinutes={100} />);
    expect(container.querySelector('.kds-bullet__fill--warn')).toBeInTheDocument();

    rerender(<QuotaBullet usedSeconds={6000} limitMinutes={100} />);
    expect(container.querySelector('.kds-bullet__fill--warn')).toBeInTheDocument();
    expect(container.querySelector('.kds-bullet__fill--excess')).toBeNull();

    rerender(<QuotaBullet usedSeconds={6600} limitMinutes={100} />);
    expect(container.querySelector('.kds-bullet__fill--excess')).toBeInTheDocument();
    expect(screen.getByRole('progressbar')).toHaveAttribute(
      'aria-valuetext',
      expect.stringContaining('(110%)')
    );

    rerender(<QuotaBullet usedSeconds={1800} limitMinutes={null} />);
    expect(screen.getByText(/Chưa đặt giới hạn ngày/i)).toBeInTheDocument();
  });
});
