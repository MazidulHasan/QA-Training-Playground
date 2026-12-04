import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { Link } from "react-router";

import { adminApi } from "@/api/endpoints";
import { AdminPageHeader, useListParams } from "@/components/admin/AdminCommon";
import { StatusBadge } from "@/components/common/StatusBadge";
import { Card } from "@/components/ui/card";
import { Pagination } from "@/components/ui/pagination";
import { Select } from "@/components/ui/select";
import { PageLoader } from "@/components/ui/spinner";
import { EmptyState, ErrorState } from "@/components/ui/states";
import { TBody, TD, TH, THead, TR, Table } from "@/components/ui/table";
import { PAYMENT_METHOD_LABEL, formatMoney, titleCase } from "@/lib/format";
import { formatDateTime } from "@/lib/utils";

export function PaymentsAdminPage() {
  const list = useListParams();
  const status = list.get("status");
  const method = list.get("method");
  const payments = useQuery({
    queryKey: ["admin", "payments", list.page, status, method],
    queryFn: () => adminApi.payments({ page: list.page, status, method }),
    placeholderData: keepPreviousData,
  });

  return (
    <div>
      <AdminPageHeader title="Payments" description="Simulated payment transactions. No real money is processed." />
      <div className="mb-4 flex flex-col gap-3 sm:flex-row">
        <Select value={status ?? ""} onChange={(e) => list.set({ status: e.target.value })} className="sm:w-44" aria-label="Filter by status" data-testid="payments-status-filter">
          <option value="">All statuses</option>
          {(["pending", "authorized", "captured", "failed", "refunded"] as const).map((s) => <option key={s} value={s}>{titleCase(s)}</option>)}
        </Select>
        <Select value={method ?? ""} onChange={(e) => list.set({ method: e.target.value })} className="sm:w-48" aria-label="Filter by method" data-testid="payments-method-filter">
          <option value="">All methods</option>
          {Object.entries(PAYMENT_METHOD_LABEL).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </Select>
      </div>
      {payments.isLoading ? (
        <PageLoader />
      ) : payments.isError ? (
        <ErrorState error={payments.error} onRetry={() => payments.refetch()} />
      ) : payments.data && payments.data.items.length === 0 ? (
        <Card><EmptyState title="No payments match" testId="payments-empty" /></Card>
      ) : payments.data ? (
        <div className="space-y-4">
          <Card className="overflow-hidden">
            <Table data-testid="payments-table">
              <THead>
                <tr>
                  <TH>Reference</TH>
                  <TH>Order</TH>
                  <TH>Customer</TH>
                  <TH>Method</TH>
                  <TH>Status</TH>
                  <TH className="text-right">Amount</TH>
                  <TH>Date</TH>
                </tr>
              </THead>
              <TBody>
                {payments.data.items.map((p) => (
                  <TR key={p.id} data-testid={`payment-row-${p.id}`}>
                    <TD>
                      <code className="text-xs">{p.provider_reference ?? "—"}</code>
                      {p.failure_reason && <p className="text-xs text-danger">{p.failure_reason}</p>}
                    </TD>
                    <TD><Link to={`/admin/orders/${p.order_id}`} className="text-admin-accent hover:underline">{p.order_number}</Link></TD>
                    <TD className="text-muted-foreground">@{p.username}</TD>
                    <TD>{PAYMENT_METHOD_LABEL[p.method] ?? p.method}{p.card_last4 && <span className="text-muted-foreground"> •••• {p.card_last4}</span>}</TD>
                    <TD><StatusBadge kind="payment" status={p.status} testId="payment-status" /></TD>
                    <TD className="text-right font-medium tabular-nums">{formatMoney(p.amount)}</TD>
                    <TD className="whitespace-nowrap text-muted-foreground">{formatDateTime(p.created_at)}</TD>
                  </TR>
                ))}
              </TBody>
            </Table>
          </Card>
          <Pagination page={payments.data.page} pages={payments.data.pages} total={payments.data.total} pageSize={payments.data.page_size} onChange={list.setPage} noun="payments" />
        </div>
      ) : null}
    </div>
  );
}
