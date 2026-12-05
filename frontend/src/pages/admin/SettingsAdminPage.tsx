import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Database, RotateCcw, SlidersHorizontal, Store, ToggleLeft } from "lucide-react";
import { useState, type FormEvent } from "react";
import { Link } from "react-router";
import { toast } from "sonner";

import { ApiError, errorMessage } from "@/api/client";
import { adminApi } from "@/api/endpoints";
import type { AppSetting } from "@/api/types";
import { useAuth } from "@/auth/AuthProvider";
import { AdminPageHeader } from "@/components/admin/AdminCommon";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { PageLoader } from "@/components/ui/spinner";
import { ErrorState } from "@/components/ui/states";
import { Switch } from "@/components/ui/switch";
import { formatDateTime } from "@/lib/utils";

/** Sections shown here. Behaviour settings belong to the Behaviour Controller. */
const SECTIONS = [
  { category: "features", title: "Feature flags", description: "Turn whole areas of the application on or off.", icon: ToggleLeft },
  { category: "sql_practice", title: "SQL Practice", description: "Limits applied to every statement students run.", icon: Database },
  { category: "store", title: "Store rules", description: "Business rules used by the cart, returns and inventory.", icon: Store },
] as const;

const LABELS: Record<string, string> = {
  "features.sql_practice_enabled": "SQL Practice",
  "features.registration_enabled": "Customer registration",
  "features.reviews_enabled": "Product reviews",
  "sql_practice.read_only": "Read-only mode",
  "sql_practice.max_rows": "Maximum rows per result",
  "sql_practice.timeout_ms": "Statement timeout (ms)",
  "store.low_stock_threshold_default": "Default low-stock threshold",
  "store.return_window_days": "Return window (days)",
  "store.max_quantity_per_item": "Maximum quantity per cart line",
};

/** Test id fragment: dots are awkward in CSS selectors, so they become dashes. */
const slug = (key: string) => key.replace(/[._]/g, "-");

export function SettingsAdminPage() {
  const { hasPermission } = useAuth();
  const canEdit = hasPermission("settings:write");
  const settings = useQuery({ queryKey: ["admin", "settings"], queryFn: () => adminApi.settings() });

  return (
    <div>
      <AdminPageHeader
        title="Settings"
        description="Runtime configuration. Changes apply immediately, without a restart, and are written to the audit log."
      />
      {settings.isLoading ? (
        <PageLoader label="Loading settings…" />
      ) : settings.isError ? (
        <ErrorState error={settings.error} onRetry={() => settings.refetch()} testId="settings-error" />
      ) : (
        <div className="space-y-6">
          {SECTIONS.map(({ category, title, description, icon: Icon }) => (
            <Card key={category} data-testid={`settings-section-${slug(category)}`}>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <Icon className="size-5 text-admin-accent" aria-hidden /> {title}
                </CardTitle>
                <CardDescription>{description}</CardDescription>
              </CardHeader>
              <CardContent className="divide-y divide-border p-0">
                {settings.data
                  ?.filter((s) => s.category === category)
                  .map((setting) => <SettingRow key={setting.key} setting={setting} canEdit={canEdit && setting.editable} />)}
              </CardContent>
            </Card>
          ))}
          <p className="text-xs leading-relaxed text-muted-foreground" data-testid="settings-cli-hint">
            <SlidersHorizontal className="mr-1.5 inline size-3.5 align-[-2px]" aria-hidden />
            From the command line: <code>make sql-on</code>, <code>make sql-off</code>, <code>make settings</code>,{" "}
            <code>make setting KEY=… VALUE=…</code>. Slow, unstable and broken modes live in{" "}
            <Link to="/admin/behaviour" className="font-medium text-primary hover:underline" data-testid="settings-behaviour-link">
              Behaviour
            </Link>
            .
          </p>
        </div>
      )}
    </div>
  );
}

function SettingRow({ setting, canEdit }: { setting: AppSetting; canEdit: boolean }) {
  const queryClient = useQueryClient();
  const id = slug(setting.key);
  const [draft, setDraft] = useState(String(setting.value));
  const [fieldError, setFieldError] = useState<string | null>(null);

  const onSaved = (saved: AppSetting, verb: string) => {
    queryClient.setQueryData<AppSetting[]>(["admin", "settings"], (list) => list?.map((s) => (s.key === saved.key ? saved : s)));
    // Public flags drive the storefront (e.g. the SQL Practice link).
    queryClient.invalidateQueries({ queryKey: ["config", "public"] });
    queryClient.invalidateQueries({ queryKey: ["sql"] });
    setDraft(String(saved.value));
    setFieldError(null);
    toast.success(`${LABELS[saved.key] ?? saved.key} ${verb}.`);
  };
  const onError = (error: unknown) => {
    const message = error instanceof ApiError && error.details[0]?.message ? error.details[0].message : errorMessage(error);
    setFieldError(message);
    toast.error(errorMessage(error));
  };

  const update = useMutation({
    mutationFn: (value: unknown) => adminApi.updateSetting(setting.key, value),
    onSuccess: (saved) => onSaved(saved, typeof saved.value === "boolean" ? (saved.value ? "enabled" : "disabled") : "saved"),
    onError,
  });
  const reset = useMutation({
    mutationFn: () => adminApi.resetSetting(setting.key),
    onSuccess: (saved) => onSaved(saved, "reset to default"),
    onError,
  });

  const isBoolean = typeof setting.default === "boolean";

  function submit(event: FormEvent) {
    event.preventDefault();
    const value = Number(draft);
    if (draft.trim() === "" || !Number.isInteger(value)) {
      setFieldError("Enter a whole number.");
      return;
    }
    update.mutate(value);
  }

  return (
    <div
      className="flex flex-col gap-3 px-6 py-4 sm:flex-row sm:items-center sm:justify-between"
      data-testid={`setting-row-${id}`}
      data-key={setting.key}
      data-value={JSON.stringify(setting.value)}
    >
      <div className="min-w-0 space-y-0.5">
        <p className="font-medium" id={`setting-label-${id}`}>
          {LABELS[setting.key] ?? setting.key}
        </p>
        <p className="text-sm text-muted-foreground">{setting.description}</p>
        <p className="text-xs text-muted-foreground">
          <code>{setting.key}</code> · default {JSON.stringify(setting.default)}
          {setting.updated_by && !setting.is_default && (
            <span data-testid={`setting-updated-${id}`}>
              {" "}
              · changed by {setting.updated_by}
              {setting.updated_at && ` on ${formatDateTime(setting.updated_at)}`}
            </span>
          )}
        </p>
        {fieldError && (
          <p className="text-sm text-danger" role="alert" data-testid={`setting-error-${id}`}>
            {fieldError}
          </p>
        )}
      </div>
      <div className="flex shrink-0 items-center gap-2">
        {!setting.is_default && canEdit && (
          <Button
            variant="ghost"
            size="sm"
            onClick={() => reset.mutate()}
            disabled={reset.isPending}
            data-testid={`setting-reset-${id}`}
          >
            <RotateCcw /> Reset
          </Button>
        )}
        {isBoolean ? (
          <Switch
            checked={setting.value === true}
            onCheckedChange={(checked) => update.mutate(checked)}
            disabled={!canEdit || update.isPending}
            aria-labelledby={`setting-label-${id}`}
            data-testid={`setting-toggle-${id}`}
          />
        ) : (
          <form onSubmit={submit} className="flex items-center gap-2">
            <Input
              type="number"
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              disabled={!canEdit}
              aria-labelledby={`setting-label-${id}`}
              aria-invalid={fieldError ? true : undefined}
              className="w-28"
              data-testid={`setting-input-${id}`}
            />
            {canEdit && (
              <Button
                type="submit"
                size="sm"
                variant="outline"
                disabled={update.isPending || draft === String(setting.value)}
                data-testid={`setting-save-${id}`}
              >
                Save
              </Button>
            )}
          </form>
        )}
      </div>
    </div>
  );
}
