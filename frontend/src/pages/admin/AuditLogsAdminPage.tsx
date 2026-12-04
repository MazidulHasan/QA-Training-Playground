import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { Fragment, useState } from "react";

import { adminApi } from "@/api/endpoints";
import { AdminPageHeader, SearchInput, useListParams } from "@/components/admin/AdminCommon";
import { Card } from "@/components/ui/card";
import { Pagination } from "@/components/ui/pagination";
import { Select } from "@/components/ui/select";
import { PageLoader } from "@/components/ui/spinner";
import { EmptyState, ErrorState } from "@/components/ui/states";
import { TBody, TD, TH, THead, TR, Table } from "@/components/ui/table";
import { formatDateTime } from "@/lib/utils";

export function AuditLogsAdminPage() {
  const list = useListParams();
  const action = list.get("action");
  const requestId = list.get("request_id");
  const logs = useQuery({
    queryKey: ["admin", "audit-logs", list.page, action, requestId],
    queryFn: () => adminApi.auditLogs({ page: list.page, action, request_id: requestId }),
    placeholderData: keepPreviousData,
  });
  const actions = useQuery({ queryKey: ["admin", "audit-actions"], queryFn: adminApi.auditActions });
  const [expanded, setExpanded] = useState<number | null>(null);

  return (
    <div>
      <AdminPageHeader title="Audit log" description="Who did what, when. Look up any API call by the X-Request-ID response header." />
      <div className="mb-4 flex flex-col gap-3 sm:flex-row">
        <Select value={action ?? ""} onChange={(e) => list.set({ action: e.target.value })} className="sm:w-64" aria-label="Filter by action" data-testid="audit-action-filter">
          <option value="">All actions</option>
          {actions.data?.map((a) => <option key={a} value={a}>{a}</option>)}
        </Select>
        <SearchInput value={requestId} onChange={(v) => list.set({ request_id: v })} placeholder="Request ID" testId="audit-request-id" />
      </div>
      {logs.isLoading ? (
        <PageLoader />
      ) : logs.isError ? (
        <ErrorState error={logs.error} onRetry={() => logs.refetch()} />
      ) : logs.data && logs.data.items.length === 0 ? (
        <Card><EmptyState title="No audit entries match" testId="audit-empty" /></Card>
      ) : logs.data ? (
        <div className="space-y-4">
          <Card className="overflow-hidden">
            <Table data-testid="audit-table">
              <THead>
                <tr>
                  <TH>Time</TH>
                  <TH>Actor</TH>
                  <TH>Action</TH>
                  <TH>Entity</TH>
                  <TH>IP</TH>
                  <TH>Request ID</TH>
                </tr>
              </THead>
              <TBody>
                {logs.data.items.map((log) => (
                  <Fragment key={log.id}>
                    <TR className="cursor-pointer" onClick={() => setExpanded(expanded === log.id ? null : log.id)} aria-expanded={expanded === log.id} data-testid={`audit-row-${log.id}`}>
                      <TD className="whitespace-nowrap text-muted-foreground">{formatDateTime(log.created_at)}</TD>
                      <TD>{log.actor_username ?? <span className="text-muted-foreground">system</span>}</TD>
                      <TD><code className="rounded bg-muted px-1.5 py-0.5 text-xs" data-testid="audit-action">{log.action}</code></TD>
                      <TD className="text-muted-foreground">{log.entity_type ? `${log.entity_type} #${log.entity_id}` : "—"}</TD>
                      <TD className="text-muted-foreground">{log.ip_address ?? "—"}</TD>
                      <TD><code className="text-xs text-muted-foreground">{log.request_id ? `${log.request_id.slice(0, 12)}…` : "—"}</code></TD>
                    </TR>
                    {expanded === log.id && (
                      <tr className="bg-muted/40">
                        <td colSpan={6} className="px-4 py-3">
                          <p className="mb-1 text-xs text-muted-foreground">Request ID: <code>{log.request_id ?? "—"}</code></p>
                          <pre className="overflow-x-auto rounded-lg bg-slate-900 p-3 font-mono text-xs text-slate-100" data-testid="audit-details">
                            {JSON.stringify(log.details, null, 2)}
                          </pre>
                        </td>
                      </tr>
                    )}
                  </Fragment>
                ))}
              </TBody>
            </Table>
          </Card>
          <Pagination page={logs.data.page} pages={logs.data.pages} total={logs.data.total} pageSize={logs.data.page_size} onChange={list.setPage} noun="entries" />
        </div>
      ) : null}
    </div>
  );
}
