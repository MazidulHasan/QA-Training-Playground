import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CreditCard, Info, Lock, MapPin, Truck, Wallet } from "lucide-react";
import { useState, type FormEvent } from "react";
import { Link, Navigate, useNavigate } from "react-router";
import { toast } from "sonner";

import { ApiError, errorMessage } from "@/api/client";
import { accountApi, orderApi } from "@/api/endpoints";
import type { AddressInput, PaymentInput, PaymentMethod } from "@/api/types";
import { AddressFields, EMPTY_ADDRESS, cleanAddress, validateAddress } from "@/components/shop/AddressForm";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { PageLoader } from "@/components/ui/spinner";
import { ErrorState } from "@/components/ui/states";
import { Textarea } from "@/components/ui/textarea";
import { useUiDefect } from "@/hooks/useBehaviour";
import { CART_KEY, useCart } from "@/hooks/useCart";
import { formatMoney } from "@/lib/format";
import { cn } from "@/lib/utils";
import { TotalsList } from "./CartPage";

/** crypto.randomUUID needs a secure context (HTTPS or localhost); fall back for plain-HTTP deployments. */
function newIdempotencyKey(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") return crypto.randomUUID();
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

const TEST_CARDS: [string, string][] = [
  ["4242 4242 4242 4242", "Approved"],
  ["4000 0000 0000 0002", "Declined"],
  ["4000 0000 0000 9995", "Insufficient funds"],
];

interface CardForm {
  number: string;
  holder_name: string;
  expiry_month: string;
  expiry_year: string;
  cvc: string;
}

const THIS_YEAR = new Date().getFullYear();

function validateCard(card: CardForm): Record<string, string> {
  const errors: Record<string, string> = {};
  const digits = card.number.replace(/\s/g, "");
  if (!/^\d{12,19}$/.test(digits)) errors.number = "Enter a valid card number.";
  if (card.holder_name.trim().length < 2) errors.holder_name = "Enter the name on the card.";
  if (!card.expiry_month) errors.expiry_month = "Choose a month.";
  if (!card.expiry_year) errors.expiry_year = "Choose a year.";
  if (!/^\d{3,4}$/.test(card.cvc)) errors.cvc = "Enter the 3 or 4 digit security code.";
  return errors;
}

/** Groups digits in fours as the user types. */
function formatCardNumber(value: string): string {
  return value.replace(/\D/g, "").slice(0, 19).replace(/(\d{4})(?=\d)/g, "$1 ");
}

export function CheckoutPage() {
  const cart = useCart();
  const addresses = useQuery({ queryKey: ["addresses"], queryFn: accountApi.addresses });
  const queryClient = useQueryClient();
  const navigate = useNavigate();

  const [idempotencyKey] = useState(newIdempotencyKey);
  // ui_checkout_double_submit defect: the button stays enabled and every click gets a new key.
  const doubleSubmit = useUiDefect("ui_checkout_double_submit");
  const [addressChoice, setAddressChoice] = useState<number | "new" | null>(null);
  const [newAddress, setNewAddress] = useState<AddressInput>(EMPTY_ADDRESS);
  const [saveAddress, setSaveAddress] = useState(true);
  const [method, setMethod] = useState<PaymentMethod>("card");
  const [card, setCard] = useState<CardForm>({ number: "", holder_name: "", expiry_month: "", expiry_year: "", cvc: "" });
  const [paypalEmail, setPaypalEmail] = useState("");
  const [notes, setNotes] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [failure, setFailure] = useState<{ message: string; orderNumber?: string; code: string; details?: string[] } | null>(null);

  const defaultAddress = addresses.data?.find((a) => a.is_default) ?? addresses.data?.[0];
  const selected: number | "new" | null =
    addressChoice ?? (addresses.data ? (defaultAddress ? defaultAddress.id : "new") : null);

  const placeOrder = useMutation({
    mutationFn: async () => {
      let shippingAddressId: number | undefined;
      let shippingAddress: AddressInput | undefined;
      if (selected === "new") {
        const cleaned = cleanAddress(newAddress);
        if (saveAddress) {
          const saved = await accountApi.createAddress(cleaned);
          shippingAddressId = saved.id;
          setAddressChoice(saved.id);
          queryClient.invalidateQueries({ queryKey: ["addresses"] });
        } else {
          shippingAddress = cleaned;
        }
      } else if (selected !== null) {
        shippingAddressId = selected;
      }
      let payment: PaymentInput;
      if (method === "card") {
        payment = {
          method: "card",
          card: {
            number: card.number,
            holder_name: card.holder_name.trim(),
            expiry_month: Number(card.expiry_month),
            expiry_year: Number(card.expiry_year),
            cvc: card.cvc,
          },
        };
      } else if (method === "paypal") {
        payment = { method: "paypal", paypal_email: paypalEmail.trim() };
      } else {
        payment = { method: "cash_on_delivery" };
      }
      return orderApi.checkout(
        { shipping_address_id: shippingAddressId, shipping_address: shippingAddress, payment, notes: notes.trim() || null },
        doubleSubmit ? newIdempotencyKey() : idempotencyKey,
      );
    },
    onSuccess: (order) => {
      queryClient.invalidateQueries({ queryKey: CART_KEY });
      queryClient.invalidateQueries({ queryKey: ["orders"] });
      queryClient.invalidateQueries({ queryKey: ["notifications"] });
      queryClient.invalidateQueries({ queryKey: ["products"] });
      toast.success(`Order ${order.order_number} placed!`);
      navigate(`/orders/${order.id}?placed=1`, { replace: true });
    },
    onError: (error) => {
      if (!(error instanceof ApiError)) {
        setFailure({ code: "UNKNOWN", message: errorMessage(error) });
        return;
      }
      if (error.status === 422) {
        const fields = error.fieldErrors();
        // Map "card.number" / "shipping_address.city" style fields onto the form inputs.
        const mapped: Record<string, string> = {};
        for (const [field, message] of Object.entries(fields)) mapped[field.split(".").pop() ?? field] = message;
        if (error.code === "INVALID_CARD_NUMBER") mapped.number = error.message;
        if (error.code === "CARD_EXPIRED") mapped.expiry_year = error.message;
        if (error.code === "INVALID_CVC") mapped.cvc = error.message;
        setErrors(mapped);
      }
      setFailure({
        code: error.code,
        message: error.message,
        orderNumber: error.code === "PAYMENT_DECLINED" ? error.details[0]?.message : undefined,
        details: error.code === "INSUFFICIENT_STOCK" ? error.details.map((d) => d.message) : undefined,
      });
      if (error.code === "INSUFFICIENT_STOCK" || error.code === "CART_EMPTY") {
        queryClient.invalidateQueries({ queryKey: CART_KEY });
      }
      window.scrollTo({ top: 0, behavior: "smooth" });
    },
  });

  if (cart.isLoading || addresses.isLoading) return <PageLoader label="Preparing checkout…" />;
  if (cart.isError) return <ErrorState error={cart.error} onRetry={() => cart.refetch()} />;
  if (addresses.isError) return <ErrorState error={addresses.error} onRetry={() => addresses.refetch()} />;
  if (!cart.data || (cart.data.items.length === 0 && !placeOrder.isPending && !placeOrder.isSuccess)) {
    return <Navigate to="/cart" replace />;
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    setFailure(null);
    const found: Record<string, string> = {};
    if (selected === "new") Object.assign(found, validateAddress(newAddress));
    if (selected === null) found.address = "Choose a shipping address.";
    if (method === "card") Object.assign(found, validateCard(card));
    if (method === "paypal" && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(paypalEmail.trim())) found.paypal_email = "Enter your PayPal e-mail.";
    setErrors(found);
    if (Object.keys(found).length > 0) {
      setFailure({ code: "VALIDATION", message: "Please correct the highlighted fields." });
      return;
    }
    placeOrder.mutate();
  }

  const data = cart.data;

  return (
    <form onSubmit={submit} noValidate className="space-y-6" data-testid="checkout-form">
      <div>
        <h1 className="text-2xl font-bold tracking-tight" data-testid="checkout-heading">
          Checkout
        </h1>
        <p className="flex items-center gap-1.5 text-sm text-muted-foreground">
          <Lock className="size-3.5" aria-hidden /> Test environment: no real payment is taken.
        </p>
      </div>

      {failure && <CheckoutFailure failure={failure} />}

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[1fr_22rem]">
        <div className="space-y-6">
          <Card data-testid="checkout-shipping">
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <MapPin className="size-5 text-primary" aria-hidden /> Shipping address
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              {addresses.data && addresses.data.length > 0 && (
                <div className="grid gap-3 sm:grid-cols-2" role="radiogroup" aria-label="Saved addresses">
                  {addresses.data.map((address) => (
                    <label
                      key={address.id}
                      className={cn(
                        "flex cursor-pointer gap-3 rounded-lg border p-3.5 text-sm transition-colors",
                        selected === address.id ? "border-primary bg-primary-soft" : "border-border hover:bg-muted/50",
                      )}
                      data-testid={`checkout-address-${address.id}`}
                    >
                      <input
                        type="radio"
                        name="address"
                        className="mt-0.5 accent-primary"
                        checked={selected === address.id}
                        onChange={() => setAddressChoice(address.id)}
                      />
                      <span>
                        <span className="font-semibold">{address.label}</span>
                        {address.is_default && <span className="ml-2 text-xs text-primary">Default</span>}
                        <span className="block text-muted-foreground">
                          {address.full_name}, {address.line1}, {address.city} {address.postal_code}, {address.country}
                        </span>
                      </span>
                    </label>
                  ))}
                  <label
                    className={cn(
                      "flex cursor-pointer items-center gap-3 rounded-lg border border-dashed p-3.5 text-sm",
                      selected === "new" ? "border-primary bg-primary-soft" : "border-border hover:bg-muted/50",
                    )}
                    data-testid="checkout-address-new"
                  >
                    <input
                      type="radio"
                      name="address"
                      className="accent-primary"
                      checked={selected === "new"}
                      onChange={() => setAddressChoice("new")}
                    />
                    <span className="font-medium">Ship to a new address</span>
                  </label>
                </div>
              )}
              {errors.address && <p role="alert" className="text-xs font-medium text-danger">{errors.address}</p>}
              {selected === "new" && (
                <div className="space-y-4" data-testid="checkout-new-address">
                  <AddressFields value={newAddress} onChange={setNewAddress} errors={errors} idPrefix="shipping" showLabel={saveAddress} />
                  <Checkbox
                    id="save-address"
                    label="Save this address to my account"
                    checked={saveAddress}
                    onChange={(e) => setSaveAddress(e.target.checked)}
                    data-testid="checkout-save-address"
                  />
                </div>
              )}
            </CardContent>
          </Card>

          <Card data-testid="checkout-payment">
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <CreditCard className="size-5 text-primary" aria-hidden /> Payment
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-5">
              <div className="grid gap-3 sm:grid-cols-3" role="radiogroup" aria-label="Payment method">
                {(
                  [
                    ["card", "Credit card", CreditCard],
                    ["paypal", "PayPal", Wallet],
                    ["cash_on_delivery", "Cash on delivery", Truck],
                  ] as const
                ).map(([value, label, Icon]) => (
                  <label
                    key={value}
                    className={cn(
                      "flex cursor-pointer items-center gap-2.5 rounded-lg border p-3 text-sm font-medium transition-colors",
                      method === value ? "border-primary bg-primary-soft text-primary" : "border-border hover:bg-muted/50",
                    )}
                    data-testid={`payment-method-${value}`}
                  >
                    <input
                      type="radio"
                      name="payment-method"
                      value={value}
                      className="accent-primary"
                      checked={method === value}
                      onChange={() => setMethod(value)}
                    />
                    <Icon className="size-4" aria-hidden /> {label}
                  </label>
                ))}
              </div>

              {method === "card" && (
                <div className="space-y-4" data-testid="card-fields">
                  <FormField id="card-number" label="Card number" error={errors.number} testId="card-number">
                    <Input
                      id="card-number"
                      inputMode="numeric"
                      autoComplete="cc-number"
                      placeholder="4242 4242 4242 4242"
                      value={card.number}
                      onChange={(e) => setCard({ ...card, number: formatCardNumber(e.target.value) })}
                      aria-invalid={Boolean(errors.number)}
                      data-testid="card-number-input"
                    />
                  </FormField>
                  <FormField id="card-holder" label="Name on card" error={errors.holder_name} testId="card-holder">
                    <Input
                      id="card-holder"
                      autoComplete="cc-name"
                      value={card.holder_name}
                      maxLength={100}
                      onChange={(e) => setCard({ ...card, holder_name: e.target.value })}
                      aria-invalid={Boolean(errors.holder_name)}
                      data-testid="card-holder-input"
                    />
                  </FormField>
                  <div className="grid grid-cols-3 gap-3">
                    <FormField id="card-month" label="Month" error={errors.expiry_month} testId="card-month">
                      <Select
                        id="card-month"
                        value={card.expiry_month}
                        onChange={(e) => setCard({ ...card, expiry_month: e.target.value })}
                        aria-invalid={Boolean(errors.expiry_month)}
                        data-testid="card-month-select"
                      >
                        <option value="">MM</option>
                        {Array.from({ length: 12 }, (_, i) => i + 1).map((m) => (
                          <option key={m} value={m}>
                            {String(m).padStart(2, "0")}
                          </option>
                        ))}
                      </Select>
                    </FormField>
                    <FormField id="card-year" label="Year" error={errors.expiry_year} testId="card-year">
                      <Select
                        id="card-year"
                        value={card.expiry_year}
                        onChange={(e) => setCard({ ...card, expiry_year: e.target.value })}
                        aria-invalid={Boolean(errors.expiry_year)}
                        data-testid="card-year-select"
                      >
                        <option value="">YYYY</option>
                        {/* Includes past years so the "expired card" scenario can be tested from the UI. */}
                        {Array.from({ length: 14 }, (_, i) => THIS_YEAR - 3 + i).map((y) => (
                          <option key={y} value={y}>
                            {y}
                          </option>
                        ))}
                      </Select>
                    </FormField>
                    <FormField id="card-cvc" label="CVC" error={errors.cvc} testId="card-cvc">
                      <Input
                        id="card-cvc"
                        inputMode="numeric"
                        autoComplete="cc-csc"
                        maxLength={4}
                        value={card.cvc}
                        onChange={(e) => setCard({ ...card, cvc: e.target.value.replace(/\D/g, "") })}
                        aria-invalid={Boolean(errors.cvc)}
                        data-testid="card-cvc-input"
                      />
                    </FormField>
                  </div>
                  <div className="rounded-lg bg-muted px-3.5 py-3 text-xs" data-testid="test-cards">
                    <p className="mb-1.5 flex items-center gap-1.5 font-semibold">
                      <Info className="size-3.5" aria-hidden /> Test cards
                    </p>
                    <ul className="grid gap-1 sm:grid-cols-3">
                      {TEST_CARDS.map(([number, result]) => (
                        <li key={number}>
                          <button
                            type="button"
                            className="font-mono text-primary hover:underline"
                            onClick={() => setCard({ ...card, number })}
                            data-testid={`test-card-${number.replace(/\s/g, "")}`}
                          >
                            {number}
                          </button>
                          <span className="block text-muted-foreground">{result}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                </div>
              )}
              {method === "paypal" && (
                <FormField id="paypal-email" label="PayPal e-mail" error={errors.paypal_email} testId="paypal-email">
                  <Input
                    id="paypal-email"
                    type="email"
                    value={paypalEmail}
                    onChange={(e) => setPaypalEmail(e.target.value)}
                    aria-invalid={Boolean(errors.paypal_email)}
                    data-testid="paypal-email-input"
                  />
                </FormField>
              )}
              {method === "cash_on_delivery" && (
                <Alert variant="info" data-testid="cod-info">
                  Pay the courier when your order arrives. Your order stays pending until it is confirmed.
                </Alert>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardContent className="pt-6">
              <FormField id="order-notes" label="Order notes (optional)" error={errors.notes} testId="order-notes">
                <Textarea
                  id="order-notes"
                  value={notes}
                  maxLength={500}
                  placeholder="Anything we should know about your order?"
                  onChange={(e) => setNotes(e.target.value)}
                  className="min-h-20"
                  data-testid="order-notes-input"
                />
              </FormField>
            </CardContent>
          </Card>
        </div>

        <Card className="h-fit lg:sticky lg:top-24" data-testid="checkout-summary">
          <CardHeader>
            <CardTitle>Your order</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <ul className="space-y-2 text-sm" data-testid="checkout-items">
              {data.items.map((line) => (
                <li key={line.id} className="flex justify-between gap-3" data-testid={`checkout-item-${line.product.sku}`}>
                  <span className="min-w-0 truncate">
                    {line.quantity} × {line.product.name}
                  </span>
                  <span className="font-medium tabular-nums">{formatMoney(line.line_total)}</span>
                </li>
              ))}
            </ul>
            <div className="border-t border-border pt-4">
              <TotalsList totals={data.totals} testId="checkout-totals" />
            </div>
            <Button
              type="submit"
              size="lg"
              className="w-full"
              disabled={(placeOrder.isPending && !doubleSubmit) || !data.can_checkout}
              data-testid="place-order"
            >
              {placeOrder.isPending ? "Placing order…" : `Place order · ${formatMoney(data.totals.grand_total)}`}
            </Button>
            {!data.can_checkout && (
              <p className="text-xs text-danger">
                Your cart has problems. <Link to="/cart" className="underline">Review your cart</Link>.
              </p>
            )}
          </CardContent>
        </Card>
      </div>
    </form>
  );
}

function CheckoutFailure({ failure }: { failure: { message: string; orderNumber?: string; code: string; details?: string[] } }) {
  if (failure.code === "PAYMENT_DECLINED") {
    return (
      <Alert variant="danger" title="Payment declined" data-testid="checkout-error" data-error-code={failure.code}>
        {failure.message} Your cart has been kept. Try another card or payment method.
        {failure.orderNumber && (
          <span className="mt-1 block text-xs">
            Failed attempt recorded as <span data-testid="checkout-failed-order">{failure.orderNumber}</span>.
          </span>
        )}
      </Alert>
    );
  }
  return (
    <Alert variant="danger" title="We could not place your order" data-testid="checkout-error" data-error-code={failure.code}>
      {failure.message}
      {failure.details && failure.details.length > 0 && (
        <ul className="mt-1 list-disc pl-5">
          {failure.details.map((d) => (
            <li key={d}>{d}</li>
          ))}
        </ul>
      )}
      {(failure.code === "INSUFFICIENT_STOCK" || failure.code === "CART_EMPTY") && (
        <Link to="/cart" className="mt-1 block font-medium underline">
          Review your cart
        </Link>
      )}
    </Alert>
  );
}
