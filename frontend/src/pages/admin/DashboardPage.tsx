import { useQuery } from "@tanstack/react-query";
import { AlertTriangle, CheckCircle2, DollarSign, PackageX, ShoppingBag, Users, XCircle, type LucideIcon } from "lucide-react";
import { useState } from "react";
import { Link } from "react-router";

import { adminApi } from "@/api/endpoints";
import type { DashboardStats, OrderStatus } from "@/api/types";
import { AdminPageHeader } from "@/components/admin/AdminCommon";
import { StatusBadge } from "@/components/common/StatusBadge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { PageLoader } from "@/components/ui/spinner";
import { ErrorState } from "@/components/ui/states";
import { formatMoney, titleCase } from "@/lib/format";
import { cn } from "@/lib/utils";

const STATUS_COLORS: Record<OrderStatus, string> = {
  pending: "#f59e0b",
  payment_failed: "#ef4444",
  confirmed: "#3b82f6",
  processing: "#6366f1",
  shipped: "#06b6d4",
  delivered: "#22a55a",
  cancelled: "#94a3b8",
  refunded: "#a855f7",
};

export function DashboardPage() {
  const stats = useQuery({ queryKey: ["admin", "dashboard"], queryFn: adminApi.dashboard, refetchInterval: 60_000 });

  if (stats.isLoading) return <PageLoader label="Loading dashboard…" />;
  if (stats.isError || !stats.data) return <ErrorState error={stats.error} onRetry={() => stats.refetch()} />;
  const s = stats.data;

  return (
    <div className="space-y-6">
      <AdminPageHeader title="Dashboard" description="Store performance at a glance." testId="dashboard-heading" />

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4" data-testid="dashboard-stats">
        <StatCard label="Total revenue" value={formatMoney(s.total_revenue)} sub={`Avg. order ${formatMoney(s.average_order_value)}`} icon={DollarSign} tone="bg-violet-100 text-violet-900" testId="stat-revenue" />
        <StatCard label="Orders" value={String(s.orders_total)} sub={`${s.orders_last_30_days} in the last 30 days`} icon={ShoppingBag} tone="bg-sky-100 text-sky-900" testId="stat-orders" />
        <StatCard label="Low stock items" value={String(s.low_stock_products)} sub={`${s.out_of_stock_products} out of stock`} icon={AlertTriangle} tone="bg-orange-100 text-orange-900" testId="stat-low-stock" />
        <StatCard label="Customers" value={String(s.customers_total)} sub={`${s.new_customers_last_30_days} new in 30 days`} icon={Users} tone="bg-emerald-100 text-emerald-900" testId="stat-customers" />
      </div>

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-[1fr_20rem]">
        <SalesChart points={s.sales_by_month} />
        <Card data-testid="inventory-status">
          <CardHeader>
            <CardTitle>Inventory status</CardTitle>
          </CardHeader>
          <CardContent className="space-y-1">
            {[
              { label: "In stock", value: s.products_active - s.low_stock_products - s.out_of_stock_products, icon: CheckCircle2, color: "text-admin-accent" },
              { label: "Low stock", value: s.low_stock_products, icon: AlertTriangle, color: "text-warning" },
              { label: "Out of stock", value: s.out_of_stock_products, icon: XCircle, color: "text-danger" },
            ].map(({ label, value, icon: Icon, color }) => (
              <div key={label} className="flex items-center justify-between border-b border-border py-3 last:border-0" data-testid={`inventory-${label.toLowerCase().replace(/ /g, "-")}`}>
                <span className="flex items-center gap-2 text-sm">
                  <Icon className={cn("size-4", color)} aria-hidden /> {label}
                </span>
                <span className="text-lg font-semibold tabular-nums">{value}</span>
              </div>
            ))}
            <Button asChild className="mt-3 w-full bg-admin-accent hover:bg-admin-accent-hover">
              <Link to="/admin/inventory" data-testid="manage-inventory">Manage inventory</Link>
            </Button>
          </CardContent>
        </Card>
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2 xl:grid-cols-3">
        <Card data-testid="top-products">
          <CardHeader>
            <CardTitle>Top selling products</CardTitle>
          </CardHeader>
          <CardContent>
            <ul className="space-y-3">
              {s.top_products.map((p, i) => (
                <li key={p.product_id} className="flex items-center gap-3 text-sm">
                  <span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-muted text-xs font-semibold">{i + 1}</span>
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-medium">{p.name}</p>
                    <p className="text-xs text-muted-foreground">{p.units_sold} sold · {p.sku}</p>
                  </div>
                  <span className="font-semibold tabular-nums">{formatMoney(p.revenue)}</span>
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>

        <Card data-testid="recent-orders">
          <CardHeader className="flex-row items-center justify-between">
            <CardTitle>Recent orders</CardTitle>
            <Link to="/admin/orders" className="text-sm font-medium text-admin-accent hover:underline">
              View all
            </Link>
          </CardHeader>
          <CardContent>
            <ul className="space-y-3">
              {s.recent_orders.map((o) => (
                <li key={o.id} className="flex items-center gap-3 text-sm">
                  <div className="min-w-0 flex-1">
                    <Link to={`/admin/orders/${o.id}`} className="font-medium hover:text-admin-accent">{o.order_number}</Link>
                    <p className="truncate text-xs text-muted-foreground">{o.customer.full_name}</p>
                  </div>
                  <StatusBadge kind="order" status={o.status} />
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>

        <OrdersByStatus data={s.orders_by_status} total={s.orders_total} />
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <AttentionLink to="/admin/returns?status=requested" count={s.pending_returns} label={s.pending_returns === 1 ? "return request waiting" : "return requests waiting"} icon={PackageX} testId="attention-returns" />
        <AttentionLink to="/admin/reviews?status=pending" count={s.pending_reviews} label={s.pending_reviews === 1 ? "review awaiting moderation" : "reviews awaiting moderation"} icon={AlertTriangle} testId="attention-reviews" />
      </div>
    </div>
  );
}

function StatCard({ label, value, sub, icon: Icon, tone, testId }: { label: string; value: string; sub: string; icon: LucideIcon; tone: string; testId: string }) {
  return (
    <div className={cn("rounded-(--radius-card) p-5", tone)} data-testid={testId}>
      <div className="flex items-start justify-between">
        <p className="text-sm font-medium opacity-80">{label}</p>
        <Icon className="size-5 opacity-70" aria-hidden />
      </div>
      <p className="mt-2 text-3xl font-bold tracking-tight tabular-nums" data-testid={`${testId}-value`}>
        {value}
      </p>
      <p className="mt-1 text-xs opacity-70">{sub}</p>
    </div>
  );
}

function AttentionLink({ to, count, label, icon: Icon, testId }: { to: string; count: number; label: string; icon: LucideIcon; testId: string }) {
  return (
    <Link to={to} className="flex items-center gap-3 rounded-(--radius-card) border border-border bg-card p-4 text-sm hover:shadow-sm" data-testid={testId}>
      <Icon className={cn("size-5", count ? "text-warning" : "text-muted-foreground")} aria-hidden />
      <span>
        <strong className="tabular-nums">{count}</strong> {label}
      </span>
    </Link>
  );
}

/** Last 12 months, filling months without sales with zero. */
function lastTwelveMonths(points: DashboardStats["sales_by_month"]) {
  const byPeriod = new Map(points.map((p) => [p.period, p]));
  const now = new Date();
  return Array.from({ length: 12 }, (_, i) => {
    const d = new Date(now.getFullYear(), now.getMonth() - 11 + i, 1);
    const period = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
    return {
      period,
      label: d.toLocaleString("en-US", { month: "short" }),
      revenue: byPeriod.get(period)?.revenue ?? 0,
      orders: byPeriod.get(period)?.orders ?? 0,
    };
  });
}

function SalesChart({ points }: { points: DashboardStats["sales_by_month"] }) {
  const data = lastTwelveMonths(points);
  const [hover, setHover] = useState<number | null>(null);
  const width = 640;
  const height = 220;
  const pad = { top: 16, right: 16, bottom: 28, left: 52 };
  const max = Math.max(100, ...data.map((d) => d.revenue));
  const niceMax = Math.ceil(max / 100) * 100;
  const x = (i: number) => pad.left + (i * (width - pad.left - pad.right)) / (data.length - 1);
  const y = (v: number) => pad.top + (1 - v / niceMax) * (height - pad.top - pad.bottom);
  const line = data.map((d, i) => `${i === 0 ? "M" : "L"}${x(i)},${y(d.revenue)}`).join(" ");
  const area = `${line} L${x(data.length - 1)},${y(0)} L${x(0)},${y(0)} Z`;
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((t) => t * niceMax);
  const active = hover !== null ? data[hover] : null;

  return (
    <Card data-testid="sales-chart">
      <CardHeader className="flex-row items-center justify-between">
        <CardTitle>Sales overview</CardTitle>
        <p className="text-sm text-muted-foreground" data-testid="sales-chart-readout">
          {active ? `${active.label}: ${formatMoney(active.revenue)} · ${active.orders} orders` : "Last 12 months"}
        </p>
      </CardHeader>
      <CardContent>
        <svg viewBox={`0 0 ${width} ${height}`} className="h-auto w-full" role="img" aria-label="Revenue per month for the last 12 months">
          <defs>
            <linearGradient id="sales-fill" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#22a55a" stopOpacity="0.35" />
              <stop offset="100%" stopColor="#22a55a" stopOpacity="0.02" />
            </linearGradient>
          </defs>
          {ticks.map((t) => (
            <g key={t}>
              <line x1={pad.left} x2={width - pad.right} y1={y(t)} y2={y(t)} stroke="#e2e8f0" strokeDasharray="3 4" />
              <text x={pad.left - 8} y={y(t) + 4} textAnchor="end" className="fill-slate-400 text-[11px]">
                ${t >= 1000 ? `${(t / 1000).toFixed(1)}k` : t}
              </text>
            </g>
          ))}
          <path d={area} fill="url(#sales-fill)" />
          <path d={line} fill="none" stroke="#22a55a" strokeWidth={2.5} strokeLinejoin="round" />
          {data.map((d, i) => (
            <g key={d.period}>
              <text x={x(i)} y={height - 8} textAnchor="middle" className={cn("text-[11px]", hover === i ? "fill-emerald-700 font-semibold" : "fill-slate-400")}>
                {d.label}
              </text>
              <circle cx={x(i)} cy={y(d.revenue)} r={hover === i ? 5 : 3} fill="#fff" stroke="#22a55a" strokeWidth={2} />
              <rect
                x={x(i) - (width - pad.left - pad.right) / (data.length - 1) / 2}
                y={pad.top}
                width={(width - pad.left - pad.right) / (data.length - 1)}
                height={height - pad.top - pad.bottom}
                fill="transparent"
                onMouseEnter={() => setHover(i)}
                onMouseLeave={() => setHover(null)}
                data-testid={`sales-point-${d.period}`}
              />
            </g>
          ))}
        </svg>
      </CardContent>
    </Card>
  );
}

function OrdersByStatus({ data, total }: { data: Record<string, number>; total: number }) {
  const entries = (Object.keys(STATUS_COLORS) as OrderStatus[]).map((status) => [status, data[status] ?? 0] as const).filter(([, n]) => n > 0);
  const radius = 52;
  const circumference = 2 * Math.PI * radius;
  let offset = 0;

  return (
    <Card data-testid="orders-by-status">
      <CardHeader>
        <CardTitle>Orders by status</CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col items-center gap-5 sm:flex-row lg:flex-col 2xl:flex-row">
        <svg viewBox="0 0 140 140" className="size-36 shrink-0 -rotate-90" role="img" aria-label="Orders by status">
          {entries.map(([status, count]) => {
            const length = (count / Math.max(total, 1)) * circumference;
            const circle = (
              <circle key={status} cx="70" cy="70" r={radius} fill="none" stroke={STATUS_COLORS[status]} strokeWidth="18" strokeDasharray={`${length} ${circumference - length}`} strokeDashoffset={-offset} />
            );
            offset += length;
            return circle;
          })}
        </svg>
        <ul className="grid w-full grid-cols-2 gap-x-4 gap-y-1.5 text-xs">
          {entries.map(([status, count]) => (
            <li key={status} className="flex items-center gap-2" data-testid={`orders-status-${status}`}>
              <span className="size-2.5 shrink-0 rounded-full" style={{ background: STATUS_COLORS[status] }} aria-hidden />
              <span className="truncate text-muted-foreground">{titleCase(status)}</span>
              <span className="ml-auto font-semibold tabular-nums">{count}</span>
            </li>
          ))}
        </ul>
      </CardContent>
    </Card>
  );
}
