import { FlaskConical } from "lucide-react";

import { usePublicConfig } from "@/hooks/usePublicConfig";
import { cn } from "@/lib/utils";

/** Thin top bar that always tells testers which environment and behaviour mode they are in. */
export function EnvironmentBar() {
  const { data } = usePublicConfig();
  const mode = (data?.settings["behaviour.mode"] as string | undefined) ?? "normal";
  const abnormal = mode !== "normal" && mode !== "clean";

  return (
    <div
      className={cn(
        "flex items-center justify-center gap-2 px-4 py-1.5 text-xs font-medium",
        abnormal ? "bg-warning text-white" : "bg-slate-900 text-slate-200",
      )}
      data-testid="environment-bar"
    >
      <FlaskConical className="size-3.5" aria-hidden />
      <span>
        Training environment
        {data && (
          <>
            {" · "}
            <span data-testid="environment-name">{data.environment}</span>
            {" · Behaviour mode: "}
            <span className="font-semibold" data-testid="behaviour-mode">{mode}</span>
          </>
        )}
      </span>
    </div>
  );
}
