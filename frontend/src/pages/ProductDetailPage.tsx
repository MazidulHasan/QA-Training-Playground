import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { BadgeCheck, ChevronRight, Minus, Plus, ShoppingCart } from "lucide-react";
import { useState, type FormEvent } from "react";
import { Link, useLocation, useNavigate, useParams } from "react-router";
import { toast } from "sonner";

import { ApiError, errorMessage } from "@/api/client";
import { catalogApi } from "@/api/endpoints";
import type { ProductDetail } from "@/api/types";
import { useAuth } from "@/auth/AuthProvider";
import { StockBadge } from "@/components/common/StatusBadge";
import { ProductImage } from "@/components/shop/ProductImage";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { Pagination } from "@/components/ui/pagination";
import { StarInput, Stars } from "@/components/ui/rating";
import { Select } from "@/components/ui/select";
import { PageLoader, Spinner } from "@/components/ui/spinner";
import { EmptyState, ErrorState } from "@/components/ui/states";
import { Textarea } from "@/components/ui/textarea";
import { useCartMutations } from "@/hooks/useCart";
import { useFeatureFlag } from "@/hooks/usePublicConfig";
import { formatMoney } from "@/lib/format";
import { formatDate } from "@/lib/utils";

export function ProductDetailPage() {
  const { productId } = useParams();
  const id = Number(productId);
  const product = useQuery({
    queryKey: ["product", id],
    queryFn: () => catalogApi.product(id),
    enabled: Number.isInteger(id) && id > 0,
  });

  if (!Number.isInteger(id) || id <= 0 || (product.error instanceof ApiError && product.error.status === 404)) {
    return (
      <EmptyState
        title="Product not found"
        description="This product does not exist or is no longer available."
        testId="product-not-found"
        action={
          <Button asChild>
            <Link to="/products">Back to the shop</Link>
          </Button>
        }
      />
    );
  }
  if (product.isLoading) return <PageLoader label="Loading product…" />;
  if (product.isError || !product.data) return <ErrorState error={product.error} onRetry={() => product.refetch()} />;

  const p = product.data;
  // Breadcrumb: the most specific category, preceded by its parent when the product has both.
  const child = p.categories.find((c) => c.parent_id !== null);
  const parent = child ? p.categories.find((c) => c.id === child.parent_id) : undefined;
  const trail = child ? [parent, child].filter((c): c is NonNullable<typeof c> => Boolean(c)) : p.categories.slice(0, 1);

  return (
    <div className="space-y-10" data-testid="product-detail" data-product-id={p.id}>
      <nav aria-label="Breadcrumb" className="flex items-center gap-1 text-sm text-muted-foreground" data-testid="breadcrumb">
        <Link to="/products" className="hover:text-foreground">
          Shop
        </Link>
        {trail.map((category) => (
          <span key={category.id} className="flex items-center gap-1">
            <ChevronRight className="size-3.5" aria-hidden />
            <Link to={`/products?category=${category.slug}`} className="hover:text-foreground" data-testid={`breadcrumb-${category.slug}`}>
              {category.name}
            </Link>
          </span>
        ))}
        <ChevronRight className="size-3.5" aria-hidden />
        <span className="truncate text-foreground">{p.name}</span>
      </nav>

      <div className="grid grid-cols-1 gap-8 md:grid-cols-2 lg:gap-12">
        <div className="overflow-hidden rounded-2xl border border-border">
          <ProductImage name={p.name} categorySlugs={p.categories.map((c) => c.slug)} imageUrl={p.image_url} />
        </div>
        <ProductInfo product={p} />
      </div>

      <Reviews product={p} />
    </div>
  );
}

function ProductInfo({ product: p }: { product: ProductDetail }) {
  const { status, hasPermission } = useAuth();
  const { add } = useCartMutations();
  const navigate = useNavigate();
  const location = useLocation();
  const [quantity, setQuantity] = useState(1);
  const max = p.max_order_quantity;
  const canBuy = p.stock_status !== "out_of_stock" && max > 0;

  function addToCart() {
    if (status !== "authenticated") {
      navigate("/login", { state: { from: location.pathname } });
      return;
    }
    add.mutate({ productId: p.id, quantity, name: p.name });
  }

  return (
    <div className="space-y-5">
      <div className="space-y-2">
        {p.brand && <p className="text-sm font-medium tracking-wide text-muted-foreground uppercase" data-testid="product-brand">{p.brand}</p>}
        <h1 className="text-3xl font-bold tracking-tight" data-testid="product-name">
          {p.name}
        </h1>
        <div className="flex flex-wrap items-center gap-3 text-sm text-muted-foreground">
          {p.rating_count > 0 ? (
            <a href="#reviews" className="flex items-center gap-1.5 hover:text-foreground" data-testid="product-rating">
              <Stars value={p.rating_average ?? 0} size="md" />
              <span>
                {p.rating_average?.toFixed(1)} ({p.rating_count} review{p.rating_count === 1 ? "" : "s"})
              </span>
            </a>
          ) : (
            <span data-testid="product-rating">No reviews yet</span>
          )}
          <span aria-hidden>·</span>
          <span>
            SKU <code data-testid="product-sku">{p.sku}</code>
          </span>
        </div>
      </div>

      <div className="flex items-baseline gap-3">
        <span className="text-3xl font-bold" data-testid="product-price">
          {formatMoney(p.price)}
        </span>
        {p.compare_at_price && (
          <>
            <span className="text-lg text-muted-foreground line-through" data-testid="product-compare-price">
              {formatMoney(p.compare_at_price)}
            </span>
            <span className="rounded-md bg-danger px-2 py-0.5 text-sm font-bold text-white" data-testid="product-discount">
              -{p.discount_percent}%
            </span>
          </>
        )}
      </div>

      <div className="flex items-center gap-3">
        <StockBadge status={p.stock_status} testId="product-stock-status" />
        {p.stock_status === "low_stock" && (
          <span className="text-sm font-medium text-warning" data-testid="product-stock-left">
            Only {p.quantity_available} left
          </span>
        )}
      </div>

      <p className="leading-relaxed whitespace-pre-line text-slate-700" data-testid="product-description">
        {p.description}
      </p>

      {(status !== "authenticated" || hasPermission("cart:manage")) && (
        <div className="flex flex-wrap items-center gap-3 border-t border-border pt-5">
          <div className="flex items-center rounded-lg border border-input" data-testid="quantity-selector">
            <button
              type="button"
              className="flex size-10 items-center justify-center rounded-l-lg hover:bg-muted disabled:opacity-40"
              onClick={() => setQuantity((q) => Math.max(1, q - 1))}
              disabled={!canBuy || quantity <= 1}
              aria-label="Decrease quantity"
              data-testid="quantity-decrease"
            >
              <Minus className="size-4" />
            </button>
            <input
              type="number"
              min={1}
              max={max}
              value={quantity}
              onChange={(e) => {
                const value = Math.floor(Number(e.target.value));
                if (Number.isFinite(value)) setQuantity(Math.min(Math.max(1, value), Math.max(1, max)));
              }}
              disabled={!canBuy}
              className="h-10 w-14 border-x border-input text-center text-sm [appearance:textfield] focus:outline-none [&::-webkit-inner-spin-button]:appearance-none"
              aria-label="Quantity"
              data-testid="quantity-input"
            />
            <button
              type="button"
              className="flex size-10 items-center justify-center rounded-r-lg hover:bg-muted disabled:opacity-40"
              onClick={() => setQuantity((q) => Math.min(max, q + 1))}
              disabled={!canBuy || quantity >= max}
              aria-label="Increase quantity"
              data-testid="quantity-increase"
            >
              <Plus className="size-4" />
            </button>
          </div>
          <Button size="lg" className="flex-1 sm:flex-none" onClick={addToCart} disabled={!canBuy || add.isPending} data-testid="add-to-cart">
            {add.isPending ? <Spinner /> : <ShoppingCart />}
            {canBuy ? "Add to cart" : "Out of stock"}
          </Button>
          {canBuy && (
            <p className="w-full text-xs text-muted-foreground" data-testid="quantity-limit-hint">
              You can order up to {max} of this item.
            </p>
          )}
        </div>
      )}
    </div>
  );
}

function Reviews({ product }: { product: ProductDetail }) {
  const [page, setPage] = useState(1);
  const [sort, setSort] = useState("newest");
  const rating = useQuery({ queryKey: ["product", product.id, "rating"], queryFn: () => catalogApi.rating(product.id) });
  const reviews = useQuery({
    queryKey: ["product", product.id, "reviews", page, sort],
    queryFn: () => catalogApi.reviews(product.id, page, sort),
  });
  const reviewsEnabled = useFeatureFlag("features.reviews_enabled");

  return (
    <section id="reviews" className="grid grid-cols-1 gap-8 border-t border-border pt-10 lg:grid-cols-[18rem_1fr]" data-testid="reviews">
      <div className="space-y-5">
        <h2 className="text-xl font-bold tracking-tight">Customer reviews</h2>
        {rating.data && (
          <div className="space-y-3" data-testid="rating-summary">
            <div className="flex items-center gap-3">
              <span className={rating.data.average === null ? "text-4xl font-bold text-slate-300" : "text-4xl font-bold"} data-testid="rating-average">
                {rating.data.average?.toFixed(1) ?? "0.0"}
              </span>
              <div>
                <Stars value={rating.data.average ?? 0} size="md" />
                <p className="text-sm text-muted-foreground" data-testid="rating-count">
                  {rating.data.count} review{rating.data.count === 1 ? "" : "s"}
                </p>
              </div>
            </div>
            <ul className="space-y-1.5">
              {[5, 4, 3, 2, 1].map((star) => {
                const count = rating.data.distribution[String(star)] ?? 0;
                const pct = rating.data.count ? (count / rating.data.count) * 100 : 0;
                return (
                  <li key={star} className="flex items-center gap-2 text-sm" data-testid={`rating-bar-${star}`}>
                    <span className="w-3 text-muted-foreground">{star}</span>
                    <div className="h-2 flex-1 overflow-hidden rounded-full bg-muted">
                      <div className="h-full rounded-full bg-amber-400" style={{ width: `${pct}%` }} />
                    </div>
                    <span className="w-6 text-right text-muted-foreground">{count}</span>
                  </li>
                );
              })}
            </ul>
          </div>
        )}
        {reviewsEnabled ? <ReviewForm productId={product.id} /> : (
          <Alert variant="info" data-testid="reviews-disabled">New reviews are currently disabled.</Alert>
        )}
      </div>

      <div className="space-y-4">
        <div className="flex justify-end">
          <Select
            value={sort}
            onChange={(e) => {
              setSort(e.target.value);
              setPage(1);
            }}
            className="w-44"
            aria-label="Sort reviews"
            data-testid="reviews-sort"
          >
            <option value="newest">Newest first</option>
            <option value="oldest">Oldest first</option>
            <option value="highest">Highest rated</option>
            <option value="lowest">Lowest rated</option>
          </Select>
        </div>
        {reviews.isLoading ? (
          <Spinner />
        ) : reviews.isError ? (
          <ErrorState error={reviews.error} onRetry={() => reviews.refetch()} />
        ) : reviews.data && reviews.data.items.length === 0 ? (
          <EmptyState title="No reviews yet" description="Customers who bought this product can review it." testId="reviews-empty" />
        ) : reviews.data ? (
          <>
            <ul className="divide-y divide-border rounded-(--radius-card) border border-border bg-card" data-testid="review-list">
              {reviews.data.items.map((review) => (
                <li key={review.id} className="space-y-2 p-5" data-testid={`review-${review.id}`}>
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                    <Stars value={review.rating} />
                    <p className="font-semibold" data-testid="review-title">{review.title}</p>
                  </div>
                  <p className="text-sm leading-relaxed text-slate-700" data-testid="review-body">{review.body}</p>
                  <p className="flex items-center gap-2 text-xs text-muted-foreground">
                    <span data-testid="review-author">{review.author.display_name}</span>
                    <span aria-hidden>·</span>
                    <span>{formatDate(review.created_at)}</span>
                    {review.is_verified_purchase && (
                      <span className="flex items-center gap-1 text-success" data-testid="review-verified">
                        <BadgeCheck className="size-3.5" aria-hidden /> Verified purchase
                      </span>
                    )}
                  </p>
                </li>
              ))}
            </ul>
            <Pagination
              page={reviews.data.page}
              pages={reviews.data.pages}
              total={reviews.data.total}
              pageSize={reviews.data.page_size}
              onChange={setPage}
              noun="reviews"
              testId="reviews-pagination"
            />
          </>
        ) : null}
      </div>
    </section>
  );
}

const INELIGIBLE_MESSAGES: Record<string, string> = {
  NOT_PURCHASED: "Only customers who received this product can review it.",
  ALREADY_REVIEWED: "You have already reviewed this product.",
  REVIEWS_DISABLED: "New reviews are currently disabled.",
};

function ReviewForm({ productId }: { productId: number }) {
  const { status, hasPermission } = useAuth();
  const queryClient = useQueryClient();
  const [rating, setRating] = useState(0);
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const eligibility = useQuery({
    queryKey: ["product", productId, "eligibility"],
    queryFn: () => catalogApi.eligibility(productId),
    enabled: status === "authenticated" && hasPermission("reviews:write"),
  });

  const create = useMutation({
    mutationFn: () => catalogApi.createReview(productId, { rating, title: title.trim(), body: body.trim() }),
    onSuccess: (review) => {
      toast.success(review.status === "published" ? "Thanks! Your review is live." : "Thanks! Your review is awaiting moderation.");
      setRating(0);
      setTitle("");
      setBody("");
      queryClient.invalidateQueries({ queryKey: ["product", productId] });
    },
    onError: (error) => {
      if (error instanceof ApiError && error.status === 422) setErrors(error.fieldErrors());
      else toast.error(errorMessage(error));
    },
  });

  if (status !== "authenticated") {
    return (
      <p className="text-sm text-muted-foreground" data-testid="review-login-prompt">
        <Link to="/login" className="font-medium text-primary hover:underline">
          Log in
        </Link>{" "}
        to review products you have bought.
      </p>
    );
  }
  if (!hasPermission("reviews:write") || eligibility.isLoading) return null;
  if (eligibility.data && !eligibility.data.eligible) {
    return (
      <Alert variant="info" data-testid="review-ineligible">
        {INELIGIBLE_MESSAGES[eligibility.data.reason ?? ""] ?? "You cannot review this product."}
      </Alert>
    );
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    const next: Record<string, string> = {};
    if (rating < 1) next.rating = "Choose a rating.";
    if (title.trim().length < 3) next.title = "Title must be at least 3 characters.";
    if (body.trim().length < 10) next.body = "Review must be at least 10 characters.";
    setErrors(next);
    if (Object.keys(next).length === 0) create.mutate();
  }

  return (
    <Card data-testid="review-form">
      <CardHeader>
        <CardTitle className="text-base">Write a review</CardTitle>
      </CardHeader>
      <CardContent>
        <form onSubmit={submit} className="space-y-4" noValidate>
          <div className="space-y-1.5">
            <StarInput value={rating} onChange={setRating} testId="review-rating" />
            {errors.rating && <p role="alert" className="text-xs font-medium text-danger" data-testid="review-rating-error">{errors.rating}</p>}
          </div>
          <FormField id="review-title" label="Title" error={errors.title} testId="review-title">
            <Input id="review-title" value={title} maxLength={150} onChange={(e) => setTitle(e.target.value)} aria-invalid={Boolean(errors.title)} data-testid="review-title-input" />
          </FormField>
          <FormField id="review-body" label="Review" error={errors.body} testId="review-body">
            <Textarea id="review-body" value={body} maxLength={2000} onChange={(e) => setBody(e.target.value)} aria-invalid={Boolean(errors.body)} data-testid="review-body-input" />
          </FormField>
          <Button type="submit" className="w-full" disabled={create.isPending} data-testid="review-submit">
            {create.isPending ? "Submitting…" : "Submit review"}
          </Button>
        </form>
      </CardContent>
    </Card>
  );
}
