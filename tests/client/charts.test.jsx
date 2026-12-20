import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { AppRanking } from '../../client/src/components/charts/AppRanking.jsx';
import { DailyHeatmap } from '../../client/src/components/charts/DailyHeatmap.jsx';
import { UsageChart } from '../../client/src/components/charts/UsageChart.jsx';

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
});
