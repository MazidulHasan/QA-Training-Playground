import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Pencil, Plus, Trash2 } from "lucide-react";
import { useState, type FormEvent } from "react";
import { toast } from "sonner";

import { ApiError, errorMessage } from "@/api/client";
import { adminApi } from "@/api/endpoints";
import type { AdminProduct, CategoryNode, ProductWrite } from "@/api/types";
import { useAuth } from "@/auth/AuthProvider";
import { AdminPageHeader, SearchInput, useListParams } from "@/components/admin/AdminCommon";
import { ConfirmDialog } from "@/components/common/ConfirmDialog";
import { StockBadge } from "@/components/common/StatusBadge";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { Pagination } from "@/components/ui/pagination";
import { Select } from "@/components/ui/select";
import { PageLoader } from "@/components/ui/spinner";
import { EmptyState, ErrorState } from "@/components/ui/states";
import { TBody, TD, TH, THead, TR, Table } from "@/components/ui/table";
import { Textarea } from "@/components/ui/textarea";
import { formatMoney } from "@/lib/format";

export function ProductsAdminPage() {
  const { hasPermission } = useAuth();
  const canWrite = hasPermission("products:write");
  const queryClient = useQueryClient();
  const list = useListParams();
  const q = list.get("q");
  const sort = list.get("sort") ?? "newest";
  const products = useQuery({
    queryKey: ["admin", "products", list.page, q, sort],
    queryFn: () => adminApi.products({ page: list.page, q, sort }),
    placeholderData: keepPreviousData,
  });
  const categories = useQuery({ queryKey: ["admin", "categories"], queryFn: adminApi.categories });
  const [editing, setEditing] = useState<AdminProduct | "new" | null>(null);
  const [deleting, setDeleting] = useState<AdminProduct | null>(null);

  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: ["admin"] });
    queryClient.invalidateQueries({ queryKey: ["products"] });
  };
  const toggleActive = useMutation({
    mutationFn: (p: AdminProduct) => adminApi.updateProduct(p.id, { is_active: !p.is_active }),
    onSuccess: (p) => {
      toast.success(`${p.name} is now ${p.is_active ? "active" : "hidden from the store"}.`);
      refresh();
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const remove = useMutation({
    mutationFn: (p: AdminProduct) => adminApi.deleteProduct(p.id),
    onSuccess: () => {
      toast.success("Product deleted.");
      setDeleting(null);
      refresh();
    },
    onError: (e) => {
      toast.error(errorMessage(e));
      setDeleting(null);
    },
  });

  return (
    <div>
      <AdminPageHeader
        title="Products"
        description="Manage the catalogue. Price changes never alter existing orders."
        actions={
          canWrite && (
            <Button className="bg-admin-accent hover:bg-admin-accent-hover" onClick={() => setEditing("new")} data-testid="product-create">
              <Plus /> New product
            </Button>
          )
        }
      />
      <div className="mb-4 flex flex-col gap-3 sm:flex-row">
        <SearchInput value={q} onChange={(v) => list.set({ q: v })} placeholder="Search name, SKU or brand" />
        <Select value={sort} onChange={(e) => list.set({ sort: e.target.value })} className="sm:w-48" aria-label="Sort products" data-testid="admin-products-sort">
          <option value="newest">Newest</option>
          <option value="name_asc">Name A–Z</option>
          <option value="price_asc">Price: low to high</option>
          <option value="price_desc">Price: high to low</option>
        </Select>
      </div>

      {products.isLoading ? (
        <PageLoader />
      ) : products.isError ? (
        <ErrorState error={products.error} onRetry={() => products.refetch()} />
      ) : products.data && products.data.items.length === 0 ? (
        <Card><EmptyState title="No products found" testId="admin-products-empty" /></Card>
      ) : products.data ? (
        <div className="space-y-4">
          <Card className="overflow-hidden">
            <Table data-testid="admin-products-table">
              <THead>
                <tr>
                  <TH>Product</TH>
                  <TH>Category</TH>
                  <TH className="text-right">Price</TH>
                  <TH>Stock</TH>
                  <TH>Status</TH>
                  {canWrite && <TH className="text-right">Actions</TH>}
                </tr>
              </THead>
              <TBody>
                {products.data.items.map((p) => (
                  <TR key={p.id} data-testid={`admin-product-${p.sku}`}>
                    <TD>
                      <p className="font-medium">{p.name}</p>
                      <p className="text-xs text-muted-foreground">
                        {p.sku}
                        {p.brand ? ` · ${p.brand}` : ""}
                      </p>
                    </TD>
                    <TD className="text-muted-foreground">{p.category_names.join(", ")}</TD>
                    <TD className="text-right tabular-nums">
                      {formatMoney(p.price)}
                      {p.compare_at_price && <p className="text-xs text-muted-foreground line-through">{formatMoney(p.compare_at_price)}</p>}
                    </TD>
                    <TD>
                      <div className="flex items-center gap-2">
                        <span className="tabular-nums">{p.quantity_available}</span>
                        <StockBadge status={p.stock_status} />
                      </div>
                    </TD>
                    <TD>
                      <div className="flex flex-wrap gap-1">
                        <Badge variant={p.is_active ? "success" : "neutral"} data-testid="admin-product-active">
                          {p.is_active ? "Active" : "Hidden"}
                        </Badge>
                        {p.is_featured && <Badge variant="primary">Featured</Badge>}
                      </div>
                    </TD>
                    {canWrite && (
                      <TD>
                        <div className="flex justify-end gap-1">
                          <Button variant="ghost" size="sm" onClick={() => toggleActive.mutate(p)} disabled={toggleActive.isPending} data-testid="admin-product-toggle">
                            {p.is_active ? "Hide" : "Activate"}
                          </Button>
                          <Button variant="ghost" size="icon" className="size-8" onClick={() => setEditing(p)} aria-label={`Edit ${p.name}`} data-testid="admin-product-edit">
                            <Pencil />
                          </Button>
                          <Button variant="ghost" size="icon" className="size-8 text-danger hover:bg-danger-soft" onClick={() => setDeleting(p)} aria-label={`Delete ${p.name}`} data-testid="admin-product-delete">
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
          <Pagination page={products.data.page} pages={products.data.pages} total={products.data.total} pageSize={products.data.page_size} onChange={list.setPage} noun="products" />
        </div>
      ) : null}

      <Dialog open={editing !== null} onOpenChange={(open) => !open && setEditing(null)}>
        <DialogContent title={editing === "new" ? "New product" : "Edit product"} size="lg" data-testid="product-dialog">
          {editing !== null && (
            <ProductForm
              product={editing === "new" ? null : editing}
              categories={categories.data ?? []}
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
        title="Delete product?"
        description={`“${deleting?.name}” will be removed permanently. Products that appear in orders cannot be deleted; hide them instead.`}
        confirmLabel="Delete"
        destructive
        pending={remove.isPending}
        onConfirm={() => deleting && remove.mutate(deleting)}
        testId="product-delete-dialog"
      />
    </div>
  );
}

function flatten(nodes: CategoryNode[]): { id: number; label: string }[] {
  return nodes.flatMap((n) => [{ id: n.id, label: n.name }, ...n.children.map((c) => ({ id: c.id, label: `${n.name} › ${c.name}` }))]);
}

function ProductForm({ product, categories, onDone }: { product: AdminProduct | null; categories: CategoryNode[]; onDone: () => void }) {
  const [form, setForm] = useState({
    sku: product?.sku ?? "",
    name: product?.name ?? "",
    brand: product?.brand ?? "",
    description: product?.description ?? "",
    price: product?.price.toString() ?? "",
    compare_at_price: product?.compare_at_price?.toString() ?? "",
    quantity_available: "10",
    low_stock_threshold: "",
    is_active: product?.is_active ?? true,
    is_featured: product?.is_featured ?? false,
    category_ids: product?.category_ids ?? [],
  });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const set = (changes: Partial<typeof form>) => setForm((f) => ({ ...f, ...changes }));

  const save = useMutation({
    mutationFn: () => {
      const base = {
        name: form.name.trim(),
        brand: form.brand.trim() || null,
        description: form.description.trim(),
        price: Number(form.price),
        compare_at_price: form.compare_at_price ? Number(form.compare_at_price) : null,
        is_active: form.is_active,
        is_featured: form.is_featured,
        category_ids: form.category_ids,
      };
      if (product) return adminApi.updateProduct(product.id, base);
      const payload: ProductWrite = {
        ...base,
        sku: form.sku.trim().toUpperCase(),
        quantity_available: Number(form.quantity_available),
        // Blank means "use the store default" (setting store.low_stock_threshold_default).
        low_stock_threshold: form.low_stock_threshold.trim() === "" ? undefined : Number(form.low_stock_threshold),
      };
      return adminApi.createProduct(payload);
    },
    onSuccess: (p) => {
      toast.success(product ? `Saved “${p.name}”.` : `Created “${p.name}”.`);
      onDone();
    },
    onError: (e) => {
      if (e instanceof ApiError && e.status === 422 && e.details.length) setErrors(e.fieldErrors());
      else if (e instanceof ApiError && e.code === "SKU_ALREADY_EXISTS") setErrors({ sku: e.message });
      else setErrors({ form: errorMessage(e) });
    },
  });

  function submit(event: FormEvent) {
    event.preventDefault();
    const found: Record<string, string> = {};
    if (!product && !/^[A-Za-z0-9][A-Za-z0-9-]{2,31}$/.test(form.sku.trim())) found.sku = "3–32 letters, digits or dashes.";
    if (form.name.trim().length < 2) found.name = "Name is required.";
    if (form.description.trim().length < 10) found.description = "Description must be at least 10 characters.";
    const price = Number(form.price);
    if (form.price === "" || !(price >= 0)) found.price = "Enter a price of 0 or more.";
    if (form.compare_at_price && !(Number(form.compare_at_price) > price)) found.compare_at_price = "Must be higher than the price.";
    if (form.category_ids.length === 0) found.category_ids = "Choose at least one category.";
    if (!product && !(Number(form.quantity_available) >= 0)) found.quantity_available = "Enter 0 or more.";
    setErrors(found);
    if (Object.keys(found).length === 0) save.mutate();
  }

  const text = (key: "sku" | "name" | "brand" | "price" | "compare_at_price" | "quantity_available" | "low_stock_threshold", label: string, props: Record<string, unknown> = {}) => (
    <FormField id={`product-${key}`} label={label} error={errors[key]} testId={`product-${key}`}>
      <Input id={`product-${key}`} value={form[key]} onChange={(e) => set({ [key]: e.target.value })} aria-invalid={Boolean(errors[key])} data-testid={`product-${key}-input`} {...props} />
    </FormField>
  );

  return (
    <form onSubmit={submit} className="space-y-4" noValidate data-testid="product-form">
      {errors.form && <p role="alert" className="rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger" data-testid="product-form-error">{errors.form}</p>}
      <div className="grid gap-4 sm:grid-cols-2">
        {text("sku", "SKU", { disabled: Boolean(product), maxLength: 32, placeholder: "ABC-001" })}
        {text("brand", "Brand (optional)", { maxLength: 100 })}
      </div>
      {text("name", "Name", { maxLength: 200 })}
      <FormField id="product-description" label="Description" error={errors.description} testId="product-description">
        <Textarea id="product-description" value={form.description} onChange={(e) => set({ description: e.target.value })} aria-invalid={Boolean(errors.description)} data-testid="product-description-input" />
      </FormField>
      <div className="grid gap-4 sm:grid-cols-2">
        {text("price", "Price (USD)", { type: "number", step: "0.01", min: 0 })}
        {text("compare_at_price", "Compare-at price (optional)", { type: "number", step: "0.01", min: 0 })}
      </div>
      {!product && (
        <div className="grid gap-4 sm:grid-cols-2">
          {text("quantity_available", "Initial stock", { type: "number", min: 0 })}
          {text("low_stock_threshold", "Low-stock threshold", { type: "number", min: 0, placeholder: "Store default" })}
        </div>
      )}
      <fieldset className="space-y-2" data-testid="product-categories">
        <legend className="mb-1.5 text-sm font-medium">Categories</legend>
        <div className="grid max-h-40 gap-2 overflow-y-auto rounded-lg border border-border p-3 sm:grid-cols-2">
          {flatten(categories).map((c) => (
            <Checkbox
              key={c.id}
              id={`product-category-${c.id}`}
              label={c.label}
              checked={form.category_ids.includes(c.id)}
              onChange={(e) => set({ category_ids: e.target.checked ? [...form.category_ids, c.id] : form.category_ids.filter((id) => id !== c.id) })}
              data-testid={`product-category-${c.id}`}
            />
          ))}
        </div>
        {errors.category_ids && <p role="alert" className="text-xs font-medium text-danger" data-testid="product-category_ids-error">{errors.category_ids}</p>}
      </fieldset>
      <div className="flex flex-wrap gap-6">
        <Checkbox id="product-active" label="Active (visible in store)" checked={form.is_active} onChange={(e) => set({ is_active: e.target.checked })} data-testid="product-active" />
        <Checkbox id="product-featured" label="Featured" checked={form.is_featured} onChange={(e) => set({ is_featured: e.target.checked })} data-testid="product-featured" />
      </div>
      <div className="flex justify-end gap-2 border-t border-border pt-4">
        <Button type="submit" className="bg-admin-accent hover:bg-admin-accent-hover" disabled={save.isPending} data-testid="product-save">
          {save.isPending ? "Saving…" : product ? "Save changes" : "Create product"}
        </Button>
      </div>
    </form>
  );
}
