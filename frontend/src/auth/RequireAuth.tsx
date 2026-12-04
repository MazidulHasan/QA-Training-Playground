import type { ReactNode } from "react";
import { Navigate, useLocation } from "react-router";

import { PageLoader } from "@/components/ui/spinner";
import { useAuth } from "./AuthProvider";

/** Renders children only for signed-in users; otherwise redirects to /login and comes back afterwards. */
export function RequireAuth({ children }: { children: ReactNode }) {
  const { status } = useAuth();
  const location = useLocation();

  if (status === "loading") return <PageLoader label="Checking your session…" />;
  if (status === "anonymous") {
    return <Navigate to="/login" replace state={{ from: `${location.pathname}${location.search}` }} />;
  }
  return <>{children}</>;
}
