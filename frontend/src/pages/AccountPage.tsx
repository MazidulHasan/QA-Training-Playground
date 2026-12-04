import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Clock, IdCard, KeyRound, MapPin, Pencil, Plus, ShieldCheck, Star, Trash2, UserRound } from "lucide-react";
import { useEffect, useState, type FormEvent } from "react";
import { toast } from "sonner";

import { accountApi, authApi } from "@/api/endpoints";
import type { Address, AddressInput } from "@/api/types";
import { useAuth } from "@/auth/AuthProvider";
import { getTokens } from "@/auth/tokenStorage";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { PageLoader, Spinner } from "@/components/ui/spinner";
import { ApiError, errorMessage } from "@/api/client";
import { AddressForm } from "@/components/shop/AddressForm";
import { ConfirmDialog } from "@/components/common/ConfirmDialog";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { EmptyState, ErrorState } from "@/components/ui/states";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { formatDate, formatDateTime, jwtExpiry } from "@/lib/utils";
import { useSearchParams } from "react-router";

function AccountOverview() {
  const { data: user, isLoading, error } = useQuery({ queryKey: ["auth", "me"], queryFn: authApi.me });

  if (isLoading) return <PageLoader label="Loading your account…" />;
  if (error || !user)
    return (
      <Alert variant="danger" data-testid="account-error">
        {errorMessage(error, "Could not load your account.")}
      </Alert>
    );

  const details: [string, string, string][] = [
    ["Full name", user.full_name, "account-full-name"],
    ["Username", user.username, "account-username"],
    ["E-mail", user.email, "account-email"],
    ["Phone", user.phone ?? "—", "account-phone"],
    ["Member since", formatDate(user.created_at), "account-member-since"],
    ["Last login", formatDateTime(user.last_login_at), "account-last-login"],
  ];

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        <Card className="lg:col-span-2" data-testid="account-profile">
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <IdCard className="size-5 text-primary" aria-hidden /> Profile
            </CardTitle>
          </CardHeader>
          <CardContent>
            <dl className="grid gap-x-6 gap-y-4 sm:grid-cols-2">
              {details.map(([label, value, testId]) => (
                <div key={label}>
                  <dt className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{label}</dt>
                  <dd className="mt-1 text-sm font-medium" data-testid={testId}>
                    {value}
                  </dd>
                </div>
              ))}
              <div>
                <dt className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Roles</dt>
                <dd className="mt-1 flex flex-wrap gap-1.5" data-testid="account-roles">
                  {user.roles.map((role) => (
                    <Badge key={role} variant="primary">
                      {role}
                    </Badge>
                  ))}
                </dd>
              </div>
              {user.persona && (
                <div>
                  <dt className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Persona</dt>
                  <dd className="mt-1" data-testid="account-persona">
                    <Badge variant="warning">{user.persona}</Badge>
                  </dd>
                </div>
              )}
            </dl>
          </CardContent>
        </Card>

        <SessionCard />

        <Card className="lg:col-span-3" data-testid="account-permissions">
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <ShieldCheck className="size-5 text-primary" aria-hidden /> Permissions
            </CardTitle>
            <CardDescription>Granted through your roles and enforced by the backend.</CardDescription>
          </CardHeader>
          <CardContent className="flex flex-wrap gap-2">
            {user.permissions.map((permission) => (
              <code
                key={permission}
                className="rounded-md bg-muted px-2 py-1 text-xs"
                data-testid={`permission-${permission}`}
              >
                {permission}
              </code>
            ))}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}

/** Shows when the access token expires; useful for session-expiration test scenarios. */
function SessionCard() {
  const expiry = jwtExpiry(getTokens()?.accessToken ?? null);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  const secondsLeft = expiry ? Math.max(0, Math.round(expiry - now / 1000)) : null;
  const minutes = secondsLeft !== null ? Math.floor(secondsLeft / 60) : 0;
  const seconds = secondsLeft !== null ? secondsLeft % 60 : 0;

  return (
    <Card data-testid="account-session">
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Clock className="size-5 text-primary" aria-hidden /> Session
        </CardTitle>
        <CardDescription>The access token refreshes automatically when it expires.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-3 text-sm">
        <div>
          <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Access token expires</p>
          <p className="mt-1 font-medium" data-testid="session-expires-at">
            {expiry ? formatDateTime(new Date(expiry * 1000).toISOString()) : "—"}
          </p>
        </div>
        <div>
          <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Time remaining</p>
          <p className="mt-1 font-mono text-lg font-semibold tabular-nums" data-testid="session-time-remaining">
            {secondsLeft !== null ? `${minutes}:${seconds.toString().padStart(2, "0")}` : "—"}
          </p>
        </div>
      </CardContent>
    </Card>
  );
}

const TABS = ["overview", "profile", "password", "addresses"] as const;
type Tab = (typeof TABS)[number];

export function AccountPage() {
  const [params, setParams] = useSearchParams();
  const tab = (TABS as readonly string[]).includes(params.get("tab") ?? "") ? (params.get("tab") as Tab) : "overview";

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight" data-testid="account-heading">
          My account
        </h1>
        <p className="text-sm text-muted-foreground">Your profile, addresses, roles and current session.</p>
      </div>
      <Tabs value={tab} onValueChange={(value) => setParams(value === "overview" ? {} : { tab: value }, { replace: true })}>
        <TabsList data-testid="account-tabs">
          <TabsTrigger value="overview" data-testid="account-tab-overview">
            <UserRound aria-hidden /> Overview
          </TabsTrigger>
          <TabsTrigger value="profile" data-testid="account-tab-profile">
            <Pencil aria-hidden /> Edit profile
          </TabsTrigger>
          <TabsTrigger value="password" data-testid="account-tab-password">
            <KeyRound aria-hidden /> Password
          </TabsTrigger>
          <TabsTrigger value="addresses" data-testid="account-tab-addresses">
            <MapPin aria-hidden /> Addresses
          </TabsTrigger>
        </TabsList>
        <TabsContent value="overview">
          <AccountOverview />
        </TabsContent>
        <TabsContent value="profile">
          <ProfileForm />
        </TabsContent>
        <TabsContent value="password">
          <PasswordForm />
        </TabsContent>
        <TabsContent value="addresses">
          <Addresses />
        </TabsContent>
      </Tabs>
    </div>
  );
}

function ProfileForm() {
  const { user, updateUser } = useAuth();
  const queryClient = useQueryClient();
  const [firstName, setFirstName] = useState(user?.first_name ?? "");
  const [lastName, setLastName] = useState(user?.last_name ?? "");
  const [phone, setPhone] = useState(user?.phone ?? "");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const save = useMutation({
    mutationFn: () =>
      accountApi.updateProfile({ first_name: firstName.trim(), last_name: lastName.trim(), phone: phone.trim() || null }),
    onSuccess: (profile) => {
      updateUser(profile);
      queryClient.setQueryData(["auth", "me"], profile);
      toast.success("Your profile has been updated.");
    },
    onError: (error) => {
      if (error instanceof ApiError && error.status === 422) setErrors(error.fieldErrors());
      else toast.error(errorMessage(error));
    },
  });

  function submit(event: FormEvent) {
    event.preventDefault();
    const found: Record<string, string> = {};
    if (!firstName.trim()) found.first_name = "First name is required.";
    if (!lastName.trim()) found.last_name = "Last name is required.";
    if (phone.trim() && !/^\+?[0-9 ()-]{6,30}$/.test(phone.trim())) found.phone = "Enter a valid phone number.";
    setErrors(found);
    if (Object.keys(found).length === 0) save.mutate();
  }

  return (
    <Card className="max-w-xl" data-testid="profile-form-card">
      <CardHeader>
        <CardTitle>Edit profile</CardTitle>
        <CardDescription>Your username and e-mail address cannot be changed here.</CardDescription>
      </CardHeader>
      <CardContent>
        <form onSubmit={submit} className="space-y-4" noValidate data-testid="profile-form">
          <div className="grid gap-4 sm:grid-cols-2">
            <FormField id="profile-first-name" label="First name" error={errors.first_name} testId="profile-first-name">
              <Input id="profile-first-name" value={firstName} maxLength={100} onChange={(e) => setFirstName(e.target.value)} aria-invalid={Boolean(errors.first_name)} data-testid="profile-first-name-input" />
            </FormField>
            <FormField id="profile-last-name" label="Last name" error={errors.last_name} testId="profile-last-name">
              <Input id="profile-last-name" value={lastName} maxLength={100} onChange={(e) => setLastName(e.target.value)} aria-invalid={Boolean(errors.last_name)} data-testid="profile-last-name-input" />
            </FormField>
          </div>
          <FormField id="profile-phone" label="Phone (optional)" error={errors.phone} testId="profile-phone">
            <Input id="profile-phone" type="tel" value={phone} maxLength={30} onChange={(e) => setPhone(e.target.value)} aria-invalid={Boolean(errors.phone)} data-testid="profile-phone-input" />
          </FormField>
          <Button type="submit" disabled={save.isPending} data-testid="profile-save">
            {save.isPending ? "Saving…" : "Save changes"}
          </Button>
        </form>
      </CardContent>
    </Card>
  );
}

function PasswordForm() {
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [confirm, setConfirm] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const change = useMutation({
    mutationFn: () => accountApi.changePassword(current, next),
    onSuccess: () => {
      toast.success("Password changed. Your other sessions have been signed out.");
      setCurrent("");
      setNext("");
      setConfirm("");
    },
    onError: (error) => {
      if (error instanceof ApiError && error.code === "INVALID_CURRENT_PASSWORD") setErrors({ current_password: error.message });
      else if (error instanceof ApiError && error.status === 422) {
        const fields = error.fieldErrors();
        setErrors(Object.keys(fields).length ? fields : { new_password: error.message });
      } else toast.error(errorMessage(error));
    },
  });

  function submit(event: FormEvent) {
    event.preventDefault();
    const found: Record<string, string> = {};
    if (!current) found.current_password = "Enter your current password.";
    if (next.length < 8) found.new_password = "Use at least 8 characters.";
    else if (!/[A-Za-z]/.test(next) || !/[0-9]/.test(next)) found.new_password = "Use letters and at least one number.";
    else if (next === current) found.new_password = "The new password must be different.";
    if (confirm !== next) found.confirm = "Passwords do not match.";
    setErrors(found);
    if (Object.keys(found).length === 0) change.mutate();
  }

  return (
    <Card className="max-w-xl" data-testid="password-form-card">
      <CardHeader>
        <CardTitle>Change password</CardTitle>
        <CardDescription>Other devices are signed out after a password change.</CardDescription>
      </CardHeader>
      <CardContent>
        <form onSubmit={submit} className="space-y-4" noValidate data-testid="password-form">
          <FormField id="current-password" label="Current password" error={errors.current_password} testId="current-password">
            <Input id="current-password" type="password" autoComplete="current-password" value={current} onChange={(e) => setCurrent(e.target.value)} aria-invalid={Boolean(errors.current_password)} data-testid="current-password-input" />
          </FormField>
          <FormField id="new-password" label="New password" error={errors.new_password} hint="At least 8 characters with letters and a number." testId="new-password">
            <Input id="new-password" type="password" autoComplete="new-password" value={next} maxLength={64} onChange={(e) => setNext(e.target.value)} aria-invalid={Boolean(errors.new_password)} data-testid="new-password-input" />
          </FormField>
          <FormField id="confirm-password" label="Confirm new password" error={errors.confirm} testId="confirm-password">
            <Input id="confirm-password" type="password" autoComplete="new-password" value={confirm} maxLength={64} onChange={(e) => setConfirm(e.target.value)} aria-invalid={Boolean(errors.confirm)} data-testid="confirm-password-input" />
          </FormField>
          <Button type="submit" disabled={change.isPending} data-testid="password-save">
            {change.isPending ? "Changing…" : "Change password"}
          </Button>
        </form>
      </CardContent>
    </Card>
  );
}

function toInput(a: Address): AddressInput {
  return {
    label: a.label,
    full_name: a.full_name,
    line1: a.line1,
    line2: a.line2 ?? "",
    city: a.city,
    state: a.state ?? "",
    postal_code: a.postal_code,
    country: a.country,
    phone: a.phone ?? "",
    delivery_instructions: a.delivery_instructions ?? "",
    is_default: a.is_default,
  };
}

function Addresses() {
  const queryClient = useQueryClient();
  const addresses = useQuery({ queryKey: ["addresses"], queryFn: accountApi.addresses });
  const [editing, setEditing] = useState<Address | "new" | null>(null);
  const [deleting, setDeleting] = useState<Address | null>(null);
  const [serverErrors, setServerErrors] = useState<Record<string, string>>({});
  const refresh = () => queryClient.invalidateQueries({ queryKey: ["addresses"] });
  const onError = (error: unknown) => {
    if (error instanceof ApiError && error.status === 422) setServerErrors(error.fieldErrors());
    toast.error(errorMessage(error));
  };

  const save = useMutation({
    mutationFn: (data: AddressInput) =>
      editing === "new" || editing === null ? accountApi.createAddress(data) : accountApi.updateAddress(editing.id, data),
    onSuccess: () => {
      toast.success(editing === "new" ? "Address added." : "Address updated.");
      setEditing(null);
      refresh();
    },
    onError,
  });
  const makeDefault = useMutation({
    mutationFn: accountApi.setDefaultAddress,
    onSuccess: () => {
      toast.success("Default address updated.");
      refresh();
    },
    onError,
  });
  const remove = useMutation({
    mutationFn: accountApi.deleteAddress,
    onSuccess: () => {
      toast.success("Address deleted.");
      setDeleting(null);
      refresh();
    },
    onError,
  });

  if (addresses.isLoading) return <Spinner />;
  if (addresses.isError) return <ErrorState error={addresses.error} onRetry={() => addresses.refetch()} />;
  const list = addresses.data ?? [];

  return (
    <div className="space-y-4" data-testid="addresses">
      <div className="flex items-center justify-between">
        <p className="text-sm text-muted-foreground">{list.length} of 10 addresses</p>
        <Button onClick={() => { setServerErrors({}); setEditing("new"); }} disabled={list.length >= 10} data-testid="address-add">
          <Plus /> Add address
        </Button>
      </div>
      {list.length === 0 ? (
        <Card>
          <EmptyState icon={MapPin} title="No saved addresses" description="Add an address to check out faster." testId="addresses-empty" />
        </Card>
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {list.map((address) => (
            <Card key={address.id} className={address.is_default ? "border-primary" : undefined} data-testid={`address-${address.id}`}>
              <CardContent className="space-y-3 pt-6">
                <div className="flex items-center justify-between gap-2">
                  <p className="font-semibold" data-testid="address-label">{address.label}</p>
                  {address.is_default && <Badge variant="primary" data-testid="address-default-badge">Default</Badge>}
                </div>
                <div className="text-sm leading-relaxed text-slate-700">
                  <p>{address.full_name}</p>
                  <p>{address.line1}</p>
                  {address.line2 && <p>{address.line2}</p>}
                  <p>
                    {address.city}
                    {address.state ? `, ${address.state}` : ""} {address.postal_code}, {address.country}
                  </p>
                  {address.phone && <p>{address.phone}</p>}
                </div>
                <div className="flex flex-wrap gap-2 border-t border-border pt-3">
                  <Button variant="outline" size="sm" onClick={() => { setServerErrors({}); setEditing(address); }} data-testid="address-edit">
                    <Pencil /> Edit
                  </Button>
                  {!address.is_default && (
                    <Button variant="outline" size="sm" onClick={() => makeDefault.mutate(address.id)} disabled={makeDefault.isPending} data-testid="address-make-default">
                      <Star /> Make default
                    </Button>
                  )}
                  <Button variant="ghost" size="sm" className="text-danger hover:bg-danger-soft" onClick={() => setDeleting(address)} data-testid="address-delete">
                    <Trash2 /> Delete
                  </Button>
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      <Dialog open={editing !== null} onOpenChange={(open) => !open && setEditing(null)}>
        <DialogContent title={editing === "new" ? "Add address" : "Edit address"} size="lg" data-testid="address-dialog">
          {editing !== null && (
            <AddressForm
              initial={editing === "new" ? undefined : toInput(editing)}
              submitLabel={editing === "new" ? "Add address" : "Save address"}
              pending={save.isPending}
              serverErrors={serverErrors}
              onSubmit={(data) => save.mutate(data)}
              onCancel={() => setEditing(null)}
              showDefaultToggle={editing === "new" || !editing.is_default}
            />
          )}
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={deleting !== null}
        onOpenChange={(open) => !open && setDeleting(null)}
        title="Delete this address?"
        description={deleting ? `“${deleting.label}” will be removed from your account.` : ""}
        confirmLabel="Delete"
        destructive
        pending={remove.isPending}
        onConfirm={() => deleting && remove.mutate(deleting.id)}
        testId="address-delete-dialog"
      />
    </div>
  );
}
