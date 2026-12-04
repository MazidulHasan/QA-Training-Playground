import { UserPlus } from "lucide-react";
import { useState, type FormEvent } from "react";
import { Link, Navigate, useNavigate } from "react-router";

import { ApiError, errorMessage } from "@/api/client";
import { authApi } from "@/api/endpoints";
import { useAuth } from "@/auth/AuthProvider";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";

interface FormValues {
  first_name: string;
  last_name: string;
  username: string;
  email: string;
  phone: string;
  password: string;
  confirm_password: string;
}

type Errors = Partial<Record<keyof FormValues, string>>;

const EMPTY: FormValues = {
  first_name: "",
  last_name: "",
  username: "",
  email: "",
  phone: "",
  password: "",
  confirm_password: "",
};

/** Mirrors the backend rules so most mistakes are caught before a request is sent. */
function validate(values: FormValues): Errors {
  const errors: Errors = {};
  if (!values.first_name.trim()) errors.first_name = "First name is required.";
  if (!values.last_name.trim()) errors.last_name = "Last name is required.";
  if (!values.username.trim()) errors.username = "Username is required.";
  else if (!/^[a-z0-9_.]{3,50}$/.test(values.username.trim().toLowerCase()))
    errors.username = "3-50 characters: letters, digits, '_' or '.'.";
  if (!values.email.trim()) errors.email = "E-mail is required.";
  else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(values.email.trim())) errors.email = "Enter a valid e-mail address.";
  if (values.phone && !/^\+?[0-9 ()-]{6,30}$/.test(values.phone)) errors.phone = "Enter a valid phone number.";
  if (!values.password) errors.password = "Password is required.";
  else if (values.password.length < 8) errors.password = "Password must be at least 8 characters.";
  else if (!/[A-Za-z]/.test(values.password) || !/\d/.test(values.password))
    errors.password = "Password must contain at least one letter and one digit.";
  if (values.confirm_password !== values.password) errors.confirm_password = "Passwords do not match.";
  return errors;
}

export function RegisterPage() {
  const { status } = useAuth();
  const navigate = useNavigate();
  const [values, setValues] = useState<FormValues>(EMPTY);
  const [errors, setErrors] = useState<Errors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  if (status === "authenticated") return <Navigate to="/account" replace />;

  const update = (field: keyof FormValues) => (event: React.ChangeEvent<HTMLInputElement>) =>
    setValues((current) => ({ ...current, [field]: event.target.value }));

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const clientErrors = validate(values);
    setErrors(clientErrors);
    setFormError(null);
    if (Object.keys(clientErrors).length > 0) return;

    setSubmitting(true);
    try {
      const user = await authApi.register({
        first_name: values.first_name.trim(),
        last_name: values.last_name.trim(),
        username: values.username.trim(),
        email: values.email.trim(),
        phone: values.phone.trim() || null,
        password: values.password,
      });
      navigate(`/login?registered=1&username=${encodeURIComponent(user.username)}`);
    } catch (error) {
      if (error instanceof ApiError) setErrors(error.fieldErrors() as Errors);
      setFormError(errorMessage(error));
    } finally {
      setSubmitting(false);
    }
  }

  const field = (name: keyof FormValues, label: string, props: React.ComponentProps<typeof Input> = {}, hint?: string) => (
    <FormField id={name} label={label} error={errors[name]} hint={hint} testId={`register-${name.replace("_", "-")}`}>
      <Input
        id={name}
        name={name}
        value={values[name]}
        onChange={update(name)}
        aria-invalid={Boolean(errors[name])}
        data-testid={`register-${name.replace("_", "-")}-input`}
        {...props}
      />
    </FormField>
  );

  return (
    <div className="mx-auto max-w-xl">
      <Card data-testid="register-card">
        <CardHeader>
          <div className="mb-2 flex size-11 items-center justify-center rounded-xl bg-primary-soft text-primary">
            <UserPlus className="size-5" aria-hidden />
          </div>
          <CardTitle>Create your account</CardTitle>
          <CardDescription>Register as a customer to shop, track orders and write reviews.</CardDescription>
        </CardHeader>
        <CardContent>
          {formError && (
            <Alert variant="danger" className="mb-4" data-testid="register-error">
              {formError}
            </Alert>
          )}
          <form onSubmit={handleSubmit} noValidate className="space-y-4" data-testid="register-form">
            <div className="grid gap-4 sm:grid-cols-2">
              {field("first_name", "First name", { autoComplete: "given-name" })}
              {field("last_name", "Last name", { autoComplete: "family-name" })}
            </div>
            {field("username", "Username", { autoComplete: "username" }, "Lowercase letters, digits, '_' or '.'.")}
            {field("email", "E-mail", { type: "email", autoComplete: "email" })}
            {field("phone", "Phone (optional)", { type: "tel", autoComplete: "tel" })}
            <div className="grid gap-4 sm:grid-cols-2">
              {field("password", "Password", { type: "password", autoComplete: "new-password" }, "8+ characters, a letter and a digit.")}
              {field("confirm_password", "Confirm password", { type: "password", autoComplete: "new-password" })}
            </div>
            <Button type="submit" size="lg" className="w-full" disabled={submitting} data-testid="register-submit">
              {submitting && <Spinner />}
              {submitting ? "Creating account…" : "Create account"}
            </Button>
          </form>
          <p className="mt-6 text-center text-sm text-muted-foreground">
            Already registered?{" "}
            <Link to="/login" className="font-medium text-primary hover:underline" data-testid="register-login-link">
              Log in
            </Link>
          </p>
        </CardContent>
      </Card>
    </div>
  );
}
