import type { SqlExecuteResult, SqlValue } from "@/api/types";
import { cn } from "@/lib/utils";

function display(value: SqlValue): { text: string; kind: "null" | "bool" | "number" | "json" | "text" } {
  if (value === null) return { text: "NULL", kind: "null" };
  if (typeof value === "boolean") return { text: String(value), kind: "bool" };
  if (typeof value === "number") return { text: String(value), kind: "number" };
  if (typeof value === "object") return { text: JSON.stringify(value), kind: "json" };
  return { text: value, kind: "text" };
}

const NUMERIC_TYPES = /^(smallint|integer|bigint|numeric|real|double precision)/;

/**
 * Result table. Rows carry `data-row-index`; cells carry `data-column`, so a test can read
 * `[data-testid=sql-result-row][data-row-index="0"] [data-column="price"]`.
 */
export function ResultGrid({ result }: { result: SqlExecuteResult }) {
  if (result.columns.length === 0) {
    return (
      <p className="p-4 text-sm text-slate-300" data-testid="sql-result-no-rows">
        {result.message}
      </p>
    );
  }
  return (
    <div className="h-full overflow-auto" data-testid="sql-results-scroll">
      <table className="min-w-full border-separate border-spacing-0 font-mono text-xs" data-testid="sql-results-table">
        <thead className="sticky top-0 z-10 bg-slate-900">
          <tr>
            <th className="w-10 border-r border-b border-slate-800 px-2 py-1.5 text-right font-normal text-slate-500">#</th>
            {result.columns.map((column, index) => (
              <th
                key={`${column.name}-${index}`}
                className="border-r border-b border-slate-800 px-3 py-1.5 text-left font-semibold whitespace-nowrap text-slate-200"
                data-testid="sql-result-column"
                data-column={column.name}
              >
                {column.name}
                <span className="ml-1.5 font-normal text-slate-500">{column.type}</span>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {result.rows.map((row, rowIndex) => (
            <tr key={rowIndex} className="hover:bg-slate-800/50" data-testid="sql-result-row" data-row-index={rowIndex}>
              <td className="border-r border-b border-slate-800/70 px-2 py-1 text-right text-slate-600 tabular-nums">{rowIndex + 1}</td>
              {row.map((value, columnIndex) => {
                const { text, kind } = display(value);
                const column = result.columns[columnIndex];
                return (
                  <td
                    key={columnIndex}
                    title={text.length > 60 ? text : undefined}
                    className={cn(
                      "max-w-xs truncate border-r border-b border-slate-800/70 px-3 py-1 whitespace-nowrap text-slate-200",
                      kind === "null" && "text-slate-500 italic",
                      kind === "bool" && "text-violet-300",
                      (kind === "number" || NUMERIC_TYPES.test(column.type)) && kind !== "null" && "text-right text-amber-200 tabular-nums",
                      kind === "json" && "text-emerald-300",
                    )}
                    data-testid="sql-result-cell"
                    data-column={column.name}
                  >
                    {text}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
      {result.rows.length === 0 && (
        <p className="p-4 text-sm text-slate-400" data-testid="sql-result-empty">
          The query returned no rows.
        </p>
      )}
    </div>
  );
}
