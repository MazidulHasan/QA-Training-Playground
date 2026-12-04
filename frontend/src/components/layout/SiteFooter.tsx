import { usePublicConfig } from "@/hooks/usePublicConfig";

export function SiteFooter() {
  const { data } = usePublicConfig();
  return (
    <footer className="border-t border-border bg-card" data-testid="site-footer">
      <div className="mx-auto flex max-w-7xl flex-col gap-2 px-4 py-6 text-xs text-muted-foreground sm:flex-row sm:items-center sm:justify-between sm:px-6 lg:px-8">
        <p>QA Automation Training Playground: a practice store. No real orders, payments or deliveries.</p>
        <p data-testid="app-version">{data ? `v${data.version}` : ""}</p>
      </div>
    </footer>
  );
}
