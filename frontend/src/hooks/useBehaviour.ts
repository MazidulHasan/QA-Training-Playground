import { useAuth } from "@/auth/AuthProvider";
import { usePublicConfig } from "@/hooks/usePublicConfig";

/**
 * UI side of the Behaviour Controller. The backend decides what is on (`GET /config/public` →
 * `behaviour`); these hooks only read it, so every behaviour is switched from one place.
 */

/** True while the broken-mode UI defect `key` (e.g. "ui_price_rounding") is switched on. */
export function useUiDefect(key: string): boolean {
  const { data } = usePublicConfig();
  return Boolean(data?.behaviour?.ui_defects.includes(key));
}

/** True when the signed-in user is `persona` and persona behaviours are on (off in the clean profile). */
export function usePersonaBehaviour(persona: "problem_user" | "visual_user"): boolean {
  const { user } = useAuth();
  const { data } = usePublicConfig();
  return user?.persona === persona && data?.behaviour?.personas_enabled !== false;
}
