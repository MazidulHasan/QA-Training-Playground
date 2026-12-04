import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, Trash2, X } from "lucide-react";
import { useState } from "react";
import { Link } from "react-router";
import { toast } from "sonner";

import { errorMessage } from "@/api/client";
import { adminApi } from "@/api/endpoints";
import type { AdminReview, ReviewStatus } from "@/api/types";
import { AdminPageHeader, useListParams } from "@/components/admin/AdminCommon";
import { ConfirmDialog } from "@/components/common/ConfirmDialog";
import { StatusBadge } from "@/components/common/StatusBadge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Pagination } from "@/components/ui/pagination";
import { Stars } from "@/components/ui/rating";
import { Select } from "@/components/ui/select";
import { PageLoader } from "@/components/ui/spinner";
import { EmptyState, ErrorState } from "@/components/ui/states";
import { formatDate } from "@/lib/utils";

export function ReviewsAdminPage() {
  const queryClient = useQueryClient();
  const list = useListParams();
  const status = list.get("status");
  const rating = list.get("rating");
  const reviews = useQuery({
    queryKey: ["admin", "reviews", list.page, status, rating],
    queryFn: () => adminApi.reviews({ page: list.page, status, rating }),
    placeholderData: keepPreviousData,
  });
  const [deleting, setDeleting] = useState<AdminReview | null>(null);
  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: ["admin"] });
    queryClient.invalidateQueries({ queryKey: ["product"] });
  };
  const moderate = useMutation({
    mutationFn: ({ id, next }: { id: number; next: ReviewStatus }) => adminApi.moderateReview(id, next),
    onSuccess: (r) => {
      toast.success(`Review ${r.status === "published" ? "published" : r.status}.`);
      refresh();
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const remove = useMutation({
    mutationFn: (r: AdminReview) => adminApi.deleteReview(r.id),
    onSuccess: () => {
      toast.success("Review deleted.");
      setDeleting(null);
      refresh();
    },
    onError: (e) => toast.error(errorMessage(e)),
  });

  return (
    <div>
      <AdminPageHeader title="Reviews" description="Only published reviews appear in the store and count towards ratings." />
      <div className="mb-4 flex flex-col gap-3 sm:flex-row">
        <Select value={status ?? ""} onChange={(e) => list.set({ status: e.target.value })} className="sm:w-44" aria-label="Filter by status" data-testid="reviews-status-filter">
          <option value="">All statuses</option>
          <option value="pending">Pending</option>
          <option value="published">Published</option>
          <option value="rejected">Rejected</option>
        </Select>
        <Select value={rating ?? ""} onChange={(e) => list.set({ rating: e.target.value })} className="sm:w-40" aria-label="Filter by rating" data-testid="reviews-rating-filter">
          <option value="">All ratings</option>
          {[5, 4, 3, 2, 1].map((r) => <option key={r} value={r}>{r} star{r > 1 ? "s" : ""}</option>)}
        </Select>
      </div>
      {reviews.isLoading ? (
        <PageLoader />
      ) : reviews.isError ? (
        <ErrorState error={reviews.error} onRetry={() => reviews.refetch()} />
      ) : reviews.data && reviews.data.items.length === 0 ? (
        <Card><EmptyState title="No reviews match" testId="admin-reviews-empty" /></Card>
      ) : reviews.data ? (
        <div className="space-y-4">
          <ul className="space-y-3" data-testid="admin-review-list">
            {reviews.data.items.map((r) => (
              <li key={r.id} data-testid={`admin-review-${r.id}`}>
                <Card className="flex flex-col gap-3 p-5 sm:flex-row sm:items-start">
                  <div className="min-w-0 flex-1 space-y-1.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <Stars value={r.rating} />
                      <p className="font-semibold">{r.title}</p>
                      <StatusBadge kind="review" status={r.status} testId="admin-review-status" />
                    </div>
                    <p className="text-sm text-slate-700">{r.body}</p>
                    <p className="text-xs text-muted-foreground">
                      @{r.username} on <Link to={`/products/${r.product_id}`} className="text-admin-accent hover:underline">{r.product_name}</Link> · {formatDate(r.created_at)}
                      {r.is_verified_purchase && " · verified purchase"}
                    </p>
                  </div>
                  <div className="flex shrink-0 gap-1">
                    {r.status !== "published" && (
                      <Button size="sm" variant="outline" disabled={moderate.isPending} onClick={() => moderate.mutate({ id: r.id, next: "published" })} data-testid="admin-review-publish">
                        <Check /> Publish
                      </Button>
                    )}
                    {r.status !== "rejected" && (
                      <Button size="sm" variant="ghost" disabled={moderate.isPending} onClick={() => moderate.mutate({ id: r.id, next: "rejected" })} data-testid="admin-review-reject">
                        <X /> Reject
                      </Button>
                    )}
                    <Button size="icon" variant="ghost" className="size-8 text-danger hover:bg-danger-soft" onClick={() => setDeleting(r)} aria-label="Delete review" data-testid="admin-review-delete">
                      <Trash2 />
                    </Button>
                  </div>
                </Card>
              </li>
            ))}
          </ul>
          <Pagination page={reviews.data.page} pages={reviews.data.pages} total={reviews.data.total} pageSize={reviews.data.page_size} onChange={list.setPage} noun="reviews" />
        </div>
      ) : null}
      <ConfirmDialog
        open={deleting !== null}
        onOpenChange={(open) => !open && setDeleting(null)}
        title="Delete review?"
        description={`“${deleting?.title}” by @${deleting?.username} will be deleted permanently.`}
        confirmLabel="Delete"
        destructive
        pending={remove.isPending}
        onConfirm={() => deleting && remove.mutate(deleting)}
        testId="review-delete-dialog"
      />
    </div>
  );
}
