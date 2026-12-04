import { ChevronLeft, ChevronRight } from "lucide-react";

import { cn } from "@/lib/utils";

interface PaginationProps {
  page: number;
  pages: number;
  total: number;
  pageSize: number;
  onChange: (page: number) => void;
  /** Noun for the summary text, e.g. "products". */
  noun?: string;
  testId?: string;
}

/** Page numbers with gaps: 1 … 4 5 6 … 12. */
function pageWindow(page: number, pages: number): (number | "gap")[] {
  const wanted = new Set([1, pages, page - 1, page, page + 1].filter((p) => p >= 1 && p <= pages));
  const sorted = [...wanted].sort((a, b) => a - b);
  const result: (number | "gap")[] = [];
  sorted.forEach((p, i) => {
    if (i > 0 && p - sorted[i - 1] > 1) result.push("gap");
    result.push(p);
  });
  return result;
}

export function Pagination({ page, pages, total, pageSize, onChange, noun = "results", testId = "pagination" }: PaginationProps) {
  const first = total === 0 ? 0 : (page - 1) * pageSize + 1;
  const last = Math.min(total, page * pageSize);
  const buttonClass =
    "flex size-9 items-center justify-center rounded-lg border border-border bg-card text-sm font-medium transition-colors hover:bg-muted disabled:pointer-events-none disabled:opacity-40";

  return (
    <nav
      className="flex flex-col items-center justify-between gap-3 sm:flex-row"
      aria-label="Pagination"
      data-testid={testId}
    >
      <p className="text-sm text-muted-foreground" data-testid={`${testId}-summary`}>
        {total === 0 ? `No ${noun}` : `Showing ${first}–${last} of ${total} ${noun}`}
      </p>
      {pages > 1 && (
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            className={buttonClass}
            onClick={() => onChange(page - 1)}
            disabled={page <= 1}
            aria-label="Previous page"
            data-testid={`${testId}-prev`}
          >
            <ChevronLeft className="size-4" />
          </button>
          {pageWindow(page, pages).map((p, i) =>
            p === "gap" ? (
              <span key={`gap-${i}`} className="px-1 text-muted-foreground">
                …
              </span>
            ) : (
              <button
                key={p}
                type="button"
                className={cn(buttonClass, p === page && "border-primary bg-primary text-white hover:bg-primary-hover")}
                onClick={() => onChange(p)}
                aria-current={p === page ? "page" : undefined}
                data-testid={`${testId}-page-${p}`}
              >
                {p}
              </button>
            ),
          )}
          <button
            type="button"
            className={buttonClass}
            onClick={() => onChange(page + 1)}
            disabled={page >= pages}
            aria-label="Next page"
            data-testid={`${testId}-next`}
          >
            <ChevronRight className="size-4" />
          </button>
        </div>
      )}
    </nav>
  );
}
