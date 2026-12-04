import { useMutation } from "@tanstack/react-query";
import { ArrowLeft, CheckCircle2, CircleDashed, Lightbulb, Loader2, ShieldCheck, XCircle } from "lucide-react";
import { Fragment, useState, type ReactNode } from "react";

import { ApiError, errorMessage } from "@/api/client";
import { sqlApi } from "@/api/endpoints";
import type { SqlExercise, SqlExerciseCheck } from "@/api/types";
import { cn } from "@/lib/utils";

const SOLVED_KEY = "qa-playground.sql-solved";

function loadSolved(): Set<string> {
  try {
    return new Set(JSON.parse(localStorage.getItem(SOLVED_KEY) ?? "[]") as string[]);
  } catch {
    return new Set();
  }
}

/** Renders the exercise text's `code` and **bold** markers. */
function RichText({ text }: { text: string }) {
  const parts = text.split(/(`[^`]+`|\*\*[^*]+\*\*)/g);
  return (
    <>
      {parts.map((part, i): ReactNode => {
        if (part.startsWith("`")) return <code key={i} className="rounded bg-slate-800 px-1 py-0.5 font-mono text-[12px] text-sky-300">{part.slice(1, -1)}</code>;
        if (part.startsWith("**")) return <strong key={i} className="font-semibold text-slate-100">{part.slice(2, -2)}</strong>;
        return <Fragment key={i}>{part}</Fragment>;
      })}
    </>
  );
}

const DIFFICULTY_STYLE: Record<SqlExercise["difficulty"], string> = {
  beginner: "bg-emerald-500/15 text-emerald-300",
  intermediate: "bg-amber-500/15 text-amber-300",
  advanced: "bg-rose-500/15 text-rose-300",
};

interface ExercisePanelProps {
  exercises: SqlExercise[];
  getSql: () => string;
  onUseSql: (sql: string) => void;
}

export function ExercisePanel({ exercises, getSql, onUseSql }: ExercisePanelProps) {
  const [selected, setSelected] = useState<SqlExercise | null>(null);
  const [solved, setSolved] = useState<Set<string>>(loadSolved);

  function markSolved(slug: string) {
    setSolved((current) => {
      const next = new Set(current).add(slug);
      localStorage.setItem(SOLVED_KEY, JSON.stringify([...next]));
      return next;
    });
  }

  if (selected) {
    return (
      <ExerciseDetail
        key={selected.slug}
        exercise={selected}
        solved={solved.has(selected.slug)}
        getSql={getSql}
        onUseSql={onUseSql}
        onBack={() => setSelected(null)}
        onSolved={() => markSolved(selected.slug)}
      />
    );
  }

  return (
    <div className="h-full overflow-y-auto px-2 py-3" data-testid="sql-exercises">
      <p className="px-2 pb-2 text-xs text-slate-400" data-testid="sql-exercises-progress">
        {solved.size} of {exercises.length} solved
      </p>
      <ul className="space-y-1">
        {exercises.map((exercise) => (
          <li key={exercise.slug}>
            <button
              type="button"
              onClick={() => setSelected(exercise)}
              className="flex w-full cursor-pointer items-start gap-2 rounded-md px-2 py-2 text-left hover:bg-slate-800/70"
              data-testid={`sql-exercise-${exercise.slug}`}
              data-solved={solved.has(exercise.slug)}
            >
              {solved.has(exercise.slug) ? (
                <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-emerald-400" aria-label="Solved" />
              ) : (
                <CircleDashed className="mt-0.5 size-4 shrink-0 text-slate-600" aria-hidden />
              )}
              <span className="min-w-0">
                <span className="block text-sm text-slate-200">{exercise.title}</span>
                <span className="mt-0.5 flex items-center gap-1.5 text-[11px]">
                  <span className="rounded bg-slate-800 px-1.5 py-px font-mono text-slate-300">{exercise.topic}</span>
                  <span className={cn("rounded px-1.5 py-px", DIFFICULTY_STYLE[exercise.difficulty])}>{exercise.difficulty}</span>
                </span>
              </span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

function ExerciseDetail({
  exercise,
  solved,
  getSql,
  onUseSql,
  onBack,
  onSolved,
}: {
  exercise: SqlExercise;
  solved: boolean;
  getSql: () => string;
  onUseSql: (sql: string) => void;
  onBack: () => void;
  onSolved: () => void;
}) {
  const [showHint, setShowHint] = useState(false);
  const [showSolution, setShowSolution] = useState(false);
  const check = useMutation<SqlExerciseCheck, unknown, string>({
    mutationFn: (sql) => sqlApi.checkExercise(exercise.slug, sql),
    onSuccess: (result) => {
      if (result.passed) onSolved();
    },
  });

  return (
    <div className="h-full space-y-4 overflow-y-auto p-4 text-sm text-slate-300" data-testid="sql-exercise-detail" data-slug={exercise.slug}>
      <button
        type="button"
        onClick={onBack}
        className="inline-flex cursor-pointer items-center gap-1 text-xs text-slate-400 hover:text-slate-200"
        data-testid="sql-exercise-back"
      >
        <ArrowLeft className="size-3.5" aria-hidden /> All exercises
      </button>
      <div>
        <h3 className="flex items-center gap-2 font-semibold text-slate-100" data-testid="sql-exercise-title">
          {exercise.title}
          {solved && <CheckCircle2 className="size-4 text-emerald-400" aria-label="Solved" />}
        </h3>
        <p className="mt-1 flex items-center gap-1.5 text-[11px]">
          <span className="rounded bg-slate-800 px-1.5 py-px font-mono text-slate-300">{exercise.topic}</span>
          <span className={cn("rounded px-1.5 py-px", DIFFICULTY_STYLE[exercise.difficulty])}>{exercise.difficulty}</span>
          {exercise.ordered && <span className="text-slate-500">· row order matters</span>}
        </p>
      </div>
      <p className="leading-relaxed" data-testid="sql-exercise-description">
        <RichText text={exercise.description} />
      </p>
      {exercise.check === "change" && (
        <p className="flex gap-2 rounded-md bg-slate-800/60 p-2.5 text-xs text-slate-400">
          <ShieldCheck className="size-4 shrink-0 text-sky-400" aria-hidden />
          Checking runs your statement in a transaction that is rolled back, so it never changes data.
        </p>
      )}

      <button
        type="button"
        onClick={() => check.mutate(getSql())}
        disabled={check.isPending}
        className="inline-flex h-9 w-full cursor-pointer items-center justify-center gap-2 rounded-md bg-emerald-600 text-sm font-medium text-white hover:bg-emerald-500 disabled:opacity-60"
        data-testid="sql-exercise-check"
      >
        {check.isPending ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <CheckCircle2 className="size-4" aria-hidden />}
        Check the SQL in the editor
      </button>

      {check.data && (
        <div
          role="status"
          className={cn(
            "flex gap-2 rounded-md p-3 text-sm",
            check.data.passed ? "bg-emerald-500/10 text-emerald-200" : "bg-rose-500/10 text-rose-200",
          )}
          data-testid="sql-exercise-result"
          data-passed={check.data.passed}
        >
          {check.data.passed ? <CheckCircle2 className="mt-0.5 size-4 shrink-0" aria-hidden /> : <XCircle className="mt-0.5 size-4 shrink-0" aria-hidden />}
          <span data-testid="sql-exercise-result-message">{check.data.message}</span>
        </div>
      )}
      {check.isError && (
        <div role="alert" className="rounded-md bg-rose-500/10 p-3 text-sm text-rose-200" data-testid="sql-exercise-error">
          {check.error instanceof ApiError && <span className="font-mono text-xs text-rose-300">{check.error.code}: </span>}
          {errorMessage(check.error)}
        </div>
      )}

      <div className="space-y-2 border-t border-slate-800 pt-3">
        <button
          type="button"
          onClick={() => setShowHint((v) => !v)}
          className="inline-flex cursor-pointer items-center gap-1.5 text-xs font-medium text-amber-300 hover:text-amber-200"
          data-testid="sql-exercise-hint-toggle"
        >
          <Lightbulb className="size-3.5" aria-hidden /> {showHint ? "Hide hint" : "Show hint"}
        </button>
        {showHint && (
          <p className="text-xs leading-relaxed text-slate-400" data-testid="sql-exercise-hint">
            <RichText text={exercise.hint} />
          </p>
        )}
        <div>
          <button
            type="button"
            onClick={() => setShowSolution((v) => !v)}
            className="cursor-pointer text-xs font-medium text-sky-300 hover:text-sky-200"
            data-testid="sql-exercise-solution-toggle"
          >
            {showSolution ? "Hide solution" : "Show solution"}
          </button>
        </div>
        {showSolution && (
          <div className="space-y-2">
            <pre className="overflow-x-auto rounded-md bg-slate-950 p-3 font-mono text-xs text-slate-200" data-testid="sql-exercise-solution">
              {exercise.solution}
            </pre>
            <button
              type="button"
              onClick={() => onUseSql(exercise.solution)}
              className="cursor-pointer text-xs text-slate-400 underline hover:text-slate-200"
              data-testid="sql-exercise-use-solution"
            >
              Copy into the editor
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
