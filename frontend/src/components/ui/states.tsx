import { AlertOctagon, Inbox, type LucideIcon } from "lucide-react";
import type { ReactNode } from "react";

import { ApiError, errorMessage } from "@/api/client";
import { cn } from "@/lib/utils";
import { Button } from "./button";

interface EmptyStateProps {
  title: string;
  description?: ReactNode;
  icon?: LucideIcon;
  action?: ReactNode;
  testId?: string;
  className?: string;
}

export function EmptyState({ title, description, icon: Icon = Inbox, action, testId = "empty-state", className }: EmptyStateProps) {
  return (
    <div
      className={cn("flex flex-col items-center justify-center gap-3 px-6 py-14 text-center", className)}
      data-testid={testId}
    >
      <span className="flex size-12 items-center justify-center rounded-full bg-muted text-muted-foreground">
        <Icon className="size-6" aria-hidden />
      </span>
      <div className="space-y-1">
        <p className="font-semibold">{title}</p>
        {description && <p className="max-w-md text-sm text-muted-foreground">{description}</p>}
      </div>
      {action}
    </div>
  );
}

interface ErrorStateProps {
  error: unknown;
  onRetry?: () => void;
  title?: string;
  testId?: string;
}

/** Shows an API error with its request id, which testers can look up in the logs. */
export function ErrorState({ error, onRetry, title = "Something went wrong", testId = "error-state" }: ErrorStateProps) {
  const requestId = error instanceof ApiError ? error.requestId : null;
  return (
    <div className="flex flex-col items-center justify-center gap-3 px-6 py-14 text-center" role="alert" data-testid={testId}>
      <span className="flex size-12 items-center justify-center rounded-full bg-danger-soft text-danger">
        <AlertOctagon className="size-6" aria-hidden />
      </span>
      <div className="space-y-1">
        <p className="font-semibold">{title}</p>
        <p className="max-w-md text-sm text-muted-foreground" data-testid={`${testId}-message`}>
          {errorMessage(error)}
        </p>
        {requestId && (
          <p className="text-xs text-muted-foreground">
            Request ID: <code data-testid={`${testId}-request-id`}>{requestId}</code>
          </p>
        )}
      </div>
      {onRetry && (
        <Button variant="outline" size="sm" onClick={onRetry} data-testid={`${testId}-retry`}>
          Try again
        </Button>
      )}
    </div>
  );
}
