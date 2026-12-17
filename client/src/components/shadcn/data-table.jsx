import { Skeleton } from "./skeleton";
import {
  Table as TableRoot,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "./table";
import { cn } from "@/lib/utils";

/**
 * Data-table shell with the SAME API as the shared DaisyUI `Table`
 * (columns/rows/rowKey/loading/empty — UI-UX §6.3), rendered with
 * shadcn/ui markup so admin pages swap the import only.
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
    <div className="overflow-hidden rounded-xl border bg-card shadow-sm">
      <TableRoot>
        <TableHeader>
          <TableRow>
            {columns.map((col) => (
              <TableHead
                key={col.key}
                className={col.align === "right" ? "text-right" : undefined}
              >
                {col.label}
              </TableHead>
            ))}
          </TableRow>
        </TableHeader>
        <TableBody>
          {loading ? (
            <TableRow>
              <TableCell colSpan={span} className="py-6">
                <div className="flex items-center justify-center gap-2">
                  <Skeleton className="h-4 w-4 rounded-full" />
                  <span className="text-muted-foreground text-sm">
                    {loadingLabel}
                  </span>
                </div>
              </TableCell>
            </TableRow>
          ) : rows.length === 0 ? (
            <TableRow>
              <TableCell
                colSpan={span}
                className="text-muted-foreground py-8 text-center text-sm"
              >
                {empty}
              </TableCell>
            </TableRow>
          ) : (
            rows.map((row, index) => (
              <TableRow key={rowKey ? rowKey(row, index) : index}>
                {columns.map((col) => (
                  <TableCell
                    key={col.key}
                    className={cn(
                      col.className,
                      col.align === "right" && "text-right",
                    )}
                  >
                    {col.render ? col.render(row, index) : row[col.key]}
                  </TableCell>
                ))}
              </TableRow>
            ))
          )}
        </TableBody>
      </TableRoot>
    </div>
  );
}
