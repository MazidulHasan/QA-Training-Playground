import { Search } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { useSearchParams } from "react-router";

import { Input } from "@/components/ui/input";

export function AdminPageHeader({ title, description, actions, testId }: { title: string; description?: string; actions?: ReactNode; testId?: string }) {
  return (
    <div className="mb-6 flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
      <div>
        <h1 className="text-2xl font-bold tracking-tight" data-testid={testId ?? "admin-page-title"}>
          {title}
        </h1>
        {description && <p className="text-sm text-muted-foreground">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

/** List state (page, search, filters) kept in the URL so it survives reloads and can be deep-linked. */
export function useListParams() {
  const [params, setParams] = useSearchParams();
  const page = Math.max(1, Number(params.get("page") ?? 1) || 1);

  function get(key: string): string | undefined {
    return params.get(key) ?? undefined;
  }

  function set(changes: Record<string, string | null | undefined>) {
    const next = new URLSearchParams(params);
    for (const [key, value] of Object.entries(changes)) {
      if (value === null || value === undefined || value === "") next.delete(key);
      else next.set(key, value);
    }
    if (!("page" in changes)) next.delete("page");
    setParams(next, { replace: true });
  }

  return { page, get, set, setPage: (p: number) => set({ page: String(p) }) };
}

/** Search box that updates the URL 300 ms after the user stops typing. */
export function SearchInput({ value, onChange, placeholder, testId = "admin-search" }: { value?: string; onChange: (value: string) => void; placeholder: string; testId?: string }) {
  const [text, setText] = useState(value ?? "");
  useEffect(() => setText(value ?? ""), [value]);
  useEffect(() => {
    if (text === (value ?? "")) return;
    const timer = window.setTimeout(() => onChange(text.trim()), 300);
    return () => window.clearTimeout(timer);
  }, [text, value, onChange]);

  return (
    <div className="relative w-full sm:w-72">
      <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
      <Input
        type="search"
        value={text}
        onChange={(e) => setText(e.target.value)}
        placeholder={placeholder}
        aria-label={placeholder}
        className="pl-9"
        maxLength={100}
        data-testid={testId}
      />
    </div>
  );
}
