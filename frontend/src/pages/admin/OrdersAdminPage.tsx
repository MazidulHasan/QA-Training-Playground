import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft } from "lucide-react";
import { useState } from "react";
import { Link, useParams } from "react-router";
import { toast } from "sonner";

import { errorMessage } from "@/api/client";
import { adminApi } from "@/api/endpoints";
import type { OrderStatus } from "@/api/types";
import { useAuth } from "@/auth/AuthProvider";
import { AdminPageHeader, SearchInput, useListParams } from "@/components/admin/AdminCommon";
import { ConfirmDialog } from "@/components/common/ConfirmDialog";
import { StatusBadge } from "@/components/common/StatusBadge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { Pagination } from "@/components/ui/pagination";
import { Select } from "@/components/ui/select";
import { PageLoader } from "@/components/ui/spinner";
import { EmptyState, ErrorState } from "@/components/ui/states";
import { TBody, TD, TH, THead, TR, Table } from "@/components/ui/table";
import { PAYMENT_METHOD_LABEL, RETURN_REASONS, formatMoney, titleCase } from "@/lib/format";
import { formatDateTime } from "@/lib/utils";
import { ORDER_STATUSES } from "../OrdersPage";
import { TotalsList } from "../CartPage";

export function OrdersAdminPage() {
  const list = useListParams();
  const q = list.get("q");
  const status = list.get("status");
  const orders = useQuery({
    queryKey: ["admin", "orders", list.page, q, status],
    queryFn: () => adminApi.orders({ page: list.page, q, status }),
    placeholderData: keepPreviousData,
  });

  return (
    <div>
      <AdminPageHeader title="Orders" description="All customer orders." />
      <div className="mb-4 flex flex-col gap-3 sm:flex-row">
        <SearchInput value={q} onChange={(v) => list.set({ q: v })} placeholder="Order number, username or e-mail" />
        <Select value={status ?? ""} onChange={(e) => list.set({ status: e.target.value })} className="sm:w-48" aria-label="Filter by status" data-testid="admin-orders-status-filter">
          <option value="">All statuses</option>
          {ORDER_STATUSES.map((s) => (
            <option key={s} value={s}>{titleCase(s)}</option>
          ))}
        </Select>
      </div>
      {orders.isLoading ? (
        <PageLoader />
      ) : orders.isError ? (
        <ErrorState error={orders.error} onRetry={() => orders.refetch()} />
      ) : orders.data && orders.data.items.length === 0 ? (
        <Card><EmptyState title="No orders match" testId="admin-orders-empty" /></Card>
      ) : orders.data ? (
        <div className="space-y-4">
          <Card className="overflow-hidden">
            <Table data-testid="admin-orders-table">
              <THead>
                <tr>
                  <TH>Order</TH>
                  <TH>Customer</TH>
                  <TH>Placed</TH>
                  <TH>Status</TH>
                  <TH className="text-right">Items</TH>
                  <TH className="text-right">Total</TH>
                </tr>
              </THead>
              <TBody>
                {orders.data.items.map((o) => (
                  <TR key={o.id} data-testid={`admin-order-${o.order_number}`}>
                    <TD>
                      <Link to={`/admin/orders/${o.id}`} className="font-medium text-admin-accent hover:underline" data-testid="admin-order-link">
                        {o.order_number}
                      </Link>
                    </TD>
                    <TD>
                      <p>{o.customer.full_name}</p>
                      <p className="text-xs text-muted-foreground">@{o.customer.username}</p>
                    </TD>
                    <TD className="whitespace-nowrap text-muted-foreground">{formatDateTime(o.placed_at)}</TD>
                    <TD><StatusBadge kind="order" status={o.status} testId="admin-order-status" /></TD>
                    <TD className="text-right tabular-nums">{o.item_count}</TD>
                    <TD className="text-right font-medium tabular-nums">{formatMoney(o.grand_total)}</TD>
                  </TR>
                ))}
              </TBody>
            </Table>
          </Card>
          <Pagination page={orders.data.page} pages={orders.data.pages} total={orders.data.total} pageSize={orders.data.page_size} onChange={list.setPage} noun="orders" />
        </div>
      ) : null}
    </div>
  );
}

export function OrderAdminDetailPage() {
  const { orderId } = useParams();
  const id = Number(orderId);
  const { hasPermission } = useAuth();
  const queryClient = useQueryClient();
  const order = useQuery({ queryKey: ["admin", "order", id], queryFn: () => adminApi.order(id), enabled: id > 0 });
  const [target, setTarget] = useState<OrderStatus | null>(null);
  const [note, setNote] = useState("");
  const update = useMutation({
    mutationFn: (status: OrderStatus) => adminApi.updateOrderStatus(id, status, note.trim() || undefined),
    onSuccess: (o) => {
      queryClient.setQueryData(["admin", "order", id], o);
      queryClient.invalidateQueries({ queryKey: ["admin", "orders"] });
      queryClient.invalidateQueries({ queryKey: ["admin", "dashboard"] });
      toast.success(`${o.order_number} is now ${titleCase(o.status)}.`);
      setTarget(null);
      setNote("");
    },
    onError: (e) => {
      toast.error(errorMessage(e));
      setTarget(null);
    },
  });

  if (order.isLoading) return <PageLoader />;
  if (order.isError || !order.data) return <ErrorState error={order.error} onRetry={() => order.refetch()} />;
  const o = order.data;
  const canWrite = hasPermission("orders:write");

  return (
    <div className="space-y-6" data-testid="admin-order-detail">
      <Link to="/admin/orders" className="flex w-fit items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeft className="size-4" aria-hidden /> All orders
      </Link>
      <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
        <div>
          <div className="flex items-center gap-3">
            <h1 className="text-2xl font-bold tracking-tight" data-testid="admin-order-number">{o.order_number}</h1>
            <StatusBadge kind="order" status={o.status} testId="admin-order-status" />
          </div>
          <p className="text-sm text-muted-foreground">Placed {formatDateTime(o.placed_at)} by {o.customer.full_name} ({o.customer.email})</p>
        </div>
        {canWrite && o.allowed_transitions.length > 0 && (
          <div className="flex flex-wrap gap-2" data-testid="admin-order-transitions">
            {o.allowed_transitions.map((status) => (
              <Button
                key={status}
                variant={status === "cancelled" ? "outline" : "primary"}
                className={status === "cancelled" ? "text-danger" : "bg-admin-accent hover:bg-admin-accent-hover"}
                onClick={() => setTarget(status)}
                data-testid={`admin-order-set-${status}`}
              >
                Mark as {titleCase(status)}
              </Button>
            ))}
          </div>
        )}
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[1fr_20rem]">
        <div className="space-y-6">
          <Card className="overflow-hidden">
            <CardHeader><CardTitle>Items</CardTitle></CardHeader>
            <Table>
              <THead>
                <tr>
                  <TH>Product</TH>
                  <TH className="text-right">Unit price</TH>
                  <TH className="text-right">Qty</TH>
                  <TH className="text-right">Returned</TH>
                  <TH className="text-right">Total</TH>
                </tr>
              </THead>
              <TBody>
                {o.items.map((item) => (
                  <TR key={item.id}>
                    <TD><p className="font-medium">{item.product_name}</p><p className="text-xs text-muted-foreground">{item.sku}</p></TD>
                    <TD className="text-right tabular-nums">{formatMoney(item.unit_price)}</TD>
                    <TD className="text-right tabular-nums">{item.quantity}</TD>
                    <TD className="text-right tabular-nums">{item.returned_quantity}</TD>
                    <TD className="text-right font-medium tabular-nums">{formatMoney(item.line_total)}</TD>
                  </TR>
                ))}
              </TBody>
            </Table>
          </Card>
          {o.returns.length > 0 && (
            <Card className="overflow-hidden" data-testid="admin-order-returns">
              <CardHeader><CardTitle>Returns</CardTitle></CardHeader>
              <Table>
                <TBody>
                  {o.returns.map((r) => (
                    <TR key={r.id}>
                      <TD className="font-medium">{r.return_number}</TD>
                      <TD>{r.quantity} × {r.product_name}</TD>
                      <TD className="text-muted-foreground">{RETURN_REASONS[r.reason]}</TD>
                      <TD><StatusBadge kind="return" status={r.status} /></TD>
                    </TR>
                  ))}
                </TBody>
              </Table>
            </Card>
          )}
          <Card>
            <CardHeader><CardTitle>Payments</CardTitle></CardHeader>
            <CardContent className="space-y-3 text-sm">
              {o.payments.map((p) => (
                <div key={p.id} className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-3 last:border-0 last:pb-0">
                  <div>
                    <p className="font-medium">
                      {PAYMENT_METHOD_LABEL[p.method] ?? p.method}
                      {p.card_last4 && ` · ${p.card_brand ?? "card"} •••• ${p.card_last4}`}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      {p.provider_reference ?? "No reference"}
                      {p.failure_reason && ` · ${p.failure_reason}`}
                    </p>
                  </div>
                  <div className="flex items-center gap-3">
                    <span className="font-medium tabular-nums">{formatMoney(p.amount)}</span>
                    <StatusBadge kind="payment" status={p.status} />
                  </div>
                </div>
              ))}
            </CardContent>
          </Card>
        </div>
        <div className="space-y-6">
          <Card>
            <CardHeader><CardTitle>Totals</CardTitle></CardHeader>
            <CardContent><TotalsList totals={o} testId="admin-order-totals" /></CardContent>
          </Card>
          <Card>
            <CardHeader><CardTitle>Shipping</CardTitle></CardHeader>
            <CardContent className="text-sm leading-relaxed">
              <p className="font-medium">{o.shipping_address.full_name}</p>
              <p>{o.shipping_address.line1}</p>
              {o.shipping_address.line2 && <p>{o.shipping_address.line2}</p>}
              <p>{o.shipping_address.city}{o.shipping_address.state ? `, ${o.shipping_address.state}` : ""} {o.shipping_address.postal_code}</p>
              <p>{o.shipping_address.country}</p>
              <dl className="mt-3 space-y-1 text-xs text-muted-foreground">
                <div>Shipped: {formatDateTime(o.shipped_at)}</div>
                <div>Delivered: {formatDateTime(o.delivered_at)}</div>
                {o.cancelled_at && <div>Cancelled: {formatDateTime(o.cancelled_at)} {o.cancel_reason && `(${o.cancel_reason})`}</div>}
              </dl>
            </CardContent>
          </Card>
          {o.notes && (
            <Card>
              <CardHeader><CardTitle>Customer notes</CardTitle></CardHeader>
              <CardContent className="text-sm">{o.notes}</CardContent>
            </Card>
          )}
        </div>
      </div>

      <ConfirmDialog
        open={target !== null}
        onOpenChange={(open) => !open && setTarget(null)}
        title={`Mark ${o.order_number} as ${titleCase(target ?? "")}?`}
        description={target === "cancelled" ? "Stock is restored and captured payments are refunded." : "The customer is notified of the change."}
        confirmLabel={`Mark as ${titleCase(target ?? "")}`}
        destructive={target === "cancelled"}
        pending={update.isPending}
        onConfirm={() => target && update.mutate(target)}
        testId="order-status-dialog"
      >
        <FormField id="status-note" label="Note (optional)" testId="status-note">
          <Input id="status-note" value={note} maxLength={255} onChange={(e) => setNote(e.target.value)} data-testid="status-note-input" />
        </FormField>
      </ConfirmDialog>
    </div>
  );
}
