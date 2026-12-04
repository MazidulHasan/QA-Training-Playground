import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Lock, Pencil, Plus, Trash2, Unlock } from "lucide-react";
import { useState, type FormEvent } from "react";
import { toast } from "sonner";

import { ApiError, errorMessage } from "@/api/client";
import { adminApi } from "@/api/endpoints";
import type { AdminUser, Role } from "@/api/types";
import { useAuth } from "@/auth/AuthProvider";
import { AdminPageHeader, SearchInput, useListParams } from "@/components/admin/AdminCommon";
import { ConfirmDialog } from "@/components/common/ConfirmDialog";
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
import { formatDateTime } from "@/lib/utils";

export function UsersAdminPage() {
  const { hasPermission, user: me } = useAuth();
  const canWrite = hasPermission("users:write");
  const queryClient = useQueryClient();
  const list = useListParams();
  const q = list.get("q");
  const role = list.get("role");
  const status = list.get("status");
  const users = useQuery({
    queryKey: ["admin", "users", list.page, q, role, status],
    queryFn: () => adminApi.users({ page: list.page, q, role, status }),
    placeholderData: keepPreviousData,
  });
  const roles = useQuery({ queryKey: ["admin", "roles"], queryFn: adminApi.roles });
  const [editing, setEditing] = useState<AdminUser | "new" | null>(null);
  const [deleting, setDeleting] = useState<AdminUser | null>(null);
  const refresh = () => queryClient.invalidateQueries({ queryKey: ["admin", "users"] });

  const toggleLock = useMutation({
    mutationFn: (u: AdminUser) => adminApi.updateUser(u.id, { is_locked: !u.is_locked }),
    onSuccess: (u) => {
      toast.success(u.is_locked ? `${u.username} is locked and signed out.` : `${u.username} is unlocked.`);
      refresh();
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const remove = useMutation({
    mutationFn: (u: AdminUser) => adminApi.deleteUser(u.id),
    onSuccess: () => {
      toast.success("User deleted.");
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
        title="Users"
        description="Accounts, roles and access. Locking a user signs them out everywhere."
        actions={
          canWrite && (
            <Button className="bg-admin-accent hover:bg-admin-accent-hover" onClick={() => setEditing("new")} data-testid="user-create">
              <Plus /> New user
            </Button>
          )
        }
      />
      <div className="mb-4 flex flex-col gap-3 sm:flex-row">
        <SearchInput value={q} onChange={(v) => list.set({ q: v })} placeholder="Search name, username or e-mail" />
        <Select value={role ?? ""} onChange={(e) => list.set({ role: e.target.value })} className="sm:w-40" aria-label="Filter by role" data-testid="users-role-filter">
          <option value="">All roles</option>
          {roles.data?.map((r) => <option key={r.id} value={r.name}>{r.name}</option>)}
        </Select>
        <Select value={status ?? ""} onChange={(e) => list.set({ status: e.target.value })} className="sm:w-40" aria-label="Filter by status" data-testid="users-status-filter">
          <option value="">All statuses</option>
          <option value="active">Active</option>
          <option value="locked">Locked</option>
          <option value="inactive">Inactive</option>
        </Select>
      </div>
      {users.isLoading ? (
        <PageLoader />
      ) : users.isError ? (
        <ErrorState error={users.error} onRetry={() => users.refetch()} />
      ) : users.data && users.data.items.length === 0 ? (
        <Card><EmptyState title="No users match" testId="users-empty" /></Card>
      ) : users.data ? (
        <div className="space-y-4">
          <Card className="overflow-hidden">
            <Table data-testid="users-table">
              <THead>
                <tr>
                  <TH>User</TH>
                  <TH>Roles</TH>
                  <TH>Status</TH>
                  <TH className="text-right">Orders</TH>
                  <TH>Last login</TH>
                  {canWrite && <TH className="text-right">Actions</TH>}
                </tr>
              </THead>
              <TBody>
                {users.data.items.map((u) => {
                  const self = u.id === me?.id;
                  return (
                    <TR key={u.id} data-testid={`user-row-${u.username}`}>
                      <TD>
                        <p className="font-medium">{u.full_name}{self && <span className="ml-1.5 text-xs text-muted-foreground">(you)</span>}</p>
                        <p className="text-xs text-muted-foreground">@{u.username} · {u.email}</p>
                      </TD>
                      <TD>
                        <div className="flex flex-wrap gap-1">
                          {u.roles.map((r) => <Badge key={r} variant={r === "admin" ? "danger" : r === "support" ? "warning" : "neutral"}>{r}</Badge>)}
                          {u.persona && <Badge variant="primary" title="Test persona">{u.persona}</Badge>}
                        </div>
                      </TD>
                      <TD>
                        {!u.is_active ? (
                          <Badge data-testid="user-status" data-status="inactive">Inactive</Badge>
                        ) : u.is_locked ? (
                          <Badge variant="danger" data-testid="user-status" data-status="locked" title={u.locked_reason ?? undefined}>Locked</Badge>
                        ) : (
                          <Badge variant="success" data-testid="user-status" data-status="active">Active</Badge>
                        )}
                      </TD>
                      <TD className="text-right tabular-nums">{u.order_count}</TD>
                      <TD className="whitespace-nowrap text-muted-foreground">{formatDateTime(u.last_login_at)}</TD>
                      {canWrite && (
                        <TD>
                          <div className="flex justify-end gap-1">
                            <Button variant="ghost" size="icon" className="size-8" disabled={self || toggleLock.isPending} onClick={() => toggleLock.mutate(u)} aria-label={u.is_locked ? `Unlock ${u.username}` : `Lock ${u.username}`} data-testid="user-toggle-lock">
                              {u.is_locked ? <Unlock /> : <Lock />}
                            </Button>
                            <Button variant="ghost" size="icon" className="size-8" disabled={self} onClick={() => setEditing(u)} aria-label={`Edit ${u.username}`} data-testid="user-edit">
                              <Pencil />
                            </Button>
                            <Button variant="ghost" size="icon" className="size-8 text-danger hover:bg-danger-soft" disabled={self} onClick={() => setDeleting(u)} aria-label={`Delete ${u.username}`} data-testid="user-delete">
                              <Trash2 />
                            </Button>
                          </div>
                        </TD>
                      )}
                    </TR>
                  );
                })}
              </TBody>
            </Table>
          </Card>
          <Pagination page={users.data.page} pages={users.data.pages} total={users.data.total} pageSize={users.data.page_size} onChange={list.setPage} noun="users" />
        </div>
      ) : null}

      <Dialog open={editing !== null} onOpenChange={(open) => !open && setEditing(null)}>
        <DialogContent title={editing === "new" ? "New user" : `Edit ${editing?.username}`} size="lg" data-testid="user-dialog">
          {editing !== null && (
            <UserForm user={editing === "new" ? null : editing} roles={roles.data ?? []} onDone={() => { setEditing(null); refresh(); }} />
          )}
        </DialogContent>
      </Dialog>
      <ConfirmDialog
        open={deleting !== null}
        onOpenChange={(open) => !open && setDeleting(null)}
        title="Delete user?"
        description={`${deleting?.username} will be deleted. Users with orders cannot be deleted; deactivate them instead.`}
        confirmLabel="Delete"
        destructive
        pending={remove.isPending}
        onConfirm={() => deleting && remove.mutate(deleting)}
        testId="user-delete-dialog"
      />
    </div>
  );
}

function UserForm({ user, roles, onDone }: { user: AdminUser | null; roles: Role[]; onDone: () => void }) {
  const [form, setForm] = useState({
    username: user?.username ?? "",
    email: user?.email ?? "",
    password: "",
    first_name: user?.first_name ?? "",
    last_name: user?.last_name ?? "",
    phone: user?.phone ?? "",
    roles: user?.roles ?? ["customer"],
    is_active: user?.is_active ?? true,
    is_locked: user?.is_locked ?? false,
    locked_reason: user?.locked_reason ?? "",
  });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const set = (changes: Partial<typeof form>) => setForm((f) => ({ ...f, ...changes }));

  const save = useMutation({
    mutationFn: () => {
      const common = {
        email: form.email.trim(),
        first_name: form.first_name.trim(),
        last_name: form.last_name.trim(),
        phone: form.phone.trim() || null,
        roles: form.roles,
      };
      if (user) {
        return adminApi.updateUser(user.id, {
          ...common,
          is_active: form.is_active,
          is_locked: form.is_locked,
          locked_reason: form.is_locked ? form.locked_reason.trim() || null : null,
        });
      }
      return adminApi.createUser({ ...common, username: form.username.trim(), password: form.password });
    },
    onSuccess: (u) => {
      toast.success(user ? `Saved ${u.username}.` : `Created ${u.username}.`);
      onDone();
    },
    onError: (e) => {
      if (e instanceof ApiError && e.details.some((d) => d.field)) setErrors(e.fieldErrors());
      else setErrors({ form: errorMessage(e) });
    },
  });

  function submit(event: FormEvent) {
    event.preventDefault();
    const found: Record<string, string> = {};
    if (!user && !/^[a-z0-9_.]{3,50}$/.test(form.username.trim())) found.username = "3–50 lowercase letters, digits, dots or underscores.";
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(form.email.trim())) found.email = "Enter a valid e-mail address.";
    if (!user && (form.password.length < 8 || !/[A-Za-z]/.test(form.password) || !/\d/.test(form.password))) found.password = "At least 8 characters with letters and a number.";
    if (!form.first_name.trim()) found.first_name = "Required.";
    if (!form.last_name.trim()) found.last_name = "Required.";
    if (form.roles.length === 0) found.roles = "Choose at least one role.";
    setErrors(found);
    if (Object.keys(found).length === 0) save.mutate();
  }

  const text = (key: "username" | "email" | "password" | "first_name" | "last_name" | "phone" | "locked_reason", label: string, props: Record<string, unknown> = {}) => (
    <FormField id={`user-${key}`} label={label} error={errors[key]} testId={`user-${key}`}>
      <Input id={`user-${key}`} value={form[key]} onChange={(e) => set({ [key]: e.target.value })} aria-invalid={Boolean(errors[key])} data-testid={`user-${key}-input`} {...props} />
    </FormField>
  );

  return (
    <form onSubmit={submit} className="space-y-4" noValidate data-testid="user-form">
      {errors.form && <p role="alert" className="rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger" data-testid="user-form-error">{errors.form}</p>}
      <div className="grid gap-4 sm:grid-cols-2">
        {text("username", "Username", { disabled: Boolean(user), maxLength: 50, autoComplete: "off" })}
        {text("email", "E-mail", { type: "email", maxLength: 255 })}
        {text("first_name", "First name", { maxLength: 100 })}
        {text("last_name", "Last name", { maxLength: 100 })}
        {!user && text("password", "Initial password", { type: "password", autoComplete: "new-password", maxLength: 64 })}
        {text("phone", "Phone (optional)", { type: "tel", maxLength: 30 })}
      </div>
      <fieldset data-testid="user-roles">
        <legend className="mb-2 text-sm font-medium">Roles</legend>
        <div className="space-y-2">
          {roles.map((r) => (
            <Checkbox
              key={r.id}
              id={`user-role-${r.name}`}
              label={<><span className="font-medium">{r.name}</span> <span className="text-muted-foreground">· {r.description}</span></>}
              checked={form.roles.includes(r.name)}
              onChange={(e) => set({ roles: e.target.checked ? [...form.roles, r.name] : form.roles.filter((n) => n !== r.name) })}
              data-testid={`user-role-${r.name}`}
            />
          ))}
        </div>
        {errors.roles && <p role="alert" className="mt-1 text-xs font-medium text-danger">{errors.roles}</p>}
      </fieldset>
      {user && (
        <div className="space-y-3 border-t border-border pt-4">
          <Checkbox id="user-active" label="Account active" checked={form.is_active} onChange={(e) => set({ is_active: e.target.checked })} data-testid="user-active" />
          <Checkbox id="user-locked" label="Locked" checked={form.is_locked} onChange={(e) => set({ is_locked: e.target.checked })} data-testid="user-locked" />
          {form.is_locked && text("locked_reason", "Lock reason (optional)", { maxLength: 255 })}
        </div>
      )}
      <div className="flex justify-end border-t border-border pt-4">
        <Button type="submit" className="bg-admin-accent hover:bg-admin-accent-hover" disabled={save.isPending} data-testid="user-save">
          {save.isPending ? "Saving…" : user ? "Save changes" : "Create user"}
        </Button>
      </div>
    </form>
  );
}
