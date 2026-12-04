import { Star } from "lucide-react";

import { cn } from "@/lib/utils";

/** Read-only star rating; supports half-filled stars by clipping. */
export function Stars({ value, className, size = "sm" }: { value: number; className?: string; size?: "sm" | "md" }) {
  const px = size === "sm" ? "size-3.5" : "size-5";
  return (
    <span className={cn("inline-flex items-center gap-0.5", className)} aria-label={`${value.toFixed(1)} out of 5 stars`} role="img">
      {[1, 2, 3, 4, 5].map((star) => {
        const fill = Math.max(0, Math.min(1, value - (star - 1)));
        return (
          <span key={star} className={cn("relative", px)}>
            <Star className={cn("absolute inset-0 text-slate-300", px)} aria-hidden />
            <span className="absolute inset-0 overflow-hidden" style={{ width: `${fill * 100}%` }}>
              <Star className={cn("fill-amber-400 text-amber-400", px)} aria-hidden />
            </span>
          </span>
        );
      })}
    </span>
  );
}

/** Clickable 1–5 star input. */
export function StarInput({ value, onChange, testId = "star-input" }: { value: number; onChange: (v: number) => void; testId?: string }) {
  return (
    <div className="flex items-center gap-1" role="radiogroup" aria-label="Rating" data-testid={testId}>
      {[1, 2, 3, 4, 5].map((star) => (
        <button
          key={star}
          type="button"
          role="radio"
          aria-checked={value === star}
          aria-label={`${star} star${star > 1 ? "s" : ""}`}
          onClick={() => onChange(star)}
          className="rounded p-0.5 transition-transform hover:scale-110"
          data-testid={`${testId}-${star}`}
        >
          <Star className={cn("size-6", star <= value ? "fill-amber-400 text-amber-400" : "text-slate-300")} />
        </button>
      ))}
    </div>
  );
}
