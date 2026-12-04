import type { OrderStatus, PaymentStatus, ReturnStatus, ReviewStatus, StockStatus } from "@/api/types";
import { Badge } from "@/components/ui/badge";
import {
  ORDER_STATUS_TONE,
  PAYMENT_STATUS_TONE,
  RETURN_STATUS_TONE,
  REVIEW_STATUS_TONE,
  STOCK_LABEL,
  titleCase,
} from "@/lib/format";

type Kind = "order" | "payment" | "return" | "review";

const TONES = {
  order: ORDER_STATUS_TONE,
  payment: PAYMENT_STATUS_TONE,
  return: RETURN_STATUS_TONE,
  review: REVIEW_STATUS_TONE,
} as const;

interface StatusBadgeProps {
  kind: Kind;
  status: OrderStatus | PaymentStatus | ReturnStatus | ReviewStatus;
  testId?: string;
}

/** Status pill. The raw status value is exposed as data-status for stable assertions. */
export function StatusBadge({ kind, status, testId }: StatusBadgeProps) {
  const tone = (TONES[kind] as Record<string, "neutral" | "primary" | "success" | "warning" | "danger">)[status] ?? "neutral";
  return (
    <Badge variant={tone} data-status={status} data-testid={testId}>
      {titleCase(status)}
    </Badge>
  );
}

export function StockBadge({ status, testId }: { status: StockStatus; testId?: string }) {
  const { label, tone } = STOCK_LABEL[status];
  return (
    <Badge variant={tone} data-status={status} data-testid={testId}>
      {label}
    </Badge>
  );
}
