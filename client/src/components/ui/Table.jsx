import '../../styles/components/table.css';

export function Table({
  columns,
  rows,
  rowKey,
  emptyMessage = 'Không có dữ liệu.',
  ariaLabel = 'Bảng dữ liệu',
}) {
  if (!rows || rows.length === 0) {
    return (
      <div className="kds-empty">
        <p className="kds-empty__title">{emptyMessage}</p>
      </div>
    );
  }

  return (
    <div className="kds-table-wrap" role="region" aria-label={ariaLabel} tabIndex={0}>
      <table className="kds-table">
        <thead>
          <tr>
            {columns.map((col) => {
              const thClass = [col.align === 'right' ? 'kds-table__right' : '', col.className || '']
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
  );
}
