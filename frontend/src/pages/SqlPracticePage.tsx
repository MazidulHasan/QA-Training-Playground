import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  CheckCircle2,
  Database,
  Eraser,
  GraduationCap,
  History,
  Loader2,
  Lock,
  Play,
  RotateCcw,
  ScrollText,
  Share2,
  Table2,
  TableProperties,
  Trash2,
  XCircle,
} from "lucide-react";
import { useCallback, useMemo, useRef, useState } from "react";
import { Link } from "react-router";

import { ApiError, errorMessage } from "@/api/client";
import { sqlApi } from "@/api/endpoints";
import type { SqlExecuteResult, SqlHistoryEntry } from "@/api/types";
import { ConfirmDialog } from "@/components/common/ConfirmDialog";
import { ExercisePanel } from "@/components/sql/ExercisePanel";
import { ResultGrid } from "@/components/sql/ResultGrid";
import { SchemaExplorer } from "@/components/sql/SchemaExplorer";
import { SqlEditor, type SqlEditorHandle } from "@/components/sql/SqlEditor";
import { RelationshipList, TableStructure } from "@/components/sql/TableStructure";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/states";
import { usePublicConfig } from "@/hooks/usePublicConfig";
import { cn } from "@/lib/utils";

const EDITOR_KEY = "qa-playground.sql-editor";
const DEFAULT_SQL = `-- Welcome to SQL Practice. Run with Ctrl+Enter (Cmd+Enter on macOS).
SELECT sku, name, price
FROM products
WHERE is_active
ORDER BY price DESC
LIMIT 10;`;

type BottomTab = "results" | "messages" | "history" | "structure" | "relationships";

interface LogEntry {
  id: number;
  at: Date;
  ok: boolean;
  sql: string;
  text: string;
  code?: string;
  requestId?: string | null;
}

function formatMs(ms: number) {
  return ms < 1000 ? `${ms.toFixed(ms < 10 ? 2 : 1)} ms` : `${(ms / 1000).toFixed(2)} s`;
}

export function SqlPracticePage() {
  const config = usePublicConfig();
  const flagOn = config.data?.settings["features.sql_practice_enabled"] === true;

  if (config.isLoading) {
    return (
      <div className="flex h-full items-center justify-center bg-slate-950 text-slate-400">
        <Loader2 className="size-5 animate-spin" aria-label="Loading" />
      </div>
    );
  }
  if (!flagOn) return <SqlDisabled />;
  return <SqlWorkspace />;
}

function SqlDisabled({ reason }: { reason?: string }) {
  return (
    <div className="mx-auto max-w-7xl px-4 py-8">
      <EmptyState
        icon={Database}
        title="SQL Practice is disabled"
        description={reason ?? "An administrator can turn it on in Admin › Settings, or with make sql-on."}
        testId="sql-disabled"
        action={
          <Button asChild variant="outline">
            <Link to="/">Back to the store</Link>
          </Button>
        }
      />
    </div>
  );
}

function SqlWorkspace() {
  const queryClient = useQueryClient();
  const editor = useRef<SqlEditorHandle>(null);
  const [sql, setSql] = useState(() => localStorage.getItem(EDITOR_KEY) ?? DEFAULT_SQL);
  const sqlRef = useRef(sql);
  const [dryRun, setDryRun] = useState(false);
  const [result, setResult] = useState<SqlExecuteResult | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const [log, setLog] = useState<LogEntry[]>([]);
  const [tab, setTab] = useState<BottomTab>("results");
  const [sideTab, setSideTab] = useState<"explorer" | "exercises">("explorer");
  const [selectedTable, setSelectedTable] = useState<string | null>(null);
  const [pendingFullTable, setPendingFullTable] = useState<string | null>(null);

  const status = useQuery({ queryKey: ["sql", "status"], queryFn: sqlApi.status });
  const schema = useQuery({ queryKey: ["sql", "schema"], queryFn: sqlApi.schema, enabled: status.data?.enabled === true });
  const exercises = useQuery({ queryKey: ["sql", "exercises"], queryFn: sqlApi.exercises, enabled: status.data?.enabled === true });

  const completionSchema = useMemo(
    () => (schema.data ? Object.fromEntries(schema.data.tables.map((t) => [t.name, t.columns.map((c) => c.name)])) : undefined),
    [schema.data],
  );

  const updateSql = useCallback((value: string) => {
    sqlRef.current = value;
    setSql(value);
    localStorage.setItem(EDITOR_KEY, value);
  }, []);

  const addLog = (entry: Omit<LogEntry, "id" | "at">) =>
    setLog((current) => [{ ...entry, id: Date.now() + Math.random(), at: new Date() }, ...current].slice(0, 100));

  const execute = useMutation({
    mutationFn: (vars: { sql: string; confirm?: boolean }) =>
      sqlApi.execute({ sql: vars.sql, mode: dryRun ? "rollback" : "commit", confirm_full_table_write: vars.confirm }),
    onSuccess: (data, vars) => {
      setResult(data);
      setError(null);
      setTab(data.columns.length > 0 || !data.is_write ? "results" : "messages");
      addLog({ ok: true, sql: vars.sql, text: `${data.message} (${formatMs(data.duration_ms)})` });
      queryClient.invalidateQueries({ queryKey: ["sql", "history"] });
      if (data.committed) {
        // The data changed: refresh row counts and every cached page of the application.
        queryClient.invalidateQueries({ predicate: (query) => query.queryKey[0] !== "sql" || query.queryKey[1] === "schema" });
      }
    },
    onError: (err, vars) => {
      const apiError = err instanceof ApiError ? err : new ApiError(0, "UNKNOWN", errorMessage(err));
      if (apiError.code === "FULL_TABLE_WRITE_NOT_CONFIRMED") {
        setPendingFullTable(vars.sql);
        return;
      }
      setError(apiError);
      setResult(null);
      setTab("results");
      addLog({ ok: false, sql: vars.sql, text: apiError.message, code: apiError.code, requestId: apiError.requestId });
      queryClient.invalidateQueries({ queryKey: ["sql", "history"] });
      const position = apiError.details[0]?.position;
      if (position) editor.current?.selectPosition(position);
    },
  });

  const run = useCallback(
    (text?: string) => {
      const statement = (text ?? sqlRef.current).trim();
      if (!statement || execute.isPending) return;
      execute.mutate({ sql: statement });
    },
    // mutate() always uses the latest mutation options (including the dry-run flag).
    [execute],
  );

  function loadIntoEditor(text: string, andRun = false) {
    updateSql(text);
    editor.current?.setValue(text);
    if (andRun) run(text);
  }

  function showStructure(name: string) {
    setSelectedTable(name);
    setTab("structure");
  }

  if (status.data && !status.data.enabled) return <SqlDisabled reason="SQL Practice is not available in this environment." />;
  if (status.error instanceof ApiError && status.error.code === "FEATURE_DISABLED") return <SqlDisabled />;

  const selected = schema.data?.tables.find((t) => t.name === selectedTable) ?? null;
  const running = execute.isPending;

  return (
    <div className="flex h-full min-h-0 flex-col bg-slate-950 text-slate-200" data-testid="sql-practice">
      {/* Title bar */}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-slate-800 bg-slate-900 px-4 py-2.5">
        <h1 className="flex items-center gap-2 text-base font-semibold text-sky-400" data-testid="sql-heading">
          <Database className="size-5" aria-hidden /> SQL Practice
        </h1>
        {status.data && (
          <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-400" data-testid="sql-limits">
            <span className="rounded bg-slate-800 px-2 py-0.5" title="Restricted database role used for your SQL">
              role <span className="font-mono text-slate-200" data-testid="sql-role">{status.data.database_role}</span>
            </span>
            <span className="rounded bg-slate-800 px-2 py-0.5" data-testid="sql-limit-timeout">timeout {formatMs(status.data.timeout_ms)}</span>
            <span className="rounded bg-slate-800 px-2 py-0.5" data-testid="sql-limit-rows">max {status.data.max_rows} rows</span>
            {status.data.read_only && (
              <span className="inline-flex items-center gap-1 rounded bg-amber-500/15 px-2 py-0.5 font-medium text-amber-300" data-testid="sql-read-only-badge">
                <Lock className="size-3" aria-hidden /> read-only mode
              </span>
            )}
          </div>
        )}
        <a
          href="/docs#/SQL%20Practice"
          target="_blank"
          rel="noreferrer"
          className="ml-auto text-xs text-slate-400 hover:text-slate-200"
          data-testid="sql-api-docs"
        >
          SQL Practice API
        </a>
      </div>

      <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
        {/* Sidebar: explorer and exercises */}
        <aside className="flex h-80 shrink-0 flex-col border-b border-slate-800 bg-slate-900/60 lg:h-auto lg:w-80 lg:border-r lg:border-b-0" data-testid="sql-sidebar">
          <div className="flex border-b border-slate-800 text-xs font-medium" role="tablist" aria-label="Sidebar">
            {(
              [
                ["explorer", "Database explorer", Table2],
                ["exercises", "Exercises", GraduationCap],
              ] as const
            ).map(([key, label, Icon]) => (
              <button
                key={key}
                type="button"
                role="tab"
                aria-selected={sideTab === key}
                onClick={() => setSideTab(key)}
                className={cn(
                  "flex flex-1 cursor-pointer items-center justify-center gap-1.5 py-2.5",
                  sideTab === key ? "border-b-2 border-sky-400 text-slate-100" : "text-slate-400 hover:text-slate-200",
                )}
                data-testid={`sql-side-tab-${key}`}
              >
                <Icon className="size-3.5" aria-hidden /> {label}
              </button>
            ))}
          </div>
          <div className="min-h-0 flex-1 overflow-hidden">
            {sideTab === "explorer" ? (
              schema.data ? (
                <SchemaExplorer
                  schema={schema.data}
                  selectedTable={selectedTable}
                  onPreview={(table) => loadIntoEditor(`SELECT *\nFROM ${table}\nLIMIT 50;`, true)}
                  onShowStructure={showStructure}
                />
              ) : (
                <PanelState loading={schema.isLoading} error={schema.error} />
              )
            ) : exercises.data ? (
              <ExercisePanel exercises={exercises.data} getSql={() => sqlRef.current} onUseSql={(text) => loadIntoEditor(text)} />
            ) : (
              <PanelState loading={exercises.isLoading} error={exercises.error} />
            )}
          </div>
        </aside>

        {/* Editor and results */}
        <section className="flex min-h-0 min-w-0 flex-1 flex-col">
          <div className="flex flex-wrap items-center gap-2 border-b border-slate-800 bg-slate-900/40 px-3 py-2" data-testid="sql-toolbar">
            <button
              type="button"
              onClick={() => run()}
              disabled={running}
              className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-md border border-sky-500/60 bg-sky-500/15 px-3 text-sm font-medium text-sky-300 hover:bg-sky-500/25 disabled:opacity-60"
              title="Run (Ctrl+Enter)"
              data-testid="sql-run"
            >
              {running ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Play className="size-4" aria-hidden />}
              {running ? "Running…" : "Run SQL"}
            </button>
            <label className="inline-flex cursor-pointer items-center gap-2 rounded-md px-2 py-1 text-xs text-slate-300 hover:bg-slate-800" title="Writes run, show their effect, and are then rolled back">
              <input
                type="checkbox"
                checked={dryRun}
                onChange={(e) => setDryRun(e.target.checked)}
                className="size-3.5 accent-sky-500"
                data-testid="sql-dry-run"
              />
              <RotateCcw className="size-3.5" aria-hidden /> Dry run (roll back writes)
            </label>
            <button
              type="button"
              onClick={() => loadIntoEditor("")}
              className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-md px-2 text-xs text-slate-400 hover:bg-slate-800 hover:text-slate-200"
              data-testid="sql-clear"
            >
              <Eraser className="size-3.5" aria-hidden /> Clear
            </button>
            <ExecutionStatus running={running} result={result} error={error} />
          </div>

          <div className="h-56 shrink-0 border-b border-slate-800 lg:h-[42%]">
            <SqlEditor ref={editor} value={sql} onChange={updateSql} onRun={() => run()} schema={completionSchema} />
          </div>

          <div className="flex min-h-72 flex-1 flex-col lg:min-h-0">
            <div className="flex overflow-x-auto border-b border-slate-800 bg-slate-900/40 text-xs font-medium" role="tablist" aria-label="Output">
              {(
                [
                  ["results", "Results", Table2],
                  ["messages", `Messages${log.length ? ` (${log.length})` : ""}`, ScrollText],
                  ["history", "History", History],
                  ["structure", selected ? `Structure: ${selected.name}` : "Structure", TableProperties],
                  ["relationships", "Relationships", Share2],
                ] as const
              ).map(([key, label, Icon]) => (
                <button
                  key={key}
                  type="button"
                  role="tab"
                  aria-selected={tab === key}
                  onClick={() => setTab(key)}
                  className={cn(
                    "flex cursor-pointer items-center gap-1.5 px-4 py-2.5 whitespace-nowrap",
                    tab === key ? "border-b-2 border-sky-400 text-slate-100" : "text-slate-400 hover:text-slate-200",
                  )}
                  data-testid={`sql-tab-${key}`}
                >
                  <Icon className="size-3.5" aria-hidden /> {label}
                </button>
              ))}
            </div>
            <div className="min-h-0 flex-1" role="tabpanel">
              {tab === "results" && <ResultsPanel result={result} error={error} running={running} />}
              {tab === "messages" && <MessagesPanel log={log} />}
              {tab === "history" && <HistoryPanel onLoad={(text) => loadIntoEditor(text)} />}
              {tab === "structure" &&
                (selected ? (
                  <TableStructure table={selected} onSelectTable={showStructure} />
                ) : (
                  <p className="p-4 text-sm text-slate-400" data-testid="sql-structure-empty">
                    Choose a table in the explorer (ⓘ) to see its columns, keys and indexes.
                  </p>
                ))}
              {tab === "relationships" && schema.data && <RelationshipList schema={schema.data} onSelectTable={showStructure} />}
            </div>
          </div>
        </section>
      </div>

      <ConfirmDialog
        open={pendingFullTable !== null}
        onOpenChange={(open) => !open && setPendingFullTable(null)}
        title="Change every row?"
        description="This statement has no WHERE clause, so it changes every row of the table. You can restore the original data with make reset-db. Run it anyway?"
        confirmLabel={dryRun ? "Run as dry run" : "Run it"}
        destructive={!dryRun}
        pending={running}
        onConfirm={() => {
          if (pendingFullTable) execute.mutate({ sql: pendingFullTable, confirm: true });
          setPendingFullTable(null);
        }}
        testId="sql-full-table-dialog"
      />
    </div>
  );
}

function PanelState({ loading, error }: { loading: boolean; error: unknown }) {
  if (loading) {
    return (
      <div className="flex justify-center p-6 text-slate-500">
        <Loader2 className="size-4 animate-spin" aria-label="Loading" />
      </div>
    );
  }
  return (
    <p className="p-4 text-xs text-rose-300" role="alert">
      {errorMessage(error)}
    </p>
  );
}

function ExecutionStatus({ running, result, error }: { running: boolean; result: SqlExecuteResult | null; error: ApiError | null }) {
  const base = "ml-auto flex items-center gap-1.5 text-xs";
  if (running) {
    return (
      <span className={cn(base, "text-slate-400")} data-testid="sql-status" data-status="running">
        <Loader2 className="size-3.5 animate-spin" aria-hidden /> Executing…
      </span>
    );
  }
  if (error) {
    return (
      <span className={cn(base, "text-rose-300")} data-testid="sql-status" data-status="error">
        <XCircle className="size-3.5" aria-hidden /> {error.code}
        {error.details[0]?.duration_ms !== undefined && <span className="text-slate-500">· {formatMs(error.details[0].duration_ms)}</span>}
      </span>
    );
  }
  if (result) {
    return (
      <span className={cn(base, "text-emerald-300")} data-testid="sql-status" data-status="success">
        <CheckCircle2 className="size-3.5" aria-hidden />
        {result.statement_type}
        <span className="text-slate-400" data-testid="sql-status-rows">
          · {result.is_write ? `${result.rows_affected ?? 0} affected` : `${result.row_count} row${result.row_count === 1 ? "" : "s"}`}
        </span>
        <span className="text-slate-400" data-testid="sql-status-duration">
          · {formatMs(result.duration_ms)}
        </span>
        {result.is_write && (
          <span className={cn("rounded px-1.5 py-px", result.committed ? "bg-emerald-500/15" : "bg-amber-500/15 text-amber-300")} data-testid="sql-status-commit">
            {result.committed ? "committed" : "rolled back"}
          </span>
        )}
      </span>
    );
  }
  return (
    <span className={cn(base, "text-slate-500")} data-testid="sql-status" data-status="idle">
      Ready
    </span>
  );
}

function ResultsPanel({ result, error, running }: { result: SqlExecuteResult | null; error: ApiError | null; running: boolean }) {
  if (error) {
    const detail = error.details[0];
    return (
      <div className="h-full overflow-auto p-4" data-testid="sql-error">
        <div className="rounded-md border border-rose-500/40 bg-rose-500/10 p-4 text-sm" role="alert">
          <p className="flex items-center gap-2 font-semibold text-rose-200">
            <AlertTriangle className="size-4" aria-hidden />
            <span data-testid="sql-error-code">{error.code}</span>
          </p>
          <p className="mt-1 text-rose-100" data-testid="sql-error-message">
            {error.message}
          </p>
          {detail && (
            <dl className="mt-3 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 font-mono text-xs text-rose-200/80">
              {detail.sqlstate && (
                <>
                  <dt>SQLSTATE</dt>
                  <dd data-testid="sql-error-sqlstate">{detail.sqlstate}</dd>
                </>
              )}
              {detail.position !== undefined && (
                <>
                  <dt>Position</dt>
                  <dd data-testid="sql-error-position">character {detail.position}</dd>
                </>
              )}
              {detail.constraint && (
                <>
                  <dt>Constraint</dt>
                  <dd data-testid="sql-error-constraint">{detail.constraint}</dd>
                </>
              )}
              {detail.detail && (
                <>
                  <dt>Detail</dt>
                  <dd className="font-sans">{detail.detail}</dd>
                </>
              )}
              {detail.hint && (
                <>
                  <dt>Hint</dt>
                  <dd className="font-sans">{detail.hint}</dd>
                </>
              )}
            </dl>
          )}
          {error.requestId && (
            <p className="mt-3 text-[11px] text-rose-200/60">
              Request ID: <code data-testid="sql-error-request-id">{error.requestId}</code>
            </p>
          )}
        </div>
      </div>
    );
  }
  if (!result) {
    return (
      <p className="p-4 text-sm text-slate-500" data-testid="sql-results-empty">
        {running ? "Executing…" : "Run a statement to see its result here."}
      </p>
    );
  }
  return (
    <div className="flex h-full min-h-0 flex-col" data-testid="sql-results">
      <div className="flex flex-wrap items-center gap-3 border-b border-slate-800/70 px-4 py-1.5 text-xs text-slate-400">
        <span data-testid="sql-result-message">{result.message}</span>
        {result.truncated && (
          <span className="inline-flex items-center gap-1 text-amber-300" data-testid="sql-result-truncated">
            <AlertTriangle className="size-3.5" aria-hidden /> Result truncated: add a LIMIT or a WHERE clause.
          </span>
        )}
      </div>
      <div className="min-h-0 flex-1">
        <ResultGrid result={result} />
      </div>
    </div>
  );
}

function MessagesPanel({ log }: { log: LogEntry[] }) {
  if (log.length === 0) {
    return (
      <p className="p-4 text-sm text-slate-500" data-testid="sql-messages-empty">
        Messages from this session appear here.
      </p>
    );
  }
  return (
    <ol className="h-full divide-y divide-slate-800/70 overflow-auto font-mono text-xs" data-testid="sql-messages">
      {log.map((entry) => (
        <li key={entry.id} className="flex gap-3 px-4 py-2" data-testid="sql-message" data-ok={entry.ok}>
          <span className="shrink-0 text-slate-500">{entry.at.toLocaleTimeString()}</span>
          {entry.ok ? <CheckCircle2 className="size-3.5 shrink-0 text-emerald-400" aria-hidden /> : <XCircle className="size-3.5 shrink-0 text-rose-400" aria-hidden />}
          <div className="min-w-0">
            <p className={entry.ok ? "text-slate-200" : "text-rose-200"}>
              {entry.code && <span className="mr-1.5 text-rose-300">{entry.code}</span>}
              {entry.text}
            </p>
            <p className="truncate text-slate-500" title={entry.sql}>
              {entry.sql.replace(/\s+/g, " ")}
            </p>
            {entry.requestId && <p className="text-slate-600">request {entry.requestId}</p>}
          </div>
        </li>
      ))}
    </ol>
  );
}

const HISTORY_STATUS_STYLE: Record<SqlHistoryEntry["status"], string> = {
  success: "text-emerald-300",
  error: "text-rose-300",
  rejected: "text-amber-300",
};

function HistoryPanel({ onLoad }: { onLoad: (sql: string) => void }) {
  const queryClient = useQueryClient();
  const history = useQuery({ queryKey: ["sql", "history"], queryFn: () => sqlApi.history({ page_size: 50 }) });
  const remove = useMutation({
    mutationFn: sqlApi.deleteHistoryEntry,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["sql", "history"] }),
  });
  const clear = useMutation({
    mutationFn: sqlApi.clearHistory,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["sql", "history"] }),
  });

  if (history.isLoading) return <PanelState loading error={null} />;
  if (history.isError) return <PanelState loading={false} error={history.error} />;
  const items = history.data?.items ?? [];

  return (
    <div className="flex h-full min-h-0 flex-col" data-testid="sql-history">
      <div className="flex items-center gap-3 border-b border-slate-800 px-4 py-1.5 text-xs text-slate-400">
        <span data-testid="sql-history-total">{history.data?.total ?? 0} saved statements</span>
        {items.length > 0 && (
          <button
            type="button"
            onClick={() => clear.mutate()}
            className="ml-auto inline-flex cursor-pointer items-center gap-1 text-slate-400 hover:text-rose-300"
            data-testid="sql-history-clear"
          >
            <Trash2 className="size-3.5" aria-hidden /> Clear history
          </button>
        )}
      </div>
      {items.length === 0 ? (
        <p className="p-4 text-sm text-slate-500" data-testid="sql-history-empty">
          No statements yet.
        </p>
      ) : (
        <ul className="min-h-0 flex-1 divide-y divide-slate-800/70 overflow-auto text-xs">
          {items.map((entry) => (
            <li key={entry.id} className="group flex items-start gap-3 px-4 py-2" data-testid="sql-history-entry" data-status={entry.status}>
              <button
                type="button"
                onClick={() => onLoad(entry.sql)}
                className="min-w-0 flex-1 cursor-pointer text-left"
                title="Load into the editor"
                data-testid="sql-history-load"
              >
                <p className="truncate font-mono text-slate-200">{entry.sql.replace(/\s+/g, " ")}</p>
                <p className="mt-0.5 text-slate-500">
                  <span className={HISTORY_STATUS_STYLE[entry.status]}>{entry.status}</span>
                  {entry.error_code && ` · ${entry.error_code}`}
                  {entry.rows_returned !== null && ` · ${entry.rows_returned} rows`}
                  {entry.rows_affected !== null && ` · ${entry.rows_affected} affected${entry.committed ? "" : " (rolled back)"}`}
                  {entry.duration_ms !== null && ` · ${formatMs(entry.duration_ms)}`}
                  {` · ${new Date(entry.created_at).toLocaleString()}`}
                </p>
              </button>
              <button
                type="button"
                onClick={() => remove.mutate(entry.id)}
                className="cursor-pointer rounded p-1 text-slate-600 opacity-0 group-hover:opacity-100 hover:text-rose-300 focus-visible:opacity-100"
                aria-label="Delete from history"
                data-testid="sql-history-delete"
              >
                <Trash2 className="size-3.5" />
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
