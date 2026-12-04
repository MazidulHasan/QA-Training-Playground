import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { ChevronRight, Package } from "lucide-react";
import { Link, useSearchParams } from "react-router";

import { orderApi } from "@/api/endpoints";
import type { OrderStatus } from "@/api/types";
import { StatusBadge } from "@/components/common/StatusBadge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Pagination } from "@/components/ui/pagination";
import { Select } from "@/components/ui/select";
import { PageLoader } from "@/components/ui/spinner";
import { EmptyState, ErrorState } from "@/components/ui/states";
import { formatMoney, titleCase } from "@/lib/format";
import { formatDate } from "@/lib/utils";

export const ORDER_STATUSES: OrderStatus[] = [
  "pending",
  "payment_failed",
  "confirmed",
  "processing",
  "shipped",
  "delivered",
  "cancelled",
  "refunded",
];

export function OrdersPage() {
  const [params, setParams] = useSearchParams();
  const page = Number(params.get("page") ?? 1) || 1;
  const status = (params.get("status") as OrderStatus | null) ?? undefined;
  const orders = useQuery({
    queryKey: ["orders", page, status],
    queryFn: () => orderApi.list(page, status),
    placeholderData: keepPreviousData,
  });

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight" data-testid="orders-heading">
            My orders
          </h1>
          <p className="text-sm text-muted-foreground">Track, cancel or return your orders.</p>
        </div>
        <Select
          value={status ?? ""}
          onChange={(e) => setParams(e.target.value ? { status: e.target.value } : {})}
          className="w-48"
          aria-label="Filter by status"
          data-testid="orders-status-filter"
        >
          <option value="">All statuses</option>
          {ORDER_STATUSES.map((s) => (
            <option key={s} value={s}>
              {titleCase(s)}
            </option>
          ))}
        </Select>
      </div>

      {orders.isLoading ? (
        <PageLoader label="Loading orders…" />
      ) : orders.isError ? (
        <ErrorState error={orders.error} onRetry={() => orders.refetch()} />
      ) : orders.data && orders.data.items.length === 0 ? (
        <EmptyState
          icon={Package}
          title={status ? "No orders with this status" : "You have no orders yet"}
          description="Orders you place will appear here."
          testId="orders-empty"
          action={
            <Button asChild>
              <Link to="/products">Start shopping</Link>
            </Button>
          }
        />
      ) : orders.data ? (
        <>
          <Card className="overflow-hidden">
            <ul className="divide-y divide-border" data-testid="order-list">
              {orders.data.items.map((order) => (
                <li key={order.id}>
                  <Link
                    to={`/orders/${order.id}`}
                    className="flex flex-wrap items-center gap-x-6 gap-y-2 px-5 py-4 transition-colors hover:bg-muted/50"
                    data-testid={`order-row-${order.order_number}`}
                  >
                    <div className="min-w-36">
                      <p className="font-semibold" data-testid="order-number">{order.order_number}</p>
                      <p className="text-xs text-muted-foreground">{formatDate(order.placed_at)}</p>
                    </div>
                    <StatusBadge kind="order" status={order.status} testId="order-status" />
                    <p className="text-sm text-muted-foreground">
                      {order.item_count} item{order.item_count === 1 ? "" : "s"}
                    </p>
                    <p className="ml-auto font-semibold tabular-nums" data-testid="order-total">
                      {formatMoney(order.grand_total)}
                    </p>
                    <ChevronRight className="size-4 text-muted-foreground" aria-hidden />
                  </Link>
                </li>
              ))}
            </ul>
          </Card>
          <Pagination
            page={orders.data.page}
            pages={orders.data.pages}
            total={orders.data.total}
            pageSize={orders.data.page_size}
            onChange={(p) => setParams({ ...(status ? { status } : {}), page: String(p) })}
            noun="orders"
          />
        </>
      ) : null}
    </div>
  );
}
