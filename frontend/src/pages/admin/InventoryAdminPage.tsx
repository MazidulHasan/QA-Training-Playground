import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowDownUp, Pencil } from "lucide-react";
import { useState, type FormEvent } from "react";
import { toast } from "sonner";

import { ApiError, errorMessage } from "@/api/client";
import { adminApi } from "@/api/endpoints";
import type { InventoryItem } from "@/api/types";
import { useAuth } from "@/auth/AuthProvider";
import { AdminPageHeader, SearchInput, useListParams } from "@/components/admin/AdminCommon";
import { StockBadge } from "@/components/common/StatusBadge";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { Pagination } from "@/components/ui/pagination";
import { Select } from "@/components/ui/select";
import { PageLoader } from "@/components/ui/spinner";
import { EmptyState, ErrorState } from "@/components/ui/states";
import { TBody, TD, TH, THead, TR, Table } from "@/components/ui/table";
import { formatDateTime } from "@/lib/utils";

export function InventoryAdminPage() {
  const { hasPermission } = useAuth();
  const canWrite = hasPermission("inventory:write");
  const list = useListParams();
  const q = list.get("q");
  const stockStatus = list.get("stock_status");
  const inventory = useQuery({
    queryKey: ["admin", "inventory", list.page, q, stockStatus],
    queryFn: () => adminApi.inventory({ page: list.page, q, stock_status: stockStatus }),
    placeholderData: keepPreviousData,
  });
  const [editing, setEditing] = useState<InventoryItem | null>(null);
  const [adjusting, setAdjusting] = useState<InventoryItem | null>(null);

  return (
    <div>
      <AdminPageHeader title="Inventory" description="Stock levels. Edits use optimistic locking: a stale version is rejected with 409." />
      <div className="mb-4 flex flex-col gap-3 sm:flex-row">
        <SearchInput value={q} onChange={(v) => list.set({ q: v })} placeholder="Search product or SKU" />
        <Select value={stockStatus ?? ""} onChange={(e) => list.set({ stock_status: e.target.value })} className="sm:w-48" aria-label="Filter by stock status" data-testid="inventory-status-filter">
          <option value="">All stock levels</option>
          <option value="in_stock">In stock</option>
          <option value="low_stock">Low stock</option>
          <option value="out_of_stock">Out of stock</option>
        </Select>
      </div>
      {inventory.isLoading ? (
        <PageLoader />
      ) : inventory.isError ? (
        <ErrorState error={inventory.error} onRetry={() => inventory.refetch()} />
      ) : inventory.data && inventory.data.items.length === 0 ? (
        <Card><EmptyState title="No inventory records match" testId="inventory-empty" /></Card>
      ) : inventory.data ? (
        <div className="space-y-4">
          <Card className="overflow-hidden">
            <Table data-testid="inventory-table">
              <THead>
                <tr>
                  <TH>Product</TH>
                  <TH className="text-right">Available</TH>
                  <TH className="text-right">Threshold</TH>
                  <TH>Status</TH>
                  <TH>Location</TH>
                  <TH className="text-right">Version</TH>
                  <TH>Updated</TH>
                  {canWrite && <TH className="text-right">Actions</TH>}
                </tr>
              </THead>
              <TBody>
                {inventory.data.items.map((item) => (
                  <TR key={item.product_id} data-testid={`inventory-row-${item.sku}`}>
                    <TD>
                      <p className="font-medium">{item.product_name}</p>
                      <p className="text-xs text-muted-foreground">{item.sku}{item.is_active ? "" : " · hidden"}</p>
                    </TD>
                    <TD className="text-right font-semibold tabular-nums" data-testid="inventory-quantity">{item.quantity_available}</TD>
                    <TD className="text-right tabular-nums text-muted-foreground">{item.low_stock_threshold}</TD>
                    <TD><StockBadge status={item.stock_status} testId="inventory-stock-status" /></TD>
                    <TD className="text-muted-foreground">{item.warehouse_location ?? "—"}</TD>
                    <TD className="text-right tabular-nums text-muted-foreground" data-testid="inventory-version">{item.version}</TD>
                    <TD className="whitespace-nowrap text-muted-foreground">{formatDateTime(item.updated_at)}</TD>
                    {canWrite && (
                      <TD>
                        <div className="flex justify-end gap-1">
                          <Button variant="ghost" size="sm" onClick={() => setAdjusting(item)} data-testid="inventory-adjust">
                            <ArrowDownUp /> Adjust
                          </Button>
                          <Button variant="ghost" size="icon" className="size-8" onClick={() => setEditing(item)} aria-label={`Edit stock of ${item.product_name}`} data-testid="inventory-edit">
                            <Pencil />
                          </Button>
                        </div>
                      </TD>
                    )}
                  </TR>
                ))}
              </TBody>
            </Table>
          </Card>
          <Pagination page={inventory.data.page} pages={inventory.data.pages} total={inventory.data.total} pageSize={inventory.data.page_size} onChange={list.setPage} noun="products" />
        </div>
      ) : null}

      <Dialog open={editing !== null} onOpenChange={(open) => !open && setEditing(null)}>
        <DialogContent title="Edit stock" description={editing?.product_name} size="sm" data-testid="inventory-edit-dialog">
          {editing && <EditStockForm item={editing} onDone={() => setEditing(null)} />}
        </DialogContent>
      </Dialog>
      <Dialog open={adjusting !== null} onOpenChange={(open) => !open && setAdjusting(null)}>
        <DialogContent title="Adjust stock" description={adjusting?.product_name} size="sm" data-testid="inventory-adjust-dialog">
          {adjusting && <AdjustStockForm item={adjusting} onDone={() => setAdjusting(null)} />}
        </DialogContent>
      </Dialog>
    </div>
  );
}

function useRefreshInventory() {
  const queryClient = useQueryClient();
  return () => {
    queryClient.invalidateQueries({ queryKey: ["admin"] });
    queryClient.invalidateQueries({ queryKey: ["products"] });
    queryClient.invalidateQueries({ queryKey: ["product"] });
  };
}

function EditStockForm({ item, onDone }: { item: InventoryItem; onDone: () => void }) {
  const refresh = useRefreshInventory();
  const [quantity, setQuantity] = useState(String(item.quantity_available));
  const [threshold, setThreshold] = useState(String(item.low_stock_threshold));
  const [location, setLocation] = useState(item.warehouse_location ?? "");
  const [error, setError] = useState<{ message: string; conflict: boolean } | null>(null);
  const save = useMutation({
    mutationFn: () =>
      adminApi.updateInventory(item.product_id, {
        quantity_available: Number(quantity),
        low_stock_threshold: Number(threshold),
        warehouse_location: location.trim() || null,
        version: item.version,
      }),
    onSuccess: (updated) => {
      toast.success(`Stock for ${updated.sku} set to ${updated.quantity_available}.`);
      refresh();
      onDone();
    },
    onError: (e) => {
      const conflict = e instanceof ApiError && e.code === "VERSION_CONFLICT";
      setError({ message: errorMessage(e), conflict });
      if (conflict) refresh();
    },
  });

  function submit(event: FormEvent) {
    event.preventDefault();
    if (!(Number.isInteger(Number(quantity)) && Number(quantity) >= 0) || !(Number.isInteger(Number(threshold)) && Number(threshold) >= 0)) {
      setError({ message: "Quantities must be whole numbers of 0 or more.", conflict: false });
      return;
    }
    save.mutate();
  }

  return (
    <form onSubmit={submit} className="space-y-4" noValidate data-testid="inventory-edit-form">
      {error && (
        <Alert variant={error.conflict ? "warning" : "danger"} title={error.conflict ? "Someone else changed this stock" : undefined} data-testid="inventory-edit-error">
          {error.message}
          {error.conflict && " Close this dialog and reopen it to edit the latest values."}
        </Alert>
      )}
      <FormField id="inventory-quantity" label="Quantity available" testId="inventory-quantity">
        <Input id="inventory-quantity" type="number" min={0} value={quantity} onChange={(e) => setQuantity(e.target.value)} data-testid="inventory-quantity-input" />
      </FormField>
      <FormField id="inventory-threshold" label="Low-stock threshold" testId="inventory-threshold">
        <Input id="inventory-threshold" type="number" min={0} value={threshold} onChange={(e) => setThreshold(e.target.value)} data-testid="inventory-threshold-input" />
      </FormField>
      <FormField id="inventory-location" label="Warehouse location (optional)" testId="inventory-location">
        <Input id="inventory-location" value={location} maxLength={50} onChange={(e) => setLocation(e.target.value)} data-testid="inventory-location-input" />
      </FormField>
      <p className="text-xs text-muted-foreground">Editing version {item.version}.</p>
      <div className="flex justify-end border-t border-border pt-4">
        <Button type="submit" className="bg-admin-accent hover:bg-admin-accent-hover" disabled={save.isPending || error?.conflict} data-testid="inventory-save">
          {save.isPending ? "Saving…" : "Save"}
        </Button>
      </div>
    </form>
  );
}

function AdjustStockForm({ item, onDone }: { item: InventoryItem; onDone: () => void }) {
  const refresh = useRefreshInventory();
  const [delta, setDelta] = useState("");
  const [reason, setReason] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const adjust = useMutation({
    mutationFn: () => adminApi.adjustInventory(item.product_id, Number(delta), reason.trim()),
    onSuccess: (updated) => {
      toast.success(`Stock for ${updated.sku} is now ${updated.quantity_available}.`);
      refresh();
      onDone();
    },
    onError: (e) => setErrors({ form: errorMessage(e) }),
  });

  function submit(event: FormEvent) {
    event.preventDefault();
    const found: Record<string, string> = {};
    const n = Number(delta);
    if (!Number.isInteger(n) || n === 0) found.delta = "Enter a whole number other than 0 (negative removes stock).";
    else if (item.quantity_available + n < 0) found.delta = `Cannot remove more than ${item.quantity_available}.`;
    if (reason.trim().length < 3) found.reason = "Give a reason (at least 3 characters).";
    setErrors(found);
    if (Object.keys(found).length === 0) adjust.mutate();
  }

  return (
    <form onSubmit={submit} className="space-y-4" noValidate data-testid="inventory-adjust-form">
      {errors.form && <Alert variant="danger" data-testid="inventory-adjust-error">{errors.form}</Alert>}
      <p className="text-sm">Current stock: <strong className="tabular-nums">{item.quantity_available}</strong></p>
      <FormField id="adjust-delta" label="Change (+/−)" error={errors.delta} testId="adjust-delta">
        <Input id="adjust-delta" type="number" value={delta} placeholder="e.g. 10 or -2" onChange={(e) => setDelta(e.target.value)} aria-invalid={Boolean(errors.delta)} data-testid="adjust-delta-input" />
      </FormField>
      <FormField id="adjust-reason" label="Reason" error={errors.reason} testId="adjust-reason">
        <Input id="adjust-reason" value={reason} maxLength={255} placeholder="Delivery received, damaged in warehouse…" onChange={(e) => setReason(e.target.value)} aria-invalid={Boolean(errors.reason)} data-testid="adjust-reason-input" />
      </FormField>
      <div className="flex justify-end border-t border-border pt-4">
        <Button type="submit" className="bg-admin-accent hover:bg-admin-accent-hover" disabled={adjust.isPending} data-testid="adjust-save">
          {adjust.isPending ? "Saving…" : "Apply adjustment"}
        </Button>
      </div>
    </form>
  );
}
