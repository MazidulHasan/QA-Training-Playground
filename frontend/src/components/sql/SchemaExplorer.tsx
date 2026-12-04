import { ChevronRight, Info, KeyRound, Link2, Lock, Play, Search, Table2 } from "lucide-react";
import { useMemo, useState } from "react";

import type { SqlSchema, SqlTableInfo } from "@/api/types";
import { cn } from "@/lib/utils";

interface SchemaExplorerProps {
  schema: SqlSchema;
  selectedTable: string | null;
  onPreview: (table: string) => void;
  onShowStructure: (table: string) => void;
}

/** Database explorer: tables with row counts, expandable to their columns and types. */
export function SchemaExplorer({ schema, selectedTable, onPreview, onShowStructure }: SchemaExplorerProps) {
  const [filter, setFilter] = useState("");
  const [open, setOpen] = useState<Set<string>>(new Set());

  const tables = useMemo(() => {
    const q = filter.trim().toLowerCase();
    if (!q) return schema.tables;
    return schema.tables.filter((t) => t.name.includes(q) || t.columns.some((c) => c.name.includes(q)));
  }, [filter, schema.tables]);

  function toggle(name: string) {
    setOpen((current) => {
      const next = new Set(current);
      if (next.has(name)) next.delete(name);
      else next.add(name);
      return next;
    });
  }

  return (
    <div className="flex h-full min-h-0 flex-col" data-testid="sql-explorer">
      <div className="relative px-3 pt-3 pb-2">
        <Search className="pointer-events-none absolute top-1/2 left-5.5 size-3.5 -translate-y-1/4 text-slate-500" aria-hidden />
        <input
          type="search"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
          placeholder="Filter tables and columns"
          aria-label="Filter tables and columns"
          className="h-8 w-full rounded-md border border-slate-700 bg-slate-950 pr-2 pl-7.5 text-xs text-slate-200 placeholder:text-slate-500 focus-visible:border-sky-500 focus-visible:outline-none"
          data-testid="sql-explorer-filter"
        />
      </div>
      <ul className="min-h-0 flex-1 overflow-y-auto px-1.5 pb-3 text-sm" aria-label="Tables" data-testid="sql-explorer-tables">
        {tables.map((table) => (
          <TableNode
            key={table.name}
            table={table}
            expanded={open.has(table.name) || Boolean(filter.trim())}
            selected={selectedTable === table.name}
            onToggle={() => toggle(table.name)}
            onPreview={() => onPreview(table.name)}
            onShowStructure={() => onShowStructure(table.name)}
          />
        ))}
        {tables.length === 0 && (
          <li className="px-3 py-6 text-center text-xs text-slate-500" data-testid="sql-explorer-empty">
            No table or column matches “{filter}”.
          </li>
        )}
      </ul>
    </div>
  );
}

function TableNode({
  table,
  expanded,
  selected,
  onToggle,
  onPreview,
  onShowStructure,
}: {
  table: SqlTableInfo;
  expanded: boolean;
  selected: boolean;
  onToggle: () => void;
  onPreview: () => void;
  onShowStructure: () => void;
}) {
  return (
    <li data-testid={`sql-table-${table.name}`} data-row-count={table.row_count} data-read-only={table.read_only}>
      <div
        className={cn(
          "group flex items-center gap-1 rounded-md pr-1 text-slate-200 hover:bg-slate-800/70",
          selected && "bg-slate-800",
        )}
      >
        <button
          type="button"
          onClick={onToggle}
          aria-expanded={expanded}
          className="flex min-w-0 flex-1 cursor-pointer items-center gap-1.5 py-1.5 pl-1.5 text-left"
          title={table.comment ?? undefined}
          data-testid={`sql-table-${table.name}-toggle`}
        >
          <ChevronRight className={cn("size-3.5 shrink-0 text-slate-500 transition-transform", expanded && "rotate-90")} aria-hidden />
          <Table2 className="size-3.5 shrink-0 text-sky-400" aria-hidden />
          <span className="truncate">{table.name}</span>
          {table.read_only && <Lock className="size-3 shrink-0 text-amber-400" aria-label="Read-only" />}
          <span className="ml-auto pl-1 text-[11px] text-slate-500 tabular-nums" data-testid={`sql-table-${table.name}-count`}>
            {table.row_count}
          </span>
        </button>
        <button
          type="button"
          onClick={onPreview}
          className="cursor-pointer rounded p-1 text-slate-500 opacity-60 group-hover:opacity-100 hover:bg-slate-700 hover:text-emerald-400"
          aria-label={`Preview rows of ${table.name}`}
          title="SELECT * … LIMIT 50"
          data-testid={`sql-table-${table.name}-preview`}
        >
          <Play className="size-3.5" />
        </button>
        <button
          type="button"
          onClick={onShowStructure}
          className="cursor-pointer rounded p-1 text-slate-500 opacity-60 group-hover:opacity-100 hover:bg-slate-700 hover:text-sky-400"
          aria-label={`Structure of ${table.name}`}
          title="Structure"
          data-testid={`sql-table-${table.name}-structure`}
        >
          <Info className="size-3.5" />
        </button>
      </div>
      {expanded && (
        <ul className="mb-1 ml-5 border-l border-slate-800 pl-2" data-testid={`sql-table-${table.name}-columns`}>
          {table.columns.map((column) => (
            <li
              key={column.name}
              className="flex items-center gap-1.5 py-0.5 text-xs text-slate-300"
              data-testid={`sql-column-${table.name}-${column.name}`}
            >
              {column.is_primary_key ? (
                <KeyRound className="size-3 shrink-0 text-amber-400" aria-label="Primary key" />
              ) : column.references ? (
                <Link2 className="size-3 shrink-0 text-sky-400" aria-label={`References ${column.references.table}`} />
              ) : (
                <span className="size-3 shrink-0" />
              )}
              <span className="truncate">{column.name}</span>
              <span className="ml-auto truncate pl-2 text-[11px] text-slate-500">{column.data_type}</span>
            </li>
          ))}
        </ul>
      )}
    </li>
  );
}
