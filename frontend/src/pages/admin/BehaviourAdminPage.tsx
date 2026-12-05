import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Activity,
  Bug,
  DatabaseZap,
  Gauge,
  Plus,
  RefreshCw,
  ShieldCheck,
  Snail,
  Trash2,
  UsersRound,
  Zap,
  type LucideIcon,
} from "lucide-react";
import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { toast } from "sonner";

import { ApiError, errorMessage } from "@/api/client";
import { behaviourApi } from "@/api/endpoints";
import type {
  BehaviourEvent,
  BehaviourMode,
  BehaviourOverview,
  BehaviourProfile,
  ChaosConfig,
  DefectInfo,
  PersonaConfig,
  SlowConfig,
} from "@/api/types";
import { useAuth } from "@/auth/AuthProvider";
import { AdminPageHeader } from "@/components/admin/AdminCommon";
import { ConfirmDialog } from "@/components/common/ConfirmDialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { PageLoader } from "@/components/ui/spinner";
import { ErrorState } from "@/components/ui/states";
import { Switch } from "@/components/ui/switch";
import { cn, formatDateTime } from "@/lib/utils";

const OVERVIEW_KEY = ["admin", "behaviour"] as const;

const PROFILES: { name: BehaviourProfile; title: string; text: string; icon: LucideIcon }[] = [
  { name: "normal", title: "Normal", text: "No simulation. Persona behaviours on.", icon: Activity },
  { name: "slow", title: "Slow", text: "Every API response is delayed (1.5 s).", icon: Snail },
  { name: "unstable", title: "Unstable", text: "20% of API calls fail with 500, 5% time out.", icon: Zap },
  { name: "broken", title: "Broken", text: "Every intentional defect is switched on.", icon: Bug },
  { name: "clean", title: "Clean", text: "No simulation and personas behave normally. For repeatable runs.", icon: ShieldCheck },
];

const MODE_VARIANT: Record<BehaviourMode, "success" | "warning" | "danger" | "primary" | "neutral"> = {
  normal: "success",
  clean: "primary",
  slow: "warning",
  unstable: "danger",
  broken: "danger",
  custom: "warning",
};

/** Field-level message from a 422, else the general message. */
function problem(error: unknown): string {
  if (error instanceof ApiError && error.details[0]?.message) {
    const detail = error.details[0];
    return detail.field ? `${detail.field}: ${detail.message}` : detail.message;
  }
  return errorMessage(error);
}

function useBehaviourMutation<T>(mutationFn: (value: T) => Promise<BehaviourOverview>, success: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn,
    onSuccess: (overview) => {
      queryClient.setQueryData(OVERVIEW_KEY, overview);
      queryClient.invalidateQueries({ queryKey: ["config", "public"] });
      queryClient.invalidateQueries({ queryKey: ["admin", "behaviour-events"] });
      toast.success(success);
    },
    onError: (error) => toast.error(problem(error)),
  });
}

export function BehaviourAdminPage() {
  const { hasPermission } = useAuth();
  const canControl = hasPermission("behaviour:control");
  const overview = useQuery({ queryKey: OVERVIEW_KEY, queryFn: behaviourApi.overview, refetchInterval: 15_000 });

  return (
    <div>
      <AdminPageHeader
        title="Behaviour Controller"
        description="Simulate slow, unstable or broken conditions for training. Changes apply within a second, without a restart, and are written to the audit log."
        actions={
          overview.data && (
            <span className="flex items-center gap-2 text-sm whitespace-nowrap text-muted-foreground">
              Current mode
              <Badge variant={MODE_VARIANT[overview.data.mode]} className="text-sm" data-testid="behaviour-current-mode" data-mode={overview.data.mode}>
                {overview.data.mode}
              </Badge>
            </span>
          )
        }
      />
      {overview.isLoading ? (
        <PageLoader label="Loading behaviour configuration…" />
      ) : overview.isError ? (
        <ErrorState error={overview.error} onRetry={() => overview.refetch()} testId="behaviour-error" />
      ) : overview.data ? (
        <div className="space-y-6">
          {!canControl && (
            <p className="rounded-lg border border-border bg-muted px-4 py-3 text-sm text-muted-foreground" data-testid="behaviour-read-only">
              You can view the configuration but not change it (requires the <code>behaviour:control</code> permission).
            </p>
          )}
          <ProfilesCard overview={overview.data} canControl={canControl} />
          <div className="grid gap-6 xl:grid-cols-2">
            <SlowCard key={JSON.stringify(overview.data.slow)} config={overview.data.slow} canControl={canControl} />
            <ChaosCard key={JSON.stringify(overview.data.chaos)} config={overview.data.chaos} canControl={canControl} />
          </div>
          <BrokenCard
            key={overview.data.broken.defects.join(",")}
            catalog={overview.data.defects_catalog}
            active={overview.data.broken.defects}
            canControl={canControl}
          />
          <PersonasCard key={JSON.stringify(overview.data.personas)} overview={overview.data} canControl={canControl} />
          <EventsCard canControl={canControl} />
          <ResetCard allowed={overview.data.database_reset_allowed} canReset={canControl && hasPermission("database:reset")} />
          <p className="text-xs leading-relaxed text-muted-foreground" data-testid="behaviour-cli-hint">
            From the command line: <code>make profile-clean</code>, <code>make slow-on DELAY=2000</code>,{" "}
            <code>make api-slow ENDPOINT=/api/v1/products DELAY=3000</code>, <code>make chaos-on FAILURE_RATE=20</code>,{" "}
            <code>make broken-on</code>, <code>make behaviour</code>. Affected responses carry an <code>X-Simulated-Behaviour</code> header.
          </p>
        </div>
      ) : null}
    </div>
  );
}

function Section({ icon: Icon, title, description, children, testId }: { icon: LucideIcon; title: string; description: ReactNode; children: ReactNode; testId: string }) {
  return (
    <Card data-testid={testId}>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Icon className="size-5 text-admin-accent" aria-hidden /> {title}
        </CardTitle>
        <CardDescription>{description}</CardDescription>
      </CardHeader>
      <CardContent>{children}</CardContent>
    </Card>
  );
}

// --- Profiles -----------------------------------------------------------------------------------
function ProfilesCard({ overview, canControl }: { overview: BehaviourOverview; canControl: boolean }) {
  const apply = useBehaviourMutation((name: BehaviourProfile) => behaviourApi.applyProfile(name), "Profile applied.");
  return (
    <Section icon={Gauge} title="Profiles" description="A profile replaces the whole configuration, so applying it always gives the same environment." testId="behaviour-profiles">
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
        {PROFILES.map(({ name, title, text, icon: Icon }) => {
          const active = overview.mode === name;
          return (
            <div
              key={name}
              className={cn(
                "flex flex-col gap-3 rounded-xl border p-4 transition-colors",
                active ? "border-admin-accent bg-emerald-50 ring-1 ring-admin-accent" : "border-border bg-card",
              )}
              data-testid={`profile-${name}`}
              data-active={active}
            >
              <p className="flex items-center gap-2 font-semibold">
                <Icon className="size-4.5 text-admin-accent" aria-hidden /> {title}
              </p>
              <p className="flex-1 text-sm text-muted-foreground">{text}</p>
              <Button
                size="sm"
                variant={active ? "secondary" : "outline"}
                disabled={!canControl || apply.isPending}
                onClick={() => apply.mutate(name)}
                data-testid={`profile-${name}-apply`}
              >
                {active ? "Re-apply" : "Apply"}
              </Button>
            </div>
          );
        })}
      </div>
      {overview.mode === "custom" && (
        <p className="mt-3 text-sm text-warning" data-testid="behaviour-custom-note">
          Several modes are combined (custom). Apply a profile to return to a known state.
        </p>
      )}
    </Section>
  );
}

// --- Endpoint table (shared by slow and chaos) ----------------------------------------------------
function EndpointTable({
  rows,
  onChange,
  unit,
  max,
  disabled,
  testId,
}: {
  rows: [string, number][];
  onChange: (rows: [string, number][]) => void;
  unit: string;
  max: number;
  disabled: boolean;
  testId: string;
}) {
  return (
    <div className="space-y-2" data-testid={testId}>
      {rows.map(([path, value], index) => (
        <div key={index} className="flex items-center gap-2" data-testid={`${testId}-row-${index}`}>
          <Input
            value={path}
            placeholder="/api/v1/products"
            aria-label="Endpoint path"
            disabled={disabled}
            onChange={(e) => onChange(rows.map((row, i) => (i === index ? [e.target.value, row[1]] : row)))}
            data-testid={`${testId}-path-${index}`}
          />
          <Input
            type="number"
            min={0}
            max={max}
            value={value}
            aria-label={unit}
            className="w-28"
            disabled={disabled}
            onChange={(e) => onChange(rows.map((row, i) => (i === index ? [row[0], Number(e.target.value)] : row)))}
            data-testid={`${testId}-value-${index}`}
          />
          <span className="w-8 text-xs text-muted-foreground">{unit}</span>
          <Button
            type="button"
            size="icon"
            variant="ghost"
            aria-label="Remove endpoint"
            disabled={disabled}
            onClick={() => onChange(rows.filter((_, i) => i !== index))}
            data-testid={`${testId}-remove-${index}`}
          >
            <Trash2 />
          </Button>
        </div>
      ))}
      <Button type="button" size="sm" variant="outline" disabled={disabled} onClick={() => onChange([...rows, ["/api/v1/", 0]])} data-testid={`${testId}-add`}>
        <Plus /> Add endpoint
      </Button>
    </div>
  );
}

function NumberField({ id, label, value, onChange, max, min = 0, hint, disabled }: { id: string; label: string; value: number; onChange: (v: number) => void; max: number; min?: number; hint?: string; disabled: boolean }) {
  return (
    <FormField id={id} label={label} hint={hint} testId={id}>
      <Input id={id} type="number" min={min} max={max} value={value} disabled={disabled} onChange={(e) => onChange(Number(e.target.value))} data-testid={id} />
    </FormField>
  );
}

// --- Slow -----------------------------------------------------------------------------------------
function SlowCard({ config, canControl }: { config: SlowConfig; canControl: boolean }) {
  const [draft, setDraft] = useState(config);
  const [endpoints, setEndpoints] = useState<[string, number][]>(Object.entries(config.endpoint_delays));
  const save = useBehaviourMutation(behaviourApi.updateSlow, "Latency settings saved.");

  function submit(event: FormEvent) {
    event.preventDefault();
    save.mutate({ ...draft, endpoint_delays: Object.fromEntries(endpoints.filter(([path]) => path.trim())) });
  }

  return (
    <Section icon={Snail} title="Slow mode (latency)" description="Delays add up. Health checks and this page are never slowed down." testId="behaviour-slow">
      <form onSubmit={submit} className="space-y-4">
        <div className="grid gap-4 sm:grid-cols-3">
          <NumberField id="slow-global" label="Global delay (ms)" hint="Every backend response" value={draft.global_delay_ms} max={60000} disabled={!canControl} onChange={(v) => setDraft({ ...draft, global_delay_ms: v })} />
          <NumberField id="slow-api" label="API delay (ms)" hint="Every /api request" value={draft.api_delay_ms} max={60000} disabled={!canControl} onChange={(v) => setDraft({ ...draft, api_delay_ms: v })} />
          <NumberField id="slow-db" label="Database delay (ms)" hint="Before the first query" value={draft.db_delay_ms} max={60000} disabled={!canControl} onChange={(v) => setDraft({ ...draft, db_delay_ms: v })} />
        </div>
        <div className="space-y-2">
          <p className="text-sm font-medium">Per-endpoint delays</p>
          <EndpointTable rows={endpoints} onChange={setEndpoints} unit="ms" max={60000} disabled={!canControl} testId="slow-endpoints" />
        </div>
        <div className="flex gap-2">
          <Button type="submit" disabled={!canControl || save.isPending} data-testid="slow-save">
            Save latency
          </Button>
          <Button
            type="button"
            variant="outline"
            disabled={!canControl || save.isPending}
            onClick={() => save.mutate({ global_delay_ms: 0, api_delay_ms: 0, db_delay_ms: 0, endpoint_delays: {} })}
            data-testid="slow-off"
          >
            Turn off
          </Button>
        </div>
      </form>
    </Section>
  );
}

// --- Chaos ----------------------------------------------------------------------------------------
function ChaosCard({ config, canControl }: { config: ChaosConfig; canControl: boolean }) {
  const [draft, setDraft] = useState(config);
  const [seed, setSeed] = useState(config.seed === null ? "" : String(config.seed));
  const [endpoints, setEndpoints] = useState<[string, number][]>(Object.entries(config.endpoint_failures));
  const save = useBehaviourMutation(behaviourApi.updateChaos, "Failure injection saved.");

  function submit(event: FormEvent) {
    event.preventDefault();
    save.mutate({
      ...draft,
      seed: seed.trim() === "" ? null : Number(seed),
      endpoint_failures: Object.fromEntries(endpoints.filter(([path]) => path.trim())),
    });
  }

  return (
    <Section icon={Zap} title="Unstable mode (failures)" description="Simulated 500 errors and timeouts on /api requests. This page always keeps working." testId="behaviour-chaos">
      <form onSubmit={submit} className="space-y-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <NumberField id="chaos-failure-rate" label="Failure rate (%)" hint="500 INTERNAL_ERROR" value={draft.failure_rate} max={100} disabled={!canControl} onChange={(v) => setDraft({ ...draft, failure_rate: v })} />
          <NumberField id="chaos-timeout-rate" label="Timeout rate (%)" hint="504 after the timeout" value={draft.timeout_rate} max={100} disabled={!canControl} onChange={(v) => setDraft({ ...draft, timeout_rate: v })} />
          <NumberField id="chaos-timeout-ms" label="Timeout (ms)" value={draft.timeout_ms} min={100} max={120000} disabled={!canControl} onChange={(v) => setDraft({ ...draft, timeout_ms: v })} />
          <FormField id="chaos-seed" label="Random seed" hint="Optional: repeatable failure sequence" testId="chaos-seed">
            <Input id="chaos-seed" type="number" value={seed} disabled={!canControl} onChange={(e) => setSeed(e.target.value)} placeholder="none" data-testid="chaos-seed" />
          </FormField>
        </div>
        <Checkbox
          id="chaos-after-processing"
          label="Fail after processing (the request changes data, then the client gets a 500)"
          checked={draft.fail_after_processing}
          disabled={!canControl}
          onChange={(e) => setDraft({ ...draft, fail_after_processing: e.target.checked })}
          data-testid="chaos-after-processing"
        />
        <div className="space-y-2">
          <p className="text-sm font-medium">Per-endpoint failure rates</p>
          <EndpointTable rows={endpoints} onChange={setEndpoints} unit="%" max={100} disabled={!canControl} testId="chaos-endpoints" />
        </div>
        <div className="flex gap-2">
          <Button type="submit" disabled={!canControl || save.isPending} data-testid="chaos-save">
            Save failures
          </Button>
          <Button
            type="button"
            variant="outline"
            disabled={!canControl || save.isPending}
            onClick={() =>
              save.mutate({ failure_rate: 0, timeout_rate: 0, timeout_ms: 10000, endpoint_failures: {}, fail_after_processing: false, seed: null })
            }
            data-testid="chaos-off"
          >
            Turn off
          </Button>
        </div>
      </form>
    </Section>
  );
}

// --- Broken ---------------------------------------------------------------------------------------
function BrokenCard({ catalog, active, canControl }: { catalog: DefectInfo[]; active: string[]; canControl: boolean }) {
  const [selected, setSelected] = useState<Set<string>>(new Set(active));
  const save = useBehaviourMutation(behaviourApi.updateBroken, "Defects saved.");
  const toggle = (key: string) =>
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });

  return (
    <Section icon={Bug} title="Broken mode (intentional defects)" description="Realistic bugs for students to find. API defects change backend results; UI defects change the web app." testId="behaviour-broken">
      <div className="grid gap-6 lg:grid-cols-2">
        {(["api", "ui"] as const).map((layer) => (
          <div key={layer} className="space-y-3">
            <p className="text-sm font-semibold">{layer === "api" ? "API / business defects" : "UI defects"}</p>
            {catalog
              .filter((d) => d.layer === layer)
              .map((defect) => (
                <label
                  key={defect.key}
                  htmlFor={`defect-${defect.key}`}
                  className={cn("flex cursor-pointer gap-3 rounded-lg border p-3", selected.has(defect.key) ? "border-danger bg-danger-soft" : "border-border")}
                  data-testid={`defect-${defect.key}`}
                  data-active={active.includes(defect.key)}
                >
                  <input
                    id={`defect-${defect.key}`}
                    type="checkbox"
                    className="mt-1 size-4 accent-primary"
                    checked={selected.has(defect.key)}
                    disabled={!canControl}
                    onChange={() => toggle(defect.key)}
                    data-testid={`defect-${defect.key}-checkbox`}
                  />
                  <span className="space-y-0.5">
                    <span className="block text-sm font-medium">{defect.title}</span>
                    <span className="block text-xs text-muted-foreground">{defect.symptom}</span>
                    <code className="block text-[11px] text-muted-foreground">{defect.key}</code>
                  </span>
                </label>
              ))}
          </div>
        ))}
      </div>
      <div className="mt-4 flex flex-wrap gap-2">
        <Button disabled={!canControl || save.isPending} onClick={() => save.mutate([...selected])} data-testid="broken-save">
          Save defects
        </Button>
        <Button variant="outline" disabled={!canControl} onClick={() => setSelected(new Set(catalog.map((d) => d.key)))} data-testid="broken-select-all">
          Select all
        </Button>
        <Button variant="outline" disabled={!canControl || save.isPending} onClick={() => save.mutate([])} data-testid="broken-off">
          Turn all off
        </Button>
      </div>
    </Section>
  );
}

// --- Personas -------------------------------------------------------------------------------------
function PersonasCard({ overview, canControl }: { overview: BehaviourOverview; canControl: boolean }) {
  const [draft, setDraft] = useState<PersonaConfig>(overview.personas);
  const save = useBehaviourMutation(behaviourApi.updatePersonas, "Persona settings saved.");

  return (
    <Section icon={UsersRound} title="Persona behaviours" description="Deterministic behaviours of the demo accounts. Off in the clean profile, where every account behaves like standard_user." testId="behaviour-personas">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end">
        <label className="flex items-center gap-3 text-sm font-medium" htmlFor="personas-enabled">
          <Switch
            id="personas-enabled"
            checked={draft.enabled}
            disabled={!canControl}
            onCheckedChange={(enabled) => setDraft({ ...draft, enabled })}
            data-testid="personas-enabled"
          />
          Persona behaviours {draft.enabled ? "on" : "off"}
        </label>
        <div className="sm:w-64">
          <NumberField
            id="personas-glitch-delay"
            label="performance_glitch_user delay (ms)"
            value={draft.performance_glitch_delay_ms}
            max={30000}
            disabled={!canControl}
            onChange={(v) => setDraft({ ...draft, performance_glitch_delay_ms: v })}
          />
        </div>
        <Button disabled={!canControl || save.isPending} onClick={() => save.mutate(draft)} data-testid="personas-save">
          Save personas
        </Button>
      </div>
      <div className="mt-5 overflow-x-auto">
        <table className="w-full text-sm" data-testid="persona-behaviours">
          <thead>
            <tr className="border-b border-border text-left text-xs text-muted-foreground uppercase">
              <th className="py-2 pr-4 font-medium">Persona</th>
              <th className="py-2 pr-4 font-medium">Layer</th>
              <th className="py-2 font-medium">Behaviour</th>
            </tr>
          </thead>
          <tbody>
            {overview.persona_behaviours.map((b, index) => (
              <tr key={index} className="border-b border-border last:border-0" data-testid={`persona-behaviour-${b.persona}`}>
                <td className="py-2 pr-4 font-mono text-xs">{b.persona}</td>
                <td className="py-2 pr-4">
                  <Badge variant={b.layer === "ui" ? "primary" : "neutral"}>{b.layer}</Badge>
                </td>
                <td className="py-2 text-muted-foreground">{b.summary}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Section>
  );
}

// --- Events ---------------------------------------------------------------------------------------
const KIND_VARIANT: Record<BehaviourEvent["kind"], "warning" | "danger" | "primary" | "neutral"> = {
  slow: "warning",
  chaos: "danger",
  defect: "danger",
  persona: "primary",
};

function EventsCard({ canControl }: { canControl: boolean }) {
  const queryClient = useQueryClient();
  const events = useQuery({ queryKey: ["admin", "behaviour-events"], queryFn: () => behaviourApi.events(50), refetchInterval: 5_000 });
  const clear = useMutation({
    mutationFn: behaviourApi.clearEvents,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["admin", "behaviour-events"] }),
    onError: (error) => toast.error(errorMessage(error)),
  });

  return (
    <Section
      icon={Activity}
      title="Recent simulated effects"
      description="The last 50 requests affected by the simulation (refreshes every 5 s). Search the audit log or the server log by request id."
      testId="behaviour-events"
    >
      <div className="mb-3 flex gap-2">
        <Button size="sm" variant="outline" onClick={() => events.refetch()} data-testid="behaviour-events-refresh">
          <RefreshCw /> Refresh
        </Button>
        <Button size="sm" variant="outline" disabled={!canControl || clear.isPending} onClick={() => clear.mutate()} data-testid="behaviour-events-clear">
          <Trash2 /> Clear
        </Button>
      </div>
      {events.isError ? (
        <ErrorState error={events.error} onRetry={() => events.refetch()} />
      ) : !events.data?.length ? (
        <p className="text-sm text-muted-foreground" data-testid="behaviour-events-empty">
          No simulated effects yet.
        </p>
      ) : (
        <div className="max-h-96 overflow-auto rounded-lg border border-border">
          <table className="w-full text-sm" data-testid="behaviour-events-table">
            <thead className="sticky top-0 bg-muted">
              <tr className="text-left text-xs text-muted-foreground uppercase">
                <th className="px-3 py-2 font-medium">Time</th>
                <th className="px-3 py-2 font-medium">Effect</th>
                <th className="px-3 py-2 font-medium">Request</th>
                <th className="px-3 py-2 font-medium">Request id</th>
              </tr>
            </thead>
            <tbody>
              {events.data.map((event, index) => (
                <tr key={`${event.at}-${index}`} className="border-t border-border" data-testid="behaviour-event" data-kind={event.kind}>
                  <td className="px-3 py-2 whitespace-nowrap text-muted-foreground">{formatDateTime(event.at)}</td>
                  <td className="px-3 py-2">
                    <Badge variant={KIND_VARIANT[event.kind]}>{event.label}</Badge>
                  </td>
                  <td className="px-3 py-2 font-mono text-xs">
                    {event.method} {event.path}
                  </td>
                  <td className="px-3 py-2 font-mono text-xs text-muted-foreground">{event.request_id}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Section>
  );
}

// --- Database reset -------------------------------------------------------------------------------
function ResetCard({ allowed, canReset }: { allowed: boolean; canReset: boolean }) {
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState("");
  useEffect(() => {
    if (!open) setTyped("");
  }, [open]);
  const reset = useMutation({
    mutationFn: behaviourApi.resetDatabase,
    onSuccess: (result) => {
      setOpen(false);
      queryClient.invalidateQueries();
      toast.success(`${result.message} ${result.counts.products} products, ${result.counts.orders} orders.`);
    },
    onError: (error) => toast.error(errorMessage(error)),
  });

  return (
    <Section
      icon={DatabaseZap}
      title="Reset test data"
      description="Recreate the database with the original, deterministic seed data. Every setting returns to its default and every session is revoked."
      testId="behaviour-reset"
    >
      {!allowed && (
        <p className="mb-3 text-sm text-muted-foreground" data-testid="behaviour-reset-disabled">
          Disabled on this environment (<code>ALLOW_DESTRUCTIVE_OPERATIONS=false</code> or production).
        </p>
      )}
      <Button variant="danger" disabled={!allowed || !canReset} onClick={() => setOpen(true)} data-testid="behaviour-reset-open">
        <DatabaseZap /> Reset database
      </Button>
      <ConfirmDialog
        open={open}
        onOpenChange={setOpen}
        title="Reset the database?"
        description="All orders, users and changes made since the last reset are deleted. Type RESET to confirm."
        confirmLabel="Reset database"
        destructive
        pending={reset.isPending}
        confirmDisabled={typed !== "RESET"}
        onConfirm={() => reset.mutate()}
        testId="behaviour-reset-dialog"
      >
        <Input value={typed} onChange={(e) => setTyped(e.target.value)} placeholder="RESET" aria-label="Type RESET to confirm" data-testid="behaviour-reset-confirm-input" />
      </ConfirmDialog>
    </Section>
  );
}
