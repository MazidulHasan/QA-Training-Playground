import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "react-router";
import { toast } from "sonner";

import { errorMessage } from "@/api/client";
import { adminApi } from "@/api/endpoints";
import type { ReturnStatus } from "@/api/types";
import { AdminPageHeader, useListParams } from "@/components/admin/AdminCommon";
import { StatusBadge } from "@/components/common/StatusBadge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Pagination } from "@/components/ui/pagination";
import { Select } from "@/components/ui/select";
import { PageLoader } from "@/components/ui/spinner";
import { EmptyState, ErrorState } from "@/components/ui/states";
import { TBody, TD, TH, THead, TR, Table } from "@/components/ui/table";
import { RETURN_REASONS, formatMoney, titleCase } from "@/lib/format";
import { formatDate } from "@/lib/utils";

/** Mirrors the API's allowed return transitions. */
const NEXT: Partial<Record<ReturnStatus, ReturnStatus[]>> = {
  requested: ["approved", "rejected"],
  approved: ["received", "rejected"],
  received: ["refunded"],
};

const ACTION_LABEL: Record<string, string> = { approved: "Approve", rejected: "Reject", received: "Mark received", refunded: "Refund" };

export function ReturnsAdminPage() {
  const queryClient = useQueryClient();
  const list = useListParams();
  const status = list.get("status");
  const returns = useQuery({
    queryKey: ["admin", "returns", list.page, status],
    queryFn: () => adminApi.returns({ page: list.page, status }),
    placeholderData: keepPreviousData,
  });
  const update = useMutation({
    mutationFn: ({ id, next }: { id: number; next: ReturnStatus }) => adminApi.updateReturn(id, next),
    onSuccess: (r) => {
      toast.success(`${r.return_number} is now ${titleCase(r.status)}.`);
      queryClient.invalidateQueries({ queryKey: ["admin"] });
    },
    onError: (e) => toast.error(errorMessage(e)),
  });

  return (
    <div>
      <AdminPageHeader title="Returns" description="Receiving a return restocks the item; refunding returns the money including tax." />
      <div className="mb-4">
        <Select value={status ?? ""} onChange={(e) => list.set({ status: e.target.value })} className="sm:w-48" aria-label="Filter by status" data-testid="admin-returns-status-filter">
          <option value="">All statuses</option>
          {(["requested", "approved", "received", "refunded", "rejected"] as const).map((s) => (
            <option key={s} value={s}>{titleCase(s)}</option>
          ))}
        </Select>
      </div>
      {returns.isLoading ? (
        <PageLoader />
      ) : returns.isError ? (
        <ErrorState error={returns.error} onRetry={() => returns.refetch()} />
      ) : returns.data && returns.data.items.length === 0 ? (
        <Card><EmptyState title="No return requests" testId="admin-returns-empty" /></Card>
      ) : returns.data ? (
        <div className="space-y-4">
          <Card className="overflow-hidden">
            <Table data-testid="admin-returns-table">
              <THead>
                <tr>
                  <TH>Return</TH>
                  <TH>Order</TH>
                  <TH>Item</TH>
                  <TH>Reason</TH>
                  <TH>Status</TH>
                  <TH className="text-right">Refund</TH>
                  <TH className="text-right">Actions</TH>
                </tr>
              </THead>
              <TBody>
                {returns.data.items.map((r) => (
                  <TR key={r.id} data-testid={`admin-return-${r.return_number}`}>
                    <TD>
                      <p className="font-medium">{r.return_number}</p>
                      <p className="text-xs text-muted-foreground">{formatDate(r.created_at)}</p>
                    </TD>
                    <TD><Link to={`/admin/orders/${r.order_id}`} className="text-admin-accent hover:underline">{r.order_number}</Link></TD>
                    <TD>{r.quantity} × {r.product_name}</TD>
                    <TD>
                      <p className="text-muted-foreground">{RETURN_REASONS[r.reason]}</p>
                      {r.comment && <p className="max-w-56 truncate text-xs text-muted-foreground" title={r.comment}>“{r.comment}”</p>}
                    </TD>
                    <TD><StatusBadge kind="return" status={r.status} testId="admin-return-status" /></TD>
                    <TD className="text-right tabular-nums">{formatMoney(r.refund_amount)}</TD>
                    <TD>
                      <div className="flex justify-end gap-1">
                        {(NEXT[r.status] ?? []).map((next) => (
                          <Button
                            key={next}
                            size="sm"
                            variant={next === "rejected" ? "ghost" : "outline"}
                            className={next === "rejected" ? "text-danger" : undefined}
                            disabled={update.isPending}
                            onClick={() => update.mutate({ id: r.id, next })}
                            data-testid={`admin-return-${next}`}
                          >
                            {ACTION_LABEL[next]}
                          </Button>
                        ))}
                      </div>
                    </TD>
                  </TR>
                ))}
              </TBody>
            </Table>
          </Card>
          <Pagination page={returns.data.page} pages={returns.data.pages} total={returns.data.total} pageSize={returns.data.page_size} onChange={list.setPage} noun="returns" />
        </div>
      ) : null}
    </div>
  );
}
