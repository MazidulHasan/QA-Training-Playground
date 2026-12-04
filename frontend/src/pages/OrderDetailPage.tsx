import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, CheckCircle2, CreditCard, MapPin, RotateCcw, XCircle } from "lucide-react";
import { useState } from "react";
import { Link, useParams, useSearchParams } from "react-router";
import { toast } from "sonner";

import { ApiError, errorMessage } from "@/api/client";
import { orderApi } from "@/api/endpoints";
import type { OrderDetail, OrderItem, ReturnReason } from "@/api/types";
import { StatusBadge } from "@/components/common/StatusBadge";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { PageLoader } from "@/components/ui/spinner";
import { EmptyState, ErrorState } from "@/components/ui/states";
import { Textarea } from "@/components/ui/textarea";
import { PAYMENT_METHOD_LABEL, RETURN_REASONS, formatMoney } from "@/lib/format";
import { formatDate, formatDateTime } from "@/lib/utils";
import { TotalsList } from "./CartPage";

const TIMELINE: { key: keyof OrderDetail; label: string }[] = [
  { key: "placed_at", label: "Placed" },
  { key: "shipped_at", label: "Shipped" },
  { key: "delivered_at", label: "Delivered" },
];

export function OrderDetailPage() {
  const { orderId } = useParams();
  const id = Number(orderId);
  const [params] = useSearchParams();
  const order = useQuery({ queryKey: ["orders", "detail", id], queryFn: () => orderApi.get(id), enabled: id > 0 });
  const [cancelOpen, setCancelOpen] = useState(false);
  const [returnItem, setReturnItem] = useState<OrderItem | null>(null);

  if (!(id > 0) || (order.error instanceof ApiError && order.error.status === 404)) {
    return (
      <EmptyState
        title="Order not found"
        description="This order does not exist or belongs to another account."
        testId="order-not-found"
        action={
          <Button asChild>
            <Link to="/orders">Back to my orders</Link>
          </Button>
        }
      />
    );
  }
  if (order.isLoading) return <PageLoader label="Loading order…" />;
  if (order.isError || !order.data) return <ErrorState error={order.error} onRetry={() => order.refetch()} />;

  const o = order.data;
  const address = o.shipping_address;

  return (
    <div className="space-y-6" data-testid="order-detail" data-order-id={o.id}>
      <Link to="/orders" className="flex w-fit items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeft className="size-4" aria-hidden /> All orders
      </Link>

      {params.get("placed") && o.status !== "payment_failed" && (
        <Alert variant="success" title="Thank you for your order!" data-testid="order-confirmation">
          Your order <strong>{o.order_number}</strong> has been placed
          {o.status === "pending" ? " and will be confirmed shortly." : " and confirmed."}
        </Alert>
      )}

      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <div className="flex items-center gap-3">
            <h1 className="text-2xl font-bold tracking-tight" data-testid="order-number">
              {o.order_number}
            </h1>
            <StatusBadge kind="order" status={o.status} testId="order-status" />
          </div>
          <p className="text-sm text-muted-foreground">Placed {formatDateTime(o.placed_at)}</p>
        </div>
        {o.can_cancel && (
          <Button variant="outline" className="text-danger" onClick={() => setCancelOpen(true)} data-testid="order-cancel">
            <XCircle /> Cancel order
          </Button>
        )}
      </div>

      {o.status === "cancelled" && (
        <Alert variant="warning" title="Order cancelled" data-testid="order-cancelled-info">
          Cancelled on {formatDateTime(o.cancelled_at)}
          {o.cancel_reason ? `: “${o.cancel_reason}”` : "."} Any payment has been refunded.
        </Alert>
      )}
      {o.status === "payment_failed" && (
        <Alert variant="danger" title="Payment failed" data-testid="order-payment-failed-info">
          {o.payments[0]?.failure_reason ?? "The payment was declined."} This order was not placed; your cart was kept.
        </Alert>
      )}

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[1fr_20rem]">
        <div className="space-y-6">
          <Card>
            <CardHeader>
              <CardTitle>Items</CardTitle>
            </CardHeader>
            <CardContent className="p-0">
              <ul className="divide-y divide-border border-t border-border" data-testid="order-items">
                {o.items.map((item) => (
                  <li key={item.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-6 py-4" data-testid={`order-item-${item.sku}`}>
                    <div className="min-w-0 flex-1">
                      <Link to={`/products/${item.product_id}`} className="font-medium hover:text-primary">
                        {item.product_name}
                      </Link>
                      <p className="text-xs text-muted-foreground">
                        {item.quantity} × {formatMoney(item.unit_price)} · SKU {item.sku}
                      </p>
                      {item.returned_quantity > 0 && (
                        <p className="text-xs font-medium text-warning" data-testid="order-item-returned">
                          {item.returned_quantity} returned / in return
                        </p>
                      )}
                    </div>
                    <p className="font-semibold tabular-nums">{formatMoney(item.line_total)}</p>
                    {o.can_return && item.returnable_quantity > 0 && (
                      <Button variant="outline" size="sm" onClick={() => setReturnItem(item)} data-testid="order-item-return">
                        <RotateCcw /> Return
                      </Button>
                    )}
                  </li>
                ))}
              </ul>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Progress</CardTitle>
            </CardHeader>
            <CardContent>
              <ol className="grid gap-4 sm:grid-cols-3" data-testid="order-timeline">
                {TIMELINE.map(({ key, label }) => {
                  const at = o[key] as string | null;
                  return (
                    <li key={key} className="flex items-center gap-3" data-testid={`timeline-${label.toLowerCase()}`}>
                      <CheckCircle2 className={at ? "size-5 text-success" : "size-5 text-slate-300"} aria-hidden />
                      <div>
                        <p className="text-sm font-medium">{label}</p>
                        <p className="text-xs text-muted-foreground">{at ? formatDate(at) : "—"}</p>
                      </div>
                    </li>
                  );
                })}
              </ol>
              {o.return_deadline && (
                <p className="mt-4 text-xs text-muted-foreground" data-testid="order-return-deadline">
                  {o.can_return ? "Returns accepted until " : "Return window closed on "}
                  {formatDate(o.return_deadline)}.
                </p>
              )}
            </CardContent>
          </Card>
        </div>

        <div className="space-y-6">
          <Card>
            <CardHeader>
              <CardTitle>Summary</CardTitle>
            </CardHeader>
            <CardContent>
              <TotalsList totals={o} testId="order-totals" />
            </CardContent>
          </Card>
          <Card data-testid="order-shipping-address">
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-base">
                <MapPin className="size-4 text-primary" aria-hidden /> Shipping to
              </CardTitle>
            </CardHeader>
            <CardContent className="text-sm leading-relaxed">
              <p className="font-medium">{address.full_name}</p>
              <p>{address.line1}</p>
              {address.line2 && <p>{address.line2}</p>}
              <p>
                {address.city}
                {address.state ? `, ${address.state}` : ""} {address.postal_code}
              </p>
              <p>{address.country}</p>
            </CardContent>
          </Card>
          <Card data-testid="order-payments">
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-base">
                <CreditCard className="size-4 text-primary" aria-hidden /> Payment
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-2 text-sm">
              {o.payments.map((payment) => (
                <div key={payment.id} className="flex items-center justify-between gap-2" data-testid={`payment-${payment.id}`}>
                  <span>
                    {PAYMENT_METHOD_LABEL[payment.method] ?? payment.method}
                    {payment.card_last4 && ` •••• ${payment.card_last4}`}
                  </span>
                  <StatusBadge kind="payment" status={payment.status} testId="payment-status" />
                </div>
              ))}
            </CardContent>
          </Card>
          {o.notes && (
            <Card>
              <CardHeader>
                <CardTitle className="text-base">Notes</CardTitle>
              </CardHeader>
              <CardContent className="text-sm text-slate-700" data-testid="order-notes">{o.notes}</CardContent>
            </Card>
          )}
        </div>
      </div>

      <CancelDialog order={o} open={cancelOpen} onOpenChange={setCancelOpen} />
      {returnItem && <ReturnDialog order={o} item={returnItem} onClose={() => setReturnItem(null)} />}
    </div>
  );
}

function CancelDialog({ order, open, onOpenChange }: { order: OrderDetail; open: boolean; onOpenChange: (open: boolean) => void }) {
  const queryClient = useQueryClient();
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | undefined>();
  const cancel = useMutation({
    mutationFn: () => orderApi.cancel(order.id, reason.trim()),
    onSuccess: (updated) => {
      queryClient.setQueryData(["orders", "detail", order.id], updated);
      queryClient.invalidateQueries({ queryKey: ["orders"] });
      queryClient.invalidateQueries({ queryKey: ["notifications"] });
      toast.success(`Order ${order.order_number} has been cancelled.`);
      onOpenChange(false);
    },
    onError: (e) => setError(errorMessage(e)),
  });

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        title={`Cancel ${order.order_number}?`}
        description="Items go back to stock and any payment is refunded. This cannot be undone."
        size="sm"
        data-testid="cancel-dialog"
        footer={
          <>
            <Button variant="outline" onClick={() => onOpenChange(false)} data-testid="cancel-dialog-dismiss">
              Keep order
            </Button>
            <Button
              variant="danger"
              disabled={cancel.isPending}
              onClick={() => {
                if (reason.trim().length < 3) setError("Tell us why (at least 3 characters).");
                else cancel.mutate();
              }}
              data-testid="cancel-dialog-confirm"
            >
              {cancel.isPending ? "Cancelling…" : "Cancel order"}
            </Button>
          </>
        }
      >
        <FormField id="cancel-reason" label="Reason" error={error} testId="cancel-reason">
          <Textarea
            id="cancel-reason"
            value={reason}
            maxLength={255}
            onChange={(e) => {
              setReason(e.target.value);
              setError(undefined);
            }}
            aria-invalid={Boolean(error)}
            data-testid="cancel-reason-input"
          />
        </FormField>
      </DialogContent>
    </Dialog>
  );
}

function ReturnDialog({ order, item, onClose }: { order: OrderDetail; item: OrderItem; onClose: () => void }) {
  const queryClient = useQueryClient();
  const [quantity, setQuantity] = useState(1);
  const [reason, setReason] = useState<ReturnReason | "">("");
  const [comment, setComment] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const create = useMutation({
    mutationFn: () =>
      orderApi.requestReturn(order.id, {
        order_item_id: item.id,
        quantity,
        reason: reason as ReturnReason,
        comment: comment.trim() || null,
      }),
    onSuccess: (rma) => {
      queryClient.invalidateQueries({ queryKey: ["orders"] });
      queryClient.invalidateQueries({ queryKey: ["returns"] });
      toast.success(`Return ${rma.return_number} requested.`);
      onClose();
    },
    onError: (e) => setErrors({ form: errorMessage(e) }),
  });

  function submit() {
    const found: Record<string, string> = {};
    if (!reason) found.reason = "Choose a reason.";
    if (!(quantity >= 1 && quantity <= item.returnable_quantity)) {
      found.quantity = `Enter a quantity between 1 and ${item.returnable_quantity}.`;
    }
    setErrors(found);
    if (Object.keys(found).length === 0) create.mutate();
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        title="Request a return"
        description={item.product_name}
        data-testid="return-dialog"
        footer={
          <>
            <Button variant="outline" onClick={onClose} data-testid="return-dialog-dismiss">
              Cancel
            </Button>
            <Button onClick={submit} disabled={create.isPending} data-testid="return-dialog-submit">
              {create.isPending ? "Submitting…" : "Request return"}
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          {errors.form && <Alert variant="danger" data-testid="return-dialog-error">{errors.form}</Alert>}
          <FormField id="return-quantity" label={`Quantity (max ${item.returnable_quantity})`} error={errors.quantity} testId="return-quantity">
            <Input
              id="return-quantity"
              type="number"
              min={1}
              max={item.returnable_quantity}
              value={quantity}
              onChange={(e) => setQuantity(Math.floor(Number(e.target.value)))}
              aria-invalid={Boolean(errors.quantity)}
              data-testid="return-quantity-input"
            />
          </FormField>
          <FormField id="return-reason" label="Reason" error={errors.reason} testId="return-reason">
            <Select
              id="return-reason"
              value={reason}
              onChange={(e) => setReason(e.target.value as ReturnReason)}
              aria-invalid={Boolean(errors.reason)}
              data-testid="return-reason-select"
            >
              <option value="">Choose a reason…</option>
              {Object.entries(RETURN_REASONS).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </Select>
          </FormField>
          <FormField id="return-comment" label="Comment (optional)" testId="return-comment">
            <Textarea
              id="return-comment"
              value={comment}
              maxLength={1000}
              onChange={(e) => setComment(e.target.value)}
              data-testid="return-comment-input"
            />
          </FormField>
          <p className="text-xs text-muted-foreground">
            Refunds are issued once we receive the item ({formatMoney(item.unit_price)} each plus tax).
          </p>
        </div>
      </DialogContent>
    </Dialog>
  );
}
