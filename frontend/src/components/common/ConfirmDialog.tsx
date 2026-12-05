import type { ReactNode } from "react";

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent } from "@/components/ui/dialog";

interface ConfirmDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description: ReactNode;
  confirmLabel?: string;
  destructive?: boolean;
  pending?: boolean;
  /** Keeps the confirm button disabled, e.g. until a confirmation word is typed. */
  confirmDisabled?: boolean;
  onConfirm: () => void;
  children?: ReactNode;
  testId?: string;
}

export function ConfirmDialog({
  open,
  onOpenChange,
  title,
  description,
  confirmLabel = "Confirm",
  destructive = false,
  pending = false,
  confirmDisabled = false,
  onConfirm,
  children,
  testId = "confirm-dialog",
}: ConfirmDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        title={title}
        description={description}
        size="sm"
        data-testid={testId}
        footer={
          <>
            <Button variant="outline" onClick={() => onOpenChange(false)} data-testid={`${testId}-cancel`}>
              Cancel
            </Button>
            <Button
              variant={destructive ? "danger" : "primary"}
              onClick={onConfirm}
              disabled={pending || confirmDisabled}
              data-testid={`${testId}-confirm`}
            >
              {pending ? "Working…" : confirmLabel}
            </Button>
          </>
        }
      >
        {children}
      </DialogContent>
    </Dialog>
  );
}
