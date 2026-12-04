import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { RotateCcw } from "lucide-react";
import { useState } from "react";
import { Link } from "react-router";

import { orderApi } from "@/api/endpoints";
import { StatusBadge } from "@/components/common/StatusBadge";
import { Card } from "@/components/ui/card";
import { Pagination } from "@/components/ui/pagination";
import { PageLoader } from "@/components/ui/spinner";
import { EmptyState, ErrorState } from "@/components/ui/states";
import { TBody, TD, TH, THead, TR, Table } from "@/components/ui/table";
import { RETURN_REASONS, formatMoney } from "@/lib/format";
import { formatDate } from "@/lib/utils";

export function ReturnsPage() {
  const [page, setPage] = useState(1);
  const returns = useQuery({
    queryKey: ["returns", page],
    queryFn: () => orderApi.returns(page),
    placeholderData: keepPreviousData,
  });

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight" data-testid="returns-heading">
          My returns
        </h1>
        <p className="text-sm text-muted-foreground">Start a return from a delivered order’s page.</p>
      </div>
      {returns.isLoading ? (
        <PageLoader />
      ) : returns.isError ? (
        <ErrorState error={returns.error} onRetry={() => returns.refetch()} />
      ) : returns.data && returns.data.items.length === 0 ? (
        <EmptyState icon={RotateCcw} title="No returns" description="Return requests you make will appear here." testId="returns-empty" />
      ) : returns.data ? (
        <>
          <Card className="overflow-hidden">
            <Table data-testid="returns-table">
              <THead>
                <tr>
                  <TH>Return</TH>
                  <TH>Order</TH>
                  <TH>Item</TH>
                  <TH>Reason</TH>
                  <TH>Status</TH>
                  <TH className="text-right">Refund</TH>
                </tr>
              </THead>
              <TBody>
                {returns.data.items.map((rma) => (
                  <TR key={rma.id} data-testid={`return-row-${rma.return_number}`}>
                    <TD>
                      <p className="font-medium">{rma.return_number}</p>
                      <p className="text-xs text-muted-foreground">{formatDate(rma.created_at)}</p>
                    </TD>
                    <TD>
                      <Link to={`/orders/${rma.order_id}`} className="text-primary hover:underline">
                        {rma.order_number}
                      </Link>
                    </TD>
                    <TD>
                      {rma.quantity} × {rma.product_name}
                    </TD>
                    <TD className="text-muted-foreground">{RETURN_REASONS[rma.reason]}</TD>
                    <TD>
                      <StatusBadge kind="return" status={rma.status} testId="return-status" />
                    </TD>
                    <TD className="text-right tabular-nums">{formatMoney(rma.refund_amount)}</TD>
                  </TR>
                ))}
              </TBody>
            </Table>
          </Card>
          <Pagination
            page={returns.data.page}
            pages={returns.data.pages}
            total={returns.data.total}
            pageSize={returns.data.page_size}
            onChange={setPage}
            noun="returns"
          />
        </>
      ) : null}
    </div>
  );
}
