import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Bell, CheckCheck, Trash2 } from "lucide-react";
import { useState } from "react";
import { Link } from "react-router";
import { toast } from "sonner";

import { errorMessage } from "@/api/client";
import { accountApi } from "@/api/endpoints";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Pagination } from "@/components/ui/pagination";
import { PageLoader } from "@/components/ui/spinner";
import { EmptyState, ErrorState } from "@/components/ui/states";
import { formatDateTime } from "@/lib/utils";
import { cn } from "@/lib/utils";

export function NotificationsPage() {
  const queryClient = useQueryClient();
  const [page, setPage] = useState(1);
  const [unreadOnly, setUnreadOnly] = useState(false);
  const list = useQuery({
    queryKey: ["notifications", "list", page, unreadOnly],
    queryFn: () => accountApi.notifications(page, unreadOnly),
    placeholderData: keepPreviousData,
  });

  const refresh = () => queryClient.invalidateQueries({ queryKey: ["notifications"] });
  const onError = (e: unknown) => toast.error(errorMessage(e));
  const markRead = useMutation({ mutationFn: accountApi.markRead, onSuccess: refresh, onError });
  const markAll = useMutation({
    mutationFn: accountApi.markAllRead,
    onSuccess: (r) => {
      toast.success(r.updated ? `Marked ${r.updated} notification(s) as read.` : "Everything is already read.");
      refresh();
    },
    onError,
  });
  const remove = useMutation({ mutationFn: accountApi.deleteNotification, onSuccess: refresh, onError });

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight" data-testid="notifications-heading">
            Notifications
          </h1>
          <p className="text-sm text-muted-foreground">Order updates and account messages.</p>
        </div>
        <div className="flex items-center gap-4">
          <Checkbox
            id="unread-only"
            label="Unread only"
            checked={unreadOnly}
            onChange={(e) => {
              setUnreadOnly(e.target.checked);
              setPage(1);
            }}
            data-testid="notifications-unread-only"
          />
          <Button variant="outline" size="sm" onClick={() => markAll.mutate()} disabled={markAll.isPending} data-testid="notifications-mark-all">
            <CheckCheck /> Mark all as read
          </Button>
        </div>
      </div>

      {list.isLoading ? (
        <PageLoader />
      ) : list.isError ? (
        <ErrorState error={list.error} onRetry={() => list.refetch()} />
      ) : list.data && list.data.items.length === 0 ? (
        <EmptyState icon={Bell} title={unreadOnly ? "No unread notifications" : "No notifications"} testId="notifications-empty" />
      ) : list.data ? (
        <>
          <Card className="overflow-hidden">
            <ul className="divide-y divide-border" data-testid="notification-list">
              {list.data.items.map((n) => (
                <li
                  key={n.id}
                  className={cn("flex gap-4 px-5 py-4", !n.is_read && "bg-primary-soft/60")}
                  data-testid={`notification-${n.id}`}
                  data-read={n.is_read}
                >
                  <span className={cn("mt-1.5 size-2 shrink-0 rounded-full", n.is_read ? "bg-transparent" : "bg-primary")} aria-hidden />
                  <div className="min-w-0 flex-1 space-y-1">
                    <p className="font-medium" data-testid="notification-title">
                      {n.link ? (
                        <Link
                          to={n.link}
                          className="hover:text-primary"
                          onClick={() => !n.is_read && markRead.mutate(n.id)}
                        >
                          {n.title}
                        </Link>
                      ) : (
                        n.title
                      )}
                    </p>
                    <p className="text-sm text-muted-foreground">{n.message}</p>
                    <p className="text-xs text-muted-foreground">{formatDateTime(n.created_at)}</p>
                  </div>
                  <div className="flex shrink-0 items-start gap-1">
                    {!n.is_read && (
                      <Button variant="ghost" size="sm" onClick={() => markRead.mutate(n.id)} data-testid="notification-mark-read">
                        Mark read
                      </Button>
                    )}
                    <Button
                      variant="ghost"
                      size="icon"
                      className="size-8 text-muted-foreground hover:text-danger"
                      onClick={() => remove.mutate(n.id)}
                      aria-label="Delete notification"
                      data-testid="notification-delete"
                    >
                      <Trash2 />
                    </Button>
                  </div>
                </li>
              ))}
            </ul>
          </Card>
          <Pagination
            page={list.data.page}
            pages={list.data.pages}
            total={list.data.total}
            pageSize={list.data.page_size}
            onChange={setPage}
            noun="notifications"
          />
        </>
      ) : null}
    </div>
  );
}
