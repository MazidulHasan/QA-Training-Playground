import { ArrowRight, KeyRound, Link2, Lock } from "lucide-react";
import { useMemo, useState } from "react";

import type { SqlForeignKey, SqlSchema, SqlTableInfo } from "@/api/types";

const th = "border-b border-slate-800 px-3 py-1.5 text-left font-semibold text-slate-300";
const td = "border-b border-slate-800/70 px-3 py-1 align-top text-slate-200";

/** Columns, keys, constraints and indexes of one table. */
export function TableStructure({ table, onSelectTable }: { table: SqlTableInfo; onSelectTable: (name: string) => void }) {
  return (
    <div className="h-full space-y-5 overflow-auto p-4 text-xs" data-testid="sql-structure" data-table={table.name}>
      <div>
        <h3 className="flex items-center gap-2 font-mono text-sm font-semibold text-slate-100" data-testid="sql-structure-title">
          {table.name}
          {table.read_only && (
            <span className="inline-flex items-center gap-1 rounded bg-amber-500/15 px-1.5 py-0.5 font-sans text-[11px] font-medium text-amber-300">
              <Lock className="size-3" aria-hidden /> read-only
            </span>
          )}
        </h3>
        {table.comment && <p className="mt-1 text-slate-400">{table.comment}</p>}
        <p className="mt-1 text-slate-500">
          {table.row_count} rows · You may: <span data-testid="sql-structure-privileges">{table.privileges.join(", ")}</span>
        </p>
      </div>

      <section>
        <h4 className="mb-1.5 font-semibold text-slate-300">Columns</h4>
        <table className="w-full border-separate border-spacing-0 font-mono" data-testid="sql-structure-columns">
          <thead>
            <tr>
              <th className={th}>Name</th>
              <th className={th}>Type</th>
              <th className={th}>Null</th>
              <th className={th}>Default</th>
              <th className={th}>Key</th>
            </tr>
          </thead>
          <tbody>
            {table.columns.map((c) => (
              <tr key={c.name} data-testid={`sql-structure-column-${c.name}`}>
                <td className={td}>{c.name}</td>
                <td className={`${td} text-sky-300`}>{c.data_type}</td>
                <td className={td}>{c.nullable ? "YES" : "NO"}</td>
                <td className={`${td} max-w-56 truncate text-slate-400`} title={c.default ?? undefined}>
                  {c.default ?? ""}
                </td>
                <td className={td}>
                  {c.is_primary_key && (
                    <span className="inline-flex items-center gap-1 text-amber-300">
                      <KeyRound className="size-3" aria-hidden /> PK
                    </span>
                  )}
                  {c.references && (
                    <button
                      type="button"
                      onClick={() => onSelectTable(c.references!.table)}
                      className="inline-flex cursor-pointer items-center gap-1 text-sky-300 hover:underline"
                    >
                      <Link2 className="size-3" aria-hidden /> {c.references.table}.{c.references.column}
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      <div className="grid grid-cols-1 gap-5 xl:grid-cols-2">
        <section data-testid="sql-structure-foreign-keys">
          <h4 className="mb-1.5 font-semibold text-slate-300">Foreign keys</h4>
          {table.foreign_keys.length === 0 ? (
            <p className="text-slate-500">None</p>
          ) : (
            <ul className="space-y-1 font-mono">
              {table.foreign_keys.map((fk) => (
                <RelationshipLine key={fk.name} fk={fk} onSelectTable={onSelectTable} />
              ))}
            </ul>
          )}
        </section>
        <section data-testid="sql-structure-referenced-by">
          <h4 className="mb-1.5 font-semibold text-slate-300">Referenced by</h4>
          {table.referenced_by.length === 0 ? (
            <p className="text-slate-500">None</p>
          ) : (
            <ul className="space-y-1 font-mono">
              {table.referenced_by.map((ref) => (
                <li key={ref.name}>
                  <button type="button" onClick={() => onSelectTable(ref.table)} className="cursor-pointer text-sky-300 hover:underline">
                    {ref.table}
                  </button>
                  <span className="text-slate-400">.{ref.columns.join(", ")}</span>
                </li>
              ))}
            </ul>
          )}
        </section>
        <section data-testid="sql-structure-constraints">
          <h4 className="mb-1.5 font-semibold text-slate-300">Unique and check constraints</h4>
          <ul className="space-y-1 font-mono text-slate-300">
            {table.unique_constraints.map((u) => (
              <li key={u.name}>
                <span className="text-slate-500">{u.name}</span> UNIQUE ({u.columns.join(", ")})
              </li>
            ))}
            {table.check_constraints.map((c) => (
              <li key={c.name}>
                <span className="text-slate-500">{c.name}</span> {c.definition}
              </li>
            ))}
            {table.unique_constraints.length + table.check_constraints.length === 0 && <li className="text-slate-500">None</li>}
          </ul>
        </section>
        <section data-testid="sql-structure-indexes">
          <h4 className="mb-1.5 font-semibold text-slate-300">Indexes</h4>
          <ul className="space-y-1 font-mono text-slate-300">
            {table.indexes.map((index) => (
              <li key={index.name} className="break-all">
                {index.definition.replace(/ ON public\./, " ON ")}
              </li>
            ))}
          </ul>
        </section>
      </div>
    </div>
  );
}

function RelationshipLine({ fk, onSelectTable }: { fk: SqlForeignKey; onSelectTable: (name: string) => void }) {
  return (
    <li className="flex flex-wrap items-center gap-1.5" data-testid={`sql-relationship-${fk.name}`}>
      <button type="button" onClick={() => onSelectTable(fk.table)} className="cursor-pointer text-slate-200 hover:underline">
        {fk.table}
      </button>
      <span className="text-slate-400">.{fk.columns.join(", ")}</span>
      <ArrowRight className="size-3 text-slate-500" aria-hidden />
      <button type="button" onClick={() => onSelectTable(fk.references_table)} className="cursor-pointer text-sky-300 hover:underline">
        {fk.references_table}
      </button>
      <span className="text-slate-400">.{fk.references_columns.join(", ")}</span>
      <span className="rounded bg-slate-800 px-1.5 py-0.5 font-sans text-[10px] text-slate-400">ON DELETE {fk.on_delete}</span>
    </li>
  );
}

/** Every foreign key in the schema, filterable by table name. */
export function RelationshipList({ schema, onSelectTable }: { schema: SqlSchema; onSelectTable: (name: string) => void }) {
  const [filter, setFilter] = useState("");
  const relationships = useMemo(() => {
    const q = filter.trim().toLowerCase();
    return schema.relationships.filter((r) => !q || r.table.includes(q) || r.references_table.includes(q));
  }, [filter, schema.relationships]);

  return (
    <div className="flex h-full min-h-0 flex-col text-xs" data-testid="sql-relationships">
      <div className="flex items-center gap-3 border-b border-slate-800 px-4 py-2">
        <input
          type="search"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
          placeholder="Filter by table"
          aria-label="Filter relationships by table"
          className="h-7 w-56 rounded-md border border-slate-700 bg-slate-950 px-2 text-xs text-slate-200 placeholder:text-slate-500 focus-visible:border-sky-500 focus-visible:outline-none"
          data-testid="sql-relationships-filter"
        />
        <span className="text-slate-500" data-testid="sql-relationships-count">
          {relationships.length} foreign key{relationships.length === 1 ? "" : "s"}
        </span>
      </div>
      <ul className="min-h-0 flex-1 space-y-1.5 overflow-auto p-4 font-mono">
        {relationships.map((fk) => (
          <RelationshipLine key={fk.name} fk={fk} onSelectTable={onSelectTable} />
        ))}
      </ul>
    </div>
  );
}
