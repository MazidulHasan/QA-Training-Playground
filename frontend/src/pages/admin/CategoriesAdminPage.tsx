import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CornerDownRight, Pencil, Plus, Trash2 } from "lucide-react";
import { useState, type FormEvent } from "react";
import { toast } from "sonner";

import { ApiError, errorMessage } from "@/api/client";
import { adminApi } from "@/api/endpoints";
import type { CategoryNode } from "@/api/types";
import { useAuth } from "@/auth/AuthProvider";
import { AdminPageHeader } from "@/components/admin/AdminCommon";
import { ConfirmDialog } from "@/components/common/ConfirmDialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { PageLoader } from "@/components/ui/spinner";
import { ErrorState } from "@/components/ui/states";
import { TBody, TD, TH, THead, TR, Table } from "@/components/ui/table";
import { Textarea } from "@/components/ui/textarea";

export function CategoriesAdminPage() {
  const { hasPermission } = useAuth();
  const canWrite = hasPermission("categories:write");
  const queryClient = useQueryClient();
  const categories = useQuery({ queryKey: ["admin", "categories"], queryFn: adminApi.categories });
  const [editing, setEditing] = useState<CategoryNode | "new" | null>(null);
  const [deleting, setDeleting] = useState<CategoryNode | null>(null);
  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: ["admin"] });
    queryClient.invalidateQueries({ queryKey: ["categories"] });
  };
  const remove = useMutation({
    mutationFn: (c: CategoryNode) => adminApi.deleteCategory(c.id),
    onSuccess: () => {
      toast.success("Category deleted.");
      refresh();
      setDeleting(null);
    },
    onError: (e) => {
      toast.error(errorMessage(e));
      setDeleting(null);
    },
  });

  if (categories.isLoading) return <PageLoader />;
  if (categories.isError || !categories.data) return <ErrorState error={categories.error} onRetry={() => categories.refetch()} />;
  const rows = categories.data.flatMap((c) => [{ node: c, child: false }, ...c.children.map((child) => ({ node: child, child: true }))]);

  return (
    <div>
      <AdminPageHeader
        title="Categories"
        description="Two-level category tree. Categories with products or sub-categories cannot be deleted."
        actions={
          canWrite && (
            <Button className="bg-admin-accent hover:bg-admin-accent-hover" onClick={() => setEditing("new")} data-testid="category-create">
              <Plus /> New category
            </Button>
          )
        }
      />
      <Card className="overflow-hidden">
        <Table data-testid="admin-categories-table">
          <THead>
            <tr>
              <TH>Name</TH>
              <TH>Slug</TH>
              <TH className="text-right">Products</TH>
              <TH>Status</TH>
              {canWrite && <TH className="text-right">Actions</TH>}
            </tr>
          </THead>
          <TBody>
            {rows.map(({ node, child }) => (
              <TR key={node.id} data-testid={`admin-category-${node.slug}`}>
                <TD>
                  <span className={child ? "flex items-center gap-2 pl-5 text-slate-700" : "font-medium"}>
                    {child && <CornerDownRight className="size-3.5 text-muted-foreground" aria-hidden />}
                    {node.name}
                  </span>
                </TD>
                <TD><code className="text-xs">{node.slug}</code></TD>
                <TD className="text-right tabular-nums">{node.product_count}</TD>
                <TD>
                  <Badge variant={node.is_active ? "success" : "neutral"}>{node.is_active ? "Active" : "Inactive"}</Badge>
                </TD>
                {canWrite && (
                  <TD>
                    <div className="flex justify-end gap-1">
                      <Button variant="ghost" size="icon" className="size-8" onClick={() => setEditing(node)} aria-label={`Edit ${node.name}`} data-testid="admin-category-edit">
                        <Pencil />
                      </Button>
                      <Button variant="ghost" size="icon" className="size-8 text-danger hover:bg-danger-soft" onClick={() => setDeleting(node)} aria-label={`Delete ${node.name}`} data-testid="admin-category-delete">
                        <Trash2 />
                      </Button>
                    </div>
                  </TD>
                )}
              </TR>
            ))}
          </TBody>
        </Table>
      </Card>

      <Dialog open={editing !== null} onOpenChange={(open) => !open && setEditing(null)}>
        <DialogContent title={editing === "new" ? "New category" : "Edit category"} data-testid="category-dialog">
          {editing !== null && (
            <CategoryForm
              category={editing === "new" ? null : editing}
              parents={categories.data.filter((c) => editing === "new" || c.id !== editing.id)}
              onDone={() => {
                setEditing(null);
                refresh();
              }}
            />
          )}
        </DialogContent>
      </Dialog>
      <ConfirmDialog
        open={deleting !== null}
        onOpenChange={(open) => !open && setDeleting(null)}
        title="Delete category?"
        description={`“${deleting?.name}” will be deleted.`}
        confirmLabel="Delete"
        destructive
        pending={remove.isPending}
        onConfirm={() => deleting && remove.mutate(deleting)}
        testId="category-delete-dialog"
      />
    </div>
  );
}

function CategoryForm({ category, parents, onDone }: { category: CategoryNode | null; parents: CategoryNode[]; onDone: () => void }) {
  const [name, setName] = useState(category?.name ?? "");
  const [description, setDescription] = useState(category?.description ?? "");
  const [parentId, setParentId] = useState(category?.parent_id?.toString() ?? "");
  const [order, setOrder] = useState(category?.display_order.toString() ?? "0");
  const [active, setActive] = useState(category?.is_active ?? true);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const save = useMutation({
    mutationFn: () => {
      const data = {
        name: name.trim(),
        slug: category?.slug ?? null,
        description: description.trim() || null,
        parent_id: parentId ? Number(parentId) : null,
        display_order: Number(order) || 0,
        is_active: active,
      };
      return category ? adminApi.updateCategory(category.id, data) : adminApi.createCategory(data);
    },
    onSuccess: (c) => {
      toast.success(`Saved “${c.name}”.`);
      onDone();
    },
    onError: (e) => {
      if (e instanceof ApiError && e.status === 422 && e.details.length) setErrors(e.fieldErrors());
      else setErrors({ name: errorMessage(e) });
    },
  });

  function submit(event: FormEvent) {
    event.preventDefault();
    if (name.trim().length < 2) {
      setErrors({ name: "Name is required." });
      return;
    }
    save.mutate();
  }

  return (
    <form onSubmit={submit} className="space-y-4" noValidate data-testid="category-form">
      <FormField id="category-name" label="Name" error={errors.name} testId="category-name">
        <Input id="category-name" value={name} maxLength={100} onChange={(e) => setName(e.target.value)} aria-invalid={Boolean(errors.name)} data-testid="category-name-input" />
      </FormField>
      <FormField id="category-parent" label="Parent" error={errors.parent_id} testId="category-parent">
        <Select id="category-parent" value={parentId} onChange={(e) => setParentId(e.target.value)} data-testid="category-parent-select">
          <option value="">None (top level)</option>
          {parents.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </Select>
      </FormField>
      <FormField id="category-description" label="Description (optional)" testId="category-description">
        <Textarea id="category-description" value={description} onChange={(e) => setDescription(e.target.value)} className="min-h-20" data-testid="category-description-input" />
      </FormField>
      <FormField id="category-order" label="Display order" error={errors.display_order} testId="category-order">
        <Input id="category-order" type="number" min={0} value={order} onChange={(e) => setOrder(e.target.value)} data-testid="category-order-input" />
      </FormField>
      <Checkbox id="category-active" label="Active" checked={active} onChange={(e) => setActive(e.target.checked)} data-testid="category-active" />
      <div className="flex justify-end border-t border-border pt-4">
        <Button type="submit" className="bg-admin-accent hover:bg-admin-accent-hover" disabled={save.isPending} data-testid="category-save">
          {save.isPending ? "Saving…" : "Save category"}
        </Button>
      </div>
    </form>
  );
}
