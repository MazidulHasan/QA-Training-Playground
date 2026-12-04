import { useQuery } from "@tanstack/react-query";
import { CheckCircle2, Database, ToggleRight, XCircle } from "lucide-react";

import { systemApi } from "@/api/endpoints";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Spinner } from "@/components/ui/spinner";
import { usePublicConfig } from "@/hooks/usePublicConfig";

const FLAG_LABELS: Record<string, string> = {
  "features.sql_practice_enabled": "SQL Practice",
  "features.registration_enabled": "Registration",
  "features.reviews_enabled": "Product reviews",
};

/** Environment information for testers: backend readiness and runtime feature flags. */
export function StatusPage() {
  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight" data-testid="status-heading">
          System status
        </h1>
        <p className="text-sm text-muted-foreground">Live health of the playground and its runtime settings.</p>
      </div>
      <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
        <SystemStatusCard />
        <FeatureFlagsCard />
      </div>
    </div>
  );
}

function StatusRow({ label, ok, value, testId }: { label: string; ok: boolean; value: string; testId: string }) {
  return (
    <li className="flex items-center justify-between py-2.5" data-testid={testId}>
      <span className="text-sm text-muted-foreground">{label}</span>
      <span className="flex items-center gap-1.5 text-sm font-medium" data-testid={`${testId}-value`}>
        {ok ? <CheckCircle2 className="size-4 text-success" aria-hidden /> : <XCircle className="size-4 text-danger" aria-hidden />}
        {value}
      </span>
    </li>
  );
}

function SystemStatusCard() {
  const { data, isLoading, isError } = useQuery({
    queryKey: ["health", "ready"],
    queryFn: systemApi.readiness,
    refetchInterval: 30_000,
  });

  return (
    <Card data-testid="system-status">
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Database className="size-5 text-primary" aria-hidden /> System status
        </CardTitle>
        <CardDescription>Live readiness of the backend and database.</CardDescription>
      </CardHeader>
      <CardContent>
        {isLoading ? (
          <Spinner />
        ) : isError || !data ? (
          <ul className="divide-y divide-border">
            <StatusRow label="Backend API" ok={false} value="Unavailable" testId="status-api" />
          </ul>
        ) : (
          <ul className="divide-y divide-border">
            <StatusRow label="Backend API" ok value="Online" testId="status-api" />
            <StatusRow label="Database" ok={data.database === "ok"} value={data.database === "ok" ? "Connected" : "Unreachable"} testId="status-database" />
            <StatusRow
              label="Schema migrations"
              ok={data.migrations_current}
              value={data.migrations_current ? `Up to date (${data.schema_revision})` : "Pending"}
              testId="status-migrations"
            />
          </ul>
        )}
      </CardContent>
    </Card>
  );
}

function FeatureFlagsCard() {
  const { data, isLoading } = usePublicConfig();

  return (
    <Card data-testid="feature-flags">
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <ToggleRight className="size-5 text-primary" aria-hidden /> Feature flags
        </CardTitle>
        <CardDescription>Runtime settings from the database. They change without a restart.</CardDescription>
      </CardHeader>
      <CardContent>
        {isLoading || !data ? (
          <Spinner />
        ) : (
          <ul className="divide-y divide-border">
            {Object.entries(FLAG_LABELS).map(([key, label]) => {
              const enabled = data.settings[key] === true;
              return (
                <li key={key} className="flex items-center justify-between py-2.5" data-testid={`flag-${key}`}>
                  <span className="text-sm text-muted-foreground">{label}</span>
                  <Badge variant={enabled ? "success" : "neutral"} data-testid={`flag-${key}-value`}>
                    {enabled ? "Enabled" : "Disabled"}
                  </Badge>
                </li>
              );
            })}
            <li className="flex items-center justify-between py-2.5" data-testid="flag-behaviour-mode">
              <span className="text-sm text-muted-foreground">Behaviour mode</span>
              <Badge variant="primary">{String(data.settings["behaviour.mode"] ?? "normal")}</Badge>
            </li>
          </ul>
        )}
      </CardContent>
    </Card>
  );
}
