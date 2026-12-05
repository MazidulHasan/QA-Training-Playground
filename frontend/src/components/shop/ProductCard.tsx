import { ShoppingCart } from "lucide-react";
import { Link, useLocation, useNavigate } from "react-router";

import type { ProductSummary } from "@/api/types";
import { useAuth } from "@/auth/AuthProvider";
import { Button } from "@/components/ui/button";
import { Stars } from "@/components/ui/rating";
import { usePersonaBehaviour, useUiDefect } from "@/hooks/useBehaviour";
import { useCartMutations } from "@/hooks/useCart";
import { formatMoney } from "@/lib/format";
import { ProductImage } from "./ProductImage";

export function ProductCard({ product }: { product: ProductSummary }) {
  const { status, hasPermission } = useAuth();
  const { add } = useCartMutations();
  const navigate = useNavigate();
  const location = useLocation();
  const outOfStock = product.stock_status === "out_of_stock";
  const adding = add.isPending && add.variables?.productId === product.id;
  // Training behaviours (Behaviour Controller): see docs/USER_PERSONAS.md.
  const wrongLink = usePersonaBehaviour("problem_user");
  const roundPrices = useUiDefect("ui_price_rounding");
  const detailUrl = `/products/${wrongLink ? product.id + 1 : product.id}`;
  const shownPrice = (value: number) => formatMoney(roundPrices ? Math.floor(value) : value);

  function addToCart() {
    if (status !== "authenticated") {
      navigate("/login", { state: { from: `${location.pathname}${location.search}` } });
      return;
    }
    add.mutate({ productId: product.id, quantity: 1, name: product.name });
  }

  return (
    <article
      className="group flex flex-col overflow-hidden rounded-(--radius-card) border border-border bg-card shadow-sm transition-shadow hover:shadow-md"
      data-testid={`product-card-${product.sku}`}
      data-product-id={product.id}
    >
      <Link to={detailUrl} className="relative block overflow-hidden" data-testid="product-card-image-link">
        <ProductImage
          name={product.name}
          categorySlugs={product.categories.map((c) => c.slug)}
          imageUrl={product.image_url}
          className="transition-transform duration-300 group-hover:scale-[1.03]"
        />
        <div className="absolute top-3 left-3 flex flex-col items-start gap-1.5">
          {product.discount_percent ? (
            <span className="rounded-md bg-danger px-1.5 py-0.5 text-xs font-bold text-white" data-testid="product-card-discount">
              -{product.discount_percent}%
            </span>
          ) : null}
          {product.is_featured && (
            <span className="rounded-md bg-primary px-1.5 py-0.5 text-xs font-bold text-white">Featured</span>
          )}
        </div>
        {outOfStock && (
          <span className="absolute inset-x-0 bottom-0 bg-slate-900/75 py-1.5 text-center text-xs font-semibold text-white" data-testid="product-card-sold-out">
            Out of stock
          </span>
        )}
      </Link>
      <div className="flex flex-1 flex-col gap-2 p-4">
        {product.brand && <p className="text-xs font-medium tracking-wide text-muted-foreground uppercase">{product.brand}</p>}
        <Link
          to={detailUrl}
          className="line-clamp-2 font-medium leading-snug hover:text-primary"
          data-testid="product-card-name"
        >
          {product.name}
        </Link>
        <div className="flex items-center gap-1.5 text-xs text-muted-foreground" data-testid="product-card-rating">
          {product.rating_count > 0 ? (
            <>
              <Stars value={product.rating_average ?? 0} />
              <span>({product.rating_count})</span>
            </>
          ) : (
            <span>No reviews yet</span>
          )}
        </div>
        <div className="mt-auto flex items-baseline gap-2 pt-1">
          <span className="text-lg font-bold" data-testid="product-card-price">
            {shownPrice(product.price)}
          </span>
          {product.compare_at_price && (
            <span className="text-sm text-muted-foreground line-through" data-testid="product-card-compare-price">
              {shownPrice(product.compare_at_price)}
            </span>
          )}
        </div>
        {(status !== "authenticated" || hasPermission("cart:manage")) && (
          <Button
            variant="secondary"
            className="w-full"
            disabled={outOfStock || adding}
            onClick={addToCart}
            data-testid="add-to-cart"
          >
            <ShoppingCart /> {outOfStock ? "Out of stock" : adding ? "Adding…" : "Add to cart"}
          </Button>
        )}
      </div>
    </article>
  );
}
