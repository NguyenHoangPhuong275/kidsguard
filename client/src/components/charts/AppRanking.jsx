import { useMemo, useState } from 'react';
import '../../styles/components/app-ranking.css';
import { formatDuration } from '../../utils/format.js';
import { Avatar } from '../ui/Avatar.jsx';
import { Badge } from '../ui/Badge.jsx';
import { Icon } from '../ui/Icon.jsx';

function getAppStatusTag(app, isOverAppLimit) {
  if (app.is_watched) {
    return { label: 'Cần cảnh báo', tone: 'danger' };
  }
  if (isOverAppLimit) {
    return { label: `Vượt ${app.limit_minutes}p`, tone: 'danger' };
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
      const barPct = secs > 0 ? Math.max(2, (secs / maxSeconds) * 100) : 0;
      const label = String(app.app_name || app.package_name || '');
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

      const splitAtLimit = !app.is_watched && isOverAppLimit && barPct > 0;
      const limitPct = splitAtLimit
        ? Math.min(barPct, Math.max(2, (limitSecs / maxSeconds) * 100))
        : 0;
      const excessPct = splitAtLimit ? Math.max(1, barPct - limitPct) : 0;

      return {
        app,
        pkg: app.package_name,
        label,
        durationLabel,
        ariaLabel: `${label}: ${durationLabel}, ${app.launch_count} lượt mở`,
        tag,
        sharePct,
        barPct,
        splitAtLimit,
        limitPct,
        excessPct,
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
            <span
              className="kds-app-ranking__tip-pkg kds-mono"
              title={activeApp.package_name}
            >
              {activeApp.package_name}
            </span>
            <span className="kds-app-ranking__tip-launches kds-num">
              {activeApp.launch_count} lượt mở
            </span>
          </>
        ) : (
          <span className="kds-app-ranking__tip-muted">
            Chọn ứng dụng để xem mã gói và lượt mở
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
              onClick={() => {
                setSelectedPkg((prev) => {
                  if (prev === row.pkg) {
                    setHoveredPkg(null);
                    return null;
                  }
                  return row.pkg;
                });
              }}
            >
              <span className="kds-app-ranking__avatar-wrap" aria-hidden="true">
                <Avatar name={row.label} seed={row.pkg} size="sm" />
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
                    <span className="kds-app-ranking__share kds-num">{row.sharePct}%</span>
                    <span className="kds-app-ranking__val kds-num">{row.durationLabel}</span>
                  </span>
                </span>

                <span className="kds-app-ranking__track" aria-hidden="true">
                  {row.barPct > 0 && !row.splitAtLimit && (
                    <span
                      className={
                        row.app.is_watched
                          ? 'kds-app-ranking__bar kds-app-ranking__bar--excess'
                          : 'kds-app-ranking__bar'
                      }
                      style={{ width: `${row.barPct.toFixed(2)}%` }}
                    />
                  )}
                  {row.splitAtLimit && (
                    <>
                      <span
                        className="kds-app-ranking__bar kds-app-ranking__bar--split-left"
                        style={{ width: `${row.limitPct.toFixed(2)}%` }}
                      />
                      <span
                        className="kds-app-ranking__bar kds-app-ranking__bar--limit"
                        style={{
                          left: `calc(${row.limitPct.toFixed(2)}% + 2px)`,
                          width: `max(4px, calc(${row.excessPct.toFixed(2)}% - 2px))`,
                        }}
                      />
                    </>
                  )}
                </span>
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
