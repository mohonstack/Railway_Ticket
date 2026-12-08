/**
 * Data-table shell shared by the admin pages (UI-UX §6.3): columns,
 * loading and empty states live here once instead of in every page.
 *
 * `columns` — `[{ key, label, align?, className?, render?(row, index) }]`
 * `rows` — always an array; `rowKey(row, index)` for stable keys.
 */
export default function Table({
  columns,
  rows,
  rowKey,
  loading = false,
  loadingLabel = "Loading…",
  empty = "Nothing to show yet.",
}) {
  const span = columns.length;
  return (
    <div className="table-wrap">
      <table className="table table-sm">
        <thead>
          <tr>
            {columns.map((col) => (
              <th
                key={col.key}
                className={col.align === "right" ? "text-right" : undefined}
              >
                {col.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {loading ? (
            <tr>
              <td colSpan={span} className="muted text-sm">
                <span
                  className="loading loading-spinner loading-xs mr-2 align-middle"
                  aria-hidden="true"
                />
                {loadingLabel}
              </td>
            </tr>
          ) : rows.length === 0 ? (
            <tr>
              <td colSpan={span} className="muted text-center text-sm">
                {empty}
              </td>
            </tr>
          ) : (
            rows.map((row, index) => (
              <tr key={rowKey ? rowKey(row, index) : index}>
                {columns.map((col) => (
                  <td
                    key={col.key}
                    className={[
                      col.className || "",
                      col.align === "right" ? "text-right" : "",
                    ]
                      .filter(Boolean)
                      .join(" ")}
                  >
                    {col.render ? col.render(row, index) : row[col.key]}
                  </td>
                ))}
              </tr>
            ))
          )}
        </tbody>
      </table>
    </div>
  );
}
