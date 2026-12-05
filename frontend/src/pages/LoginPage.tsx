import { useQuery } from "@tanstack/react-query";
import { Eye, EyeOff, KeyRound, LogIn } from "lucide-react";
import { useState, type FormEvent } from "react";
import { Link, Navigate, useLocation, useNavigate, useSearchParams } from "react-router";
import { toast } from "sonner";

import { errorMessage } from "@/api/client";
import { authApi } from "@/api/endpoints";
import type { DemoAccount } from "@/api/types";
import { useAuth } from "@/auth/AuthProvider";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { useUiDefect } from "@/hooks/useBehaviour";

interface FieldErrors {
  username?: string;
  password?: string;
}

export function LoginPage() {
  const { status, login } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [searchParams] = useSearchParams();
  const redirectTo = (location.state as { from?: string } | null)?.from ?? "/account";

  const [username, setUsername] = useState(searchParams.get("username") ?? "");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  // ui_login_error_hidden defect: a rejected login shows no message at all.
  const hideErrors = useUiDefect("ui_login_error_hidden");

  if (status === "authenticated") return <Navigate to={redirectTo} replace />;

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const errors: FieldErrors = {};
    if (!username.trim()) errors.username = "Username is required.";
    if (!password) errors.password = "Password is required.";
    setFieldErrors(errors);
    setFormError(null);
    if (Object.keys(errors).length > 0) return;

    setSubmitting(true);
    try {
      const user = await login(username.trim(), password);
      toast.success(`Welcome back, ${user.first_name}!`);
      navigate(redirectTo, { replace: true });
    } catch (error) {
      setFormError(errorMessage(error));
      setPassword("");
    } finally {
      setSubmitting(false);
    }
  }

  function applyDemoAccount(account: DemoAccount) {
    setUsername(account.username);
    setPassword(account.password);
    setFieldErrors({});
    setFormError(null);
  }

  return (
    <div className="mx-auto grid max-w-5xl items-start gap-8 lg:grid-cols-[minmax(0,26rem)_1fr]">
      <Card data-testid="login-card">
        <CardHeader>
          <div className="mb-2 flex size-11 items-center justify-center rounded-xl bg-primary-soft text-primary">
            <LogIn className="size-5" aria-hidden />
          </div>
          <CardTitle>Log in to your account</CardTitle>
          <CardDescription>Use your username or e-mail address.</CardDescription>
        </CardHeader>
        <CardContent>
          {searchParams.get("registered") && (
            <Alert variant="success" className="mb-4" data-testid="login-registered-message">
              Your account was created. Please log in.
            </Alert>
          )}
          {formError && !hideErrors && (
            <Alert variant="danger" className="mb-4" data-testid="login-error">
              {formError}
            </Alert>
          )}
          <form onSubmit={handleSubmit} noValidate className="space-y-4" data-testid="login-form">
            <FormField id="username" label="Username or e-mail" error={fieldErrors.username} testId="login-username">
              <Input
                id="username"
                name="username"
                autoComplete="username"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                aria-invalid={Boolean(fieldErrors.username)}
                placeholder="standard_user"
                data-testid="login-username-input"
              />
            </FormField>
            <FormField id="password" label="Password" error={fieldErrors.password} testId="login-password">
              <div className="relative">
                <Input
                  id="password"
                  name="password"
                  type={showPassword ? "text" : "password"}
                  autoComplete="current-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  aria-invalid={Boolean(fieldErrors.password)}
                  className="pr-10"
                  data-testid="login-password-input"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((v) => !v)}
                  className="absolute inset-y-0 right-0 flex w-10 items-center justify-center text-muted-foreground hover:text-foreground"
                  aria-label={showPassword ? "Hide password" : "Show password"}
                  data-testid="login-password-toggle"
                >
                  {showPassword ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
                </button>
              </div>
            </FormField>
            <Button type="submit" className="w-full" size="lg" disabled={submitting} data-testid="login-submit">
              {submitting && <Spinner />}
              {submitting ? "Logging in…" : "Log in"}
            </Button>
          </form>
          <p className="mt-6 text-center text-sm text-muted-foreground">
            New here?{" "}
            <Link to="/register" className="font-medium text-primary hover:underline" data-testid="login-register-link">
              Create an account
            </Link>
          </p>
        </CardContent>
      </Card>

      <DemoAccountsPanel onUse={applyDemoAccount} />
    </div>
  );
}

function DemoAccountsPanel({ onUse }: { onUse: (account: DemoAccount) => void }) {
  const { data, isLoading, isError } = useQuery({ queryKey: ["demo-accounts"], queryFn: authApi.demoAccounts });

  if (isLoading) return null;
  if (isError || !data?.enabled) return null;

  return (
    <Card data-testid="demo-accounts">
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <KeyRound className="size-4 text-primary" aria-hidden /> Demo accounts
        </CardTitle>
        <CardDescription>
          Each persona behaves differently. Click <strong>Use</strong> to fill in the login form.
        </CardDescription>
      </CardHeader>
      <CardContent className="pt-0">
        <ul className="divide-y divide-border">
          {data.accounts.map((account) => (
            <li
              key={account.username}
              className="flex items-center gap-3 py-3"
              data-testid={`demo-account-${account.username}`}
            >
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <code className="text-sm font-semibold" data-testid="demo-account-username">
                    {account.username}
                  </code>
                  <Badge variant={account.role === "customer" ? "neutral" : "primary"}>{account.role}</Badge>
                </div>
                <p className="mt-0.5 text-xs text-muted-foreground">{account.description}</p>
              </div>
              <Button
                size="sm"
                variant="outline"
                onClick={() => onUse(account)}
                data-testid={`demo-account-use-${account.username}`}
              >
                Use
              </Button>
            </li>
          ))}
        </ul>
        <div className="mt-3 rounded-lg bg-muted p-3 text-xs text-muted-foreground" data-testid="demo-passwords">
          Password for customer and support accounts:{" "}
          <code className="font-semibold text-foreground" data-testid="demo-password-customer">
            {data.accounts.find((a) => a.role !== "admin")?.password}
          </code>
          <br />
          Password for <code>admin_user</code>:{" "}
          <code className="font-semibold text-foreground" data-testid="demo-password-admin">
            {data.accounts.find((a) => a.role === "admin")?.password}
          </code>
        </div>
      </CardContent>
    </Card>
  );
}
