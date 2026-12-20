import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import '../../styles/components/table.css';

export function Table({
  columns,
  rows,
  rowKey,
  emptyMessage = 'Không có dữ liệu.',
  ariaLabel = 'Bảng dữ liệu',
}) {
  const wrapRef = useRef(null);
  const [scrollState, setScrollState] = useState({
    canScroll: false,
    shadowLeft: false,
    shadowRight: false,
  });

  const hasRows = Boolean(rows && rows.length > 0);
  const rowsLength = hasRows ? rows.length : 0;
  const colsLength = Array.isArray(columns) ? columns.length : 0;

  const syncScrollState = useCallback(() => {
    const el = wrapRef.current;
    if (!el) return;
    const maxScroll = el.scrollWidth - el.clientWidth;
    const canScroll = maxScroll > 1;
    const shadowLeft = canScroll && el.scrollLeft > 2;
    const shadowRight = canScroll && el.scrollLeft < maxScroll - 2;
    setScrollState((prev) =>
      prev.canScroll === canScroll &&
      prev.shadowLeft === shadowLeft &&
      prev.shadowRight === shadowRight
        ? prev
        : { canScroll, shadowLeft, shadowRight }
    );
  }, []);

  useLayoutEffect(() => {
    if (!hasRows) return undefined;
    const el = wrapRef.current;
    if (!el) return undefined;

    syncScrollState();

    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', syncScrollState);
      return () => window.removeEventListener('resize', syncScrollState);
    }

    const observer = new ResizeObserver(syncScrollState);
    observer.observe(el);
    if (el.firstElementChild) {
      observer.observe(el.firstElementChild);
    }
    return () => observer.disconnect();
  }, [hasRows, rowsLength, colsLength, syncScrollState]);

  if (!hasRows) {
    return (
      <div className="kds-empty">
        <p className="kds-empty__title">{emptyMessage}</p>
      </div>
    );
  }

  const wrapClasses = [
    'kds-table-wrap',
    scrollState.shadowLeft ? 'kds-table-wrap--shadow-left' : '',
    scrollState.shadowRight ? 'kds-table-wrap--shadow-right' : '',
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <>
      <div className="kds-table-wrap-outer">
        <div
          ref={wrapRef}
          className={wrapClasses}
          role="region"
          aria-label={ariaLabel}
          tabIndex={scrollState.canScroll ? 0 : undefined}
          onScroll={syncScrollState}
        >
          <table className="kds-table" aria-label={ariaLabel}>
            <thead>
              <tr>
                {columns.map((col) => {
                  const thClass = [
                    col.align === 'right' ? 'kds-table__right' : '',
                    col.className || '',
                  ]
                    .filter(Boolean)
                    .join(' ');
                  return (
                    <th key={col.key} scope="col" className={thClass || undefined}>
                      {col.label}
                    </th>
                  );
                })}
              </tr>
            </thead>
            <tbody>
              {rows.map((row, idx) => (
                <tr key={rowKey ? rowKey(row) : idx}>
                  {columns.map((col) => {
                    const tdClass = [
                      col.align === 'right' ? 'kds-table__right' : '',
                      col.mono ? 'kds-mono' : '',
                      col.num ? 'kds-num' : '',
                      col.className || '',
                    ]
                      .filter(Boolean)
                      .join(' ');
                    return (
                      <td key={col.key} className={tdClass || undefined}>
                        {col.render ? col.render(row) : row[col.key]}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
      {scrollState.canScroll && (
        <p className="kds-table-scroll-hint" aria-hidden="true">
          Vuốt ngang để xem thêm cột
        </p>
      )}
    </>
  );
}
