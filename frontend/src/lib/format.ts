import type { OrderStatus, PaymentStatus, ReturnReason, ReturnStatus, ReviewStatus, StockStatus } from "@/api/types";

const currency = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });

export function formatMoney(value: number | null | undefined): string {
  return value === null || value === undefined ? "—" : currency.format(value);
}

export function titleCase(value: string): string {
  return value.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
}

type Tone = "neutral" | "primary" | "success" | "warning" | "danger";

export const ORDER_STATUS_TONE: Record<OrderStatus, Tone> = {
  pending: "warning",
  payment_failed: "danger",
  confirmed: "primary",
  processing: "primary",
  shipped: "primary",
  delivered: "success",
  cancelled: "neutral",
  refunded: "neutral",
};

export const PAYMENT_STATUS_TONE: Record<PaymentStatus, Tone> = {
  pending: "warning",
  authorized: "primary",
  captured: "success",
  failed: "danger",
  refunded: "neutral",
};

export const RETURN_STATUS_TONE: Record<ReturnStatus, Tone> = {
  requested: "warning",
  approved: "primary",
  rejected: "danger",
  received: "primary",
  refunded: "success",
};

export const REVIEW_STATUS_TONE: Record<ReviewStatus, Tone> = {
  published: "success",
  pending: "warning",
  rejected: "danger",
};

export const STOCK_LABEL: Record<StockStatus, { label: string; tone: Tone }> = {
  in_stock: { label: "In stock", tone: "success" },
  low_stock: { label: "Low stock", tone: "warning" },
  out_of_stock: { label: "Out of stock", tone: "danger" },
};

export const RETURN_REASONS: Record<ReturnReason, string> = {
  damaged: "Arrived damaged",
  wrong_item: "Wrong item received",
  not_as_described: "Not as described",
  no_longer_needed: "No longer needed",
  other: "Other",
};

export const PAYMENT_METHOD_LABEL: Record<string, string> = {
  card: "Card",
  paypal: "PayPal",
  cash_on_delivery: "Cash on delivery",
};
