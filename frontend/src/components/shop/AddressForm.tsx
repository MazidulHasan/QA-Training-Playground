import { useState, type FormEvent } from "react";

import type { AddressInput } from "@/api/types";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";

export const EMPTY_ADDRESS: AddressInput = {
  label: "Home",
  full_name: "",
  line1: "",
  line2: "",
  city: "",
  state: "",
  postal_code: "",
  country: "US",
  phone: "",
  delivery_instructions: "",
};

/** Client-side checks that mirror the API's rules; the API validates again regardless. */
export function validateAddress(a: AddressInput): Record<string, string> {
  const errors: Record<string, string> = {};
  if (!a.label.trim()) errors.label = "Label is required.";
  if (a.full_name.trim().length < 2) errors.full_name = "Full name is required.";
  if (a.line1.trim().length < 3) errors.line1 = "Street address is required.";
  if (a.city.trim().length < 2) errors.city = "City is required.";
  if (!/^[A-Za-z0-9 -]{3,20}$/.test(a.postal_code.trim())) errors.postal_code = "Enter a valid postal code.";
  if (!/^[A-Za-z]{2}$/.test(a.country.trim())) errors.country = "Use a 2-letter country code, e.g. US.";
  if (a.phone && !/^\+?[0-9 ()-]{6,30}$/.test(a.phone.trim())) errors.phone = "Enter a valid phone number.";
  return errors;
}

/** Turns blank optional fields into null so the API does not receive empty strings. */
export function cleanAddress(a: AddressInput): AddressInput {
  const blankToNull = (v: string | null | undefined) => (v && v.trim() ? v.trim() : null);
  return {
    ...a,
    label: a.label.trim(),
    full_name: a.full_name.trim(),
    line1: a.line1.trim(),
    line2: blankToNull(a.line2),
    city: a.city.trim(),
    state: blankToNull(a.state),
    postal_code: a.postal_code.trim(),
    country: a.country.trim().toUpperCase(),
    phone: blankToNull(a.phone),
    delivery_instructions: blankToNull(a.delivery_instructions),
  };
}

interface AddressFieldsProps {
  value: AddressInput;
  onChange: (value: AddressInput) => void;
  errors: Record<string, string>;
  idPrefix?: string;
  showLabel?: boolean;
}

/** The address inputs alone, for embedding in a larger form (checkout). */
export function AddressFields({ value, onChange, errors, idPrefix = "address", showLabel = true }: AddressFieldsProps) {
  const field = (name: keyof AddressInput, label: string, props: Record<string, unknown> = {}, className = "") => {
    const id = `${idPrefix}-${name}`;
    return (
      <div className={className}>
        <FormField id={id} label={label} error={errors[name]} testId={id}>
          <Input
            id={id}
            value={(value[name] as string | null | undefined) ?? ""}
            onChange={(e) => onChange({ ...value, [name]: e.target.value })}
            aria-invalid={Boolean(errors[name])}
            data-testid={`${id}-input`}
            {...props}
          />
        </FormField>
      </div>
    );
  };

  return (
    <div className="grid gap-4 sm:grid-cols-2">
      {showLabel && field("label", "Label", { placeholder: "Home, Work…", maxLength: 50 })}
      {field("full_name", "Full name", { autoComplete: "name", maxLength: 150 }, showLabel ? "" : "sm:col-span-2")}
      {field("line1", "Street address", { autoComplete: "address-line1", maxLength: 200 }, "sm:col-span-2")}
      {field("line2", "Apartment, suite (optional)", { autoComplete: "address-line2", maxLength: 200 }, "sm:col-span-2")}
      {field("city", "City", { autoComplete: "address-level2", maxLength: 100 })}
      {field("state", "State / region (optional)", { autoComplete: "address-level1", maxLength: 100 })}
      {field("postal_code", "Postal code", { autoComplete: "postal-code", maxLength: 20 })}
      {field("country", "Country code", { autoComplete: "country", maxLength: 2, placeholder: "US" })}
      {field("phone", "Phone (optional)", { autoComplete: "tel", type: "tel", maxLength: 30 }, "sm:col-span-2")}
    </div>
  );
}

interface AddressFormProps {
  initial?: AddressInput;
  submitLabel: string;
  pending?: boolean;
  serverErrors?: Record<string, string>;
  onSubmit: (value: AddressInput) => void;
  onCancel?: () => void;
  showDefaultToggle?: boolean;
}

/** A complete address form with its own submit button (account page). */
export function AddressForm({ initial = EMPTY_ADDRESS, submitLabel, pending, serverErrors = {}, onSubmit, onCancel, showDefaultToggle }: AddressFormProps) {
  const [value, setValue] = useState<AddressInput>(initial);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const shown = { ...serverErrors, ...errors };

  function submit(event: FormEvent) {
    event.preventDefault();
    const found = validateAddress(value);
    setErrors(found);
    if (Object.keys(found).length === 0) onSubmit(cleanAddress(value));
  }

  return (
    <form onSubmit={submit} className="space-y-5" noValidate data-testid="address-form">
      <AddressFields value={value} onChange={setValue} errors={shown} />
      {showDefaultToggle && (
        <Checkbox
          id="address-is-default"
          label="Use as my default address"
          checked={value.is_default ?? false}
          onChange={(e) => setValue({ ...value, is_default: e.target.checked })}
          data-testid="address-is-default"
        />
      )}
      <div className="flex justify-end gap-2">
        {onCancel && (
          <Button variant="outline" onClick={onCancel} data-testid="address-cancel">
            Cancel
          </Button>
        )}
        <Button type="submit" disabled={pending} data-testid="address-submit">
          {pending ? "Saving…" : submitLabel}
        </Button>
      </div>
    </form>
  );
}
