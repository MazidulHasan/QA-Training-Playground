import { ShieldX } from "lucide-react";
import type { ReactNode } from "react";
import { Link } from "react-router";

import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/states";
import { useAuth } from "./AuthProvider";
import { RequireAuth } from "./RequireAuth";

/**
 * Hides a page from users without the permission. This is only a convenience: the API enforces
 * the same permission, which is what the security of the back office relies on.
 */
export function RequirePermission({ permission, children }: { permission: string; children: ReactNode }) {
  return (
    <RequireAuth>
      <PermissionGate permission={permission}>{children}</PermissionGate>
    </RequireAuth>
  );
}

function PermissionGate({ permission, children }: { permission: string; children: ReactNode }) {
  const { hasPermission } = useAuth();
  if (hasPermission(permission)) return <>{children}</>;
  return (
    <EmptyState
      icon={ShieldX}
      title="Access denied"
      description={
        <>
          Your account does not have the <code>{permission}</code> permission needed for this page.
        </>
      }
      testId="access-denied"
      action={
        <Button asChild variant="outline">
          <Link to="/">Back to the store</Link>
        </Button>
      }
    />
  );
}
