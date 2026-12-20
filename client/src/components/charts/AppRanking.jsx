import { useMemo, useState } from 'react';
import '../../styles/components/app-ranking.css';
import { formatDuration } from '../../utils/format.js';
import { getMonogram } from '../ui/Avatar.jsx';
import { Badge } from '../ui/Badge.jsx';
import { Icon } from '../ui/Icon.jsx';

const BAR_VIEW_W = 100;
const BAR_H = 7;
const SEAM_GAP = 0.6;

function getAppStatusTag(app, isOverAppLimit) {
  if (app.is_watched) {
    return { label: 'Cần cảnh báo', tone: 'danger' };
  }
  if (isOverAppLimit) {
    return { label: `Vượt ${app.limit_minutes}p`, tone: 'warn' };
  }
  if (app.limit_minutes) {
    return { label: `Hạn ${app.limit_minutes}p`, tone: 'neutral' };
  }
  return null;
}

export function AppRanking({ apps = [], totalSeconds = null }) {
  const [hoveredPkg, setHoveredPkg] = useState(null);
  const [selectedPkg, setSelectedPkg] = useState(null);

  const model = useMemo(() => {
    if (!Array.isArray(apps) || apps.length === 0) return null;

    let maxSeconds = 1;
    let fallbackTotal = 0;
    for (let i = 0; i < apps.length; i += 1) {
      const secs = Number(apps[i].foreground_seconds) || 0;
      if (secs > maxSeconds) maxSeconds = secs;
      fallbackTotal += secs;
    }

    const denomSeconds =
      totalSeconds && Number(totalSeconds) > 0 ? Number(totalSeconds) : fallbackTotal;

    const appsMap = new Map();
    const rows = apps.map((app) => {
      appsMap.set(app.package_name, app);
      const secs = Number(app.foreground_seconds) || 0;
      const barW = secs > 0 ? Math.max(1.5, (secs / maxSeconds) * BAR_VIEW_W) : 0;
      const label = String(app.app_name || app.package_name || '');
      const monogram = getMonogram(label);
      const limitSecs = app.limit_minutes ? Number(app.limit_minutes) * 60 : 0;
      const isOverAppLimit = Boolean(limitSecs > 0 && secs > limitSecs);
      const tag = getAppStatusTag(app, isOverAppLimit);
      const durationLabel = formatDuration(secs);

      const sharePct =
        app.share_percent !== null && app.share_percent !== undefined
          ? Math.round(Number(app.share_percent))
          : denomSeconds > 0
            ? Math.round((secs / denomSeconds) * 100)
            : 0;

      const splitAtLimit = !app.is_watched && isOverAppLimit && barW > 0;
      const limitW = splitAtLimit
        ? Math.min(barW, Math.max(1.5, (limitSecs / maxSeconds) * BAR_VIEW_W))
        : 0;
      const excessX = limitW + SEAM_GAP;
      const maxExcessAvail = Math.max(0, BAR_VIEW_W - limitW - SEAM_GAP);
      const excessW =
        splitAtLimit && maxExcessAvail >= 0.8
          ? Math.min(maxExcessAvail, Math.max(0.8, barW - limitW - SEAM_GAP))
          : 0;

      return {
        app,
        pkg: app.package_name,
        label,
        monogram,
        durationLabel,
        ariaLabel: `${label}: ${durationLabel}, ${app.launch_count} lượt mở`,
        tag,
        sharePct,
        barW,
        splitAtLimit,
        limitW,
        excessX,
        excessW,
      };
    });

    return { appsMap, rows };
  }, [apps, totalSeconds]);

  if (!model) {
    return (
      <div className="kds-empty" role="status">
        <span className="kds-empty__icon" aria-hidden="true">
          <Icon name="smartphone" size={18} />
        </span>
        <p className="kds-empty__title">Chưa có dữ liệu ứng dụng</p>
      </div>
    );
  }

  const effectiveSelectedPkg = selectedPkg && model.appsMap.has(selectedPkg) ? selectedPkg : null;
  const effectiveHoveredPkg = hoveredPkg && model.appsMap.has(hoveredPkg) ? hoveredPkg : null;
  const effectivePkg = effectiveHoveredPkg || effectiveSelectedPkg;
  const activeApp = effectivePkg ? model.appsMap.get(effectivePkg) : null;

  return (
    <div className="kds-app-ranking">
      <div className="kds-app-ranking__tooltip" aria-live="polite">
        {activeApp ? (
          <>
            <span className="kds-app-ranking__tip-name">
              {activeApp.app_name || activeApp.package_name}
            </span>
            <span className="kds-app-ranking__tip-pkg kds-mono">{activeApp.package_name}</span>
            <span>{activeApp.launch_count} lượt mở</span>
          </>
        ) : (
          <span className="kds-app-ranking__tip-muted">
            Di chuột hoặc chạm vào một ứng dụng để xem tên gói và lượt mở
          </span>
        )}
      </div>

      <div
        className="kds-app-ranking__list"
        role="group"
        aria-label="Xếp hạng ứng dụng sử dụng nhiều nhất"
      >
        {model.rows.map((row) => {
          const isSelected = effectiveSelectedPkg === row.pkg;
          const isActive = effectivePkg === row.pkg;

          return (
            <button
              key={row.pkg}
              type="button"
              aria-pressed={isSelected}
              aria-label={row.ariaLabel}
              className={`kds-app-ranking__row ${isActive ? 'kds-app-ranking__row--active' : ''}`}
              onMouseEnter={() => setHoveredPkg(row.pkg)}
              onMouseLeave={() => setHoveredPkg(null)}
              onFocus={() => setHoveredPkg(row.pkg)}
              onBlur={() => setHoveredPkg(null)}
              onClick={() => setSelectedPkg((prev) => (prev === row.pkg ? null : row.pkg))}
            >
              <span className="kds-app-ranking__tile" aria-hidden="true">
                {row.monogram}
              </span>

              <span className="kds-app-ranking__main">
                <span className="kds-app-ranking__head">
                  <span className="kds-app-ranking__id">
                    <span className="kds-app-ranking__name">{row.label}</span>
                    {row.tag && (
                      <Badge tone={row.tag.tone} className="kds-app-ranking__badge">
                        {row.tag.label}
                      </Badge>
                    )}
                  </span>

                  <span className="kds-app-ranking__metrics">
                    <span className="kds-app-ranking__share kds-mono">{row.sharePct}%</span>
                    <span className="kds-app-ranking__val kds-num">{row.durationLabel}</span>
                  </span>
                </span>

                <svg
                  className="kds-app-ranking__bar-svg"
                  viewBox={`0 0 ${BAR_VIEW_W} ${BAR_H}`}
                  height={BAR_H}
                  preserveAspectRatio="none"
                  aria-hidden="true"
                >
                  <rect
                    x={0}
                    y={0}
                    width={BAR_VIEW_W}
                    height={BAR_H}
                    className="kds-app-ranking__track"
                  />
                  {row.barW > 0 && !row.splitAtLimit && (
                    <rect
                      x={0}
                      y={0}
                      width={row.barW}
                      height={BAR_H}
                      className={
                        row.app.is_watched
                          ? 'kds-app-ranking__bar kds-app-ranking__bar--excess'
                          : 'kds-app-ranking__bar'
                      }
                    />
                  )}
                  {row.splitAtLimit && (
                    <>
                      <rect
                        x={0}
                        y={0}
                        width={row.limitW}
                        height={BAR_H}
                        className="kds-app-ranking__bar"
                      />
                      {row.excessW > 0 && (
                        <rect
                          x={row.excessX}
                          y={0}
                          width={row.excessW}
                          height={BAR_H}
                          className="kds-app-ranking__bar kds-app-ranking__bar--limit"
                        />
                      )}
                    </>
                  )}
                </svg>
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
