import { AlertTriangle, Minus, Plus, ShoppingCart, Trash2 } from "lucide-react";
import { useState } from "react";
import { Link } from "react-router";

import type { Cart, CartLine } from "@/api/types";
import { ConfirmDialog } from "@/components/common/ConfirmDialog";
import { ProductImage } from "@/components/shop/ProductImage";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { PageLoader } from "@/components/ui/spinner";
import { EmptyState, ErrorState } from "@/components/ui/states";
import { useCart, useCartMutations } from "@/hooks/useCart";
import { usePublicConfig } from "@/hooks/usePublicConfig";
import { formatMoney } from "@/lib/format";

const DEFAULT_MAX_PER_LINE = 10;

const ISSUE_TEXT: Record<string, string> = {
  PRODUCT_UNAVAILABLE: "This product is no longer available. Remove it to continue.",
  INSUFFICIENT_STOCK: "Not enough stock for this quantity. Lower the quantity to continue.",
  OUT_OF_STOCK: "This product is out of stock. Remove it to continue.",
};

export function CartPage() {
  const cart = useCart();
  const { clear } = useCartMutations();
  const [confirmClear, setConfirmClear] = useState(false);

  if (cart.isLoading) return <PageLoader label="Loading your cart…" />;
  if (cart.isError || !cart.data) return <ErrorState error={cart.error} onRetry={() => cart.refetch()} testId="cart-error" />;

  const data = cart.data;
  if (data.items.length === 0) {
    return (
      <EmptyState
        icon={ShoppingCart}
        title="Your cart is empty"
        description="Browse the shop and add something you like."
        testId="cart-empty"
        action={
          <Button asChild>
            <Link to="/products" data-testid="cart-continue-shopping">Continue shopping</Link>
          </Button>
        }
      />
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex items-end justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight" data-testid="cart-heading">
            Shopping cart
          </h1>
          <p className="text-sm text-muted-foreground" data-testid="cart-item-count">
            {data.item_count} item{data.item_count === 1 ? "" : "s"}
          </p>
        </div>
        <Button variant="ghost" className="text-danger hover:bg-danger-soft" onClick={() => setConfirmClear(true)} data-testid="cart-clear">
          <Trash2 /> Clear cart
        </Button>
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[1fr_22rem]">
        <Card>
          <ul className="divide-y divide-border" data-testid="cart-items">
            {data.items.map((line) => (
              <CartRow key={line.id} line={line} />
            ))}
          </ul>
        </Card>
        <OrderSummaryCard cart={data} />
      </div>

      <ConfirmDialog
        open={confirmClear}
        onOpenChange={setConfirmClear}
        title="Clear your cart?"
        description="All items will be removed from your cart."
        confirmLabel="Clear cart"
        destructive
        pending={clear.isPending}
        onConfirm={() => clear.mutate(undefined, { onSuccess: () => setConfirmClear(false) })}
        testId="cart-clear-dialog"
      />
    </div>
  );
}

function CartRow({ line }: { line: CartLine }) {
  const { update, remove } = useCartMutations();
  const config = usePublicConfig();
  const maxPerLine = Number(config.data?.settings["store.max_quantity_per_item"] ?? DEFAULT_MAX_PER_LINE);
  const busy = (update.isPending && update.variables?.itemId === line.id) || (remove.isPending && remove.variables === line.id);
  const max = Math.min(maxPerLine, Math.max(line.product.quantity_available, line.quantity));

  return (
    <li className="flex gap-4 p-4 sm:p-5" data-testid={`cart-item-${line.product.sku}`} data-cart-item-id={line.id}>
      <Link to={`/products/${line.product.id}`} className="w-20 shrink-0 overflow-hidden rounded-lg border border-border sm:w-24">
        <ProductImage name={line.product.name} categorySlugs={[]} imageUrl={line.product.image_url} iconClassName="size-1/2" />
      </Link>
      <div className="flex min-w-0 flex-1 flex-col gap-2">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <Link to={`/products/${line.product.id}`} className="font-medium hover:text-primary" data-testid="cart-item-name">
              {line.product.name}
            </Link>
            <p className="text-xs text-muted-foreground">SKU {line.product.sku}</p>
          </div>
          <p className="font-semibold whitespace-nowrap" data-testid="cart-item-line-total">
            {formatMoney(line.line_total)}
          </p>
        </div>
        <p className="text-sm text-muted-foreground" data-testid="cart-item-unit-price">
          {formatMoney(line.unit_price)} each
        </p>
        {!line.is_available && (
          <p className="flex items-center gap-1.5 text-sm font-medium text-danger" role="alert" data-testid="cart-item-issue">
            <AlertTriangle className="size-4" aria-hidden />
            {ISSUE_TEXT[line.issue ?? ""] ?? "This item cannot be ordered right now."}
          </p>
        )}
        <div className="mt-auto flex items-center justify-between gap-3">
          <div className="flex items-center rounded-lg border border-input" data-testid="cart-item-quantity">
            <button
              type="button"
              className="flex size-9 items-center justify-center rounded-l-lg hover:bg-muted disabled:opacity-40"
              disabled={busy || line.quantity <= 1}
              onClick={() => update.mutate({ itemId: line.id, quantity: line.quantity - 1 })}
              aria-label={`Decrease quantity of ${line.product.name}`}
              data-testid="cart-item-decrease"
            >
              <Minus className="size-4" />
            </button>
            <span className="w-10 text-center text-sm font-medium tabular-nums" data-testid="cart-item-quantity-value">
              {line.quantity}
            </span>
            <button
              type="button"
              className="flex size-9 items-center justify-center rounded-r-lg hover:bg-muted disabled:opacity-40"
              disabled={busy || line.quantity >= max || !line.product.is_active}
              onClick={() => update.mutate({ itemId: line.id, quantity: line.quantity + 1 })}
              aria-label={`Increase quantity of ${line.product.name}`}
              data-testid="cart-item-increase"
            >
              <Plus className="size-4" />
            </button>
          </div>
          <Button
            variant="ghost"
            size="sm"
            className="text-muted-foreground hover:text-danger"
            disabled={busy}
            onClick={() => remove.mutate(line.id)}
            data-testid="cart-item-remove"
          >
            <Trash2 /> Remove
          </Button>
        </div>
      </div>
    </li>
  );
}

export function TotalsList({ totals, testId = "totals" }: { totals: Cart["totals"]; testId?: string }) {
  const rows: [string, number, string][] = [
    ["Subtotal", totals.subtotal, "subtotal"],
    ...(totals.discount_total > 0 ? ([["Discount", -totals.discount_total, "discount"]] as [string, number, string][]) : []),
    ["Shipping", totals.shipping_total, "shipping"],
    ["Tax (8%)", totals.tax_total, "tax"],
  ];
  return (
    <dl className="space-y-2.5 text-sm" data-testid={testId}>
      {rows.map(([label, value, key]) => (
        <div key={key} className="flex justify-between">
          <dt className="text-muted-foreground">{label}</dt>
          <dd className="font-medium tabular-nums" data-testid={`${testId}-${key}`}>
            {key === "shipping" && value === 0 ? "Free" : formatMoney(value)}
          </dd>
        </div>
      ))}
      <div className="flex justify-between border-t border-border pt-3 text-base">
        <dt className="font-semibold">Total</dt>
        <dd className="font-bold tabular-nums" data-testid={`${testId}-grand-total`}>
          {formatMoney(totals.grand_total)}
        </dd>
      </div>
    </dl>
  );
}

function OrderSummaryCard({ cart }: { cart: Cart }) {
  const remaining = 50 - cart.totals.subtotal;
  return (
    <Card className="h-fit lg:sticky lg:top-24" data-testid="cart-summary">
      <CardHeader>
        <CardTitle>Order summary</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        <TotalsList totals={cart.totals} testId="cart-totals" />
        {remaining > 0 && (
          <p className="rounded-lg bg-primary-soft px-3 py-2 text-xs text-blue-900" data-testid="free-shipping-hint">
            Add {formatMoney(remaining)} more for free shipping.
          </p>
        )}
        {!cart.can_checkout && (
          <Alert variant="warning" data-testid="cart-blocked">
            Some items need your attention before you can check out.
          </Alert>
        )}
        {cart.can_checkout ? (
          <Button asChild size="lg" className="w-full">
            <Link to="/checkout" data-testid="cart-checkout">Proceed to checkout</Link>
          </Button>
        ) : (
          <Button size="lg" className="w-full" disabled data-testid="cart-checkout">
            Proceed to checkout
          </Button>
        )}
        <Button asChild variant="link" className="w-full">
          <Link to="/products">Continue shopping</Link>
        </Button>
      </CardContent>
    </Card>
  );
}
