/**
 * What a table exports as CSV (react-csv): one header per column that is shown, and for a column read by a
 * function (`accessor: row => …`) its value under the column's id. react-csv reads a header's key as a path in
 * each row, so a function there stops the page; the value the table shows is exported instead.
 */
export function csvHeadersOf(columns, hiddenColumns = []) {
  return columns
    .filter((col) => col.accessor && !hiddenColumns.includes(typeof col.accessor === 'function' ? col.id : col.accessor))
    .map((col) => {
      const key = typeof col.accessor === 'function' ? col.id : col.accessor;
      return { label: typeof col.Header === 'string' ? col.Header : key, key };
    })
    .filter(({ key }) => typeof key === 'string' && key.length > 0);
}

export function csvRowsOf(columns, rows) {
  const computed = columns.filter((col) => typeof col.accessor === 'function' && col.id);
  if (computed.length === 0) return rows;
  return rows.map((row) => ({ ...row, ...Object.fromEntries(computed.map((col) => [col.id, col.accessor(row)])) }));
}
