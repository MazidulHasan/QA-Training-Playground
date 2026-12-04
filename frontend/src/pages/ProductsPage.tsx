import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { SlidersHorizontal, Star, X } from "lucide-react";
import { useEffect, useState, type FormEvent } from "react";
import { useSearchParams } from "react-router";

import { catalogApi } from "@/api/endpoints";
import type { CategoryNode, ProductQuery, ProductSort } from "@/api/types";
import { ProductCard } from "@/components/shop/ProductCard";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Pagination } from "@/components/ui/pagination";
import { Select } from "@/components/ui/select";
import { PageLoader } from "@/components/ui/spinner";
import { EmptyState, ErrorState } from "@/components/ui/states";
import { cn } from "@/lib/utils";

const SORT_OPTIONS: [ProductSort, string][] = [
  ["featured", "Featured"],
  ["newest", "Newest"],
  ["price_asc", "Price: low to high"],
  ["price_desc", "Price: high to low"],
  ["rating_desc", "Top rated"],
  ["name_asc", "Name: A to Z"],
  ["name_desc", "Name: Z to A"],
];

const PAGE_SIZE = 12;

function numberParam(value: string | null): number | undefined {
  if (value === null || value === "") return undefined;
  const n = Number(value);
  return Number.isFinite(n) ? n : undefined;
}

/** Reads the filter state from the URL, so every result page can be linked to and reloaded. */
function useProductQuery(): [ProductQuery, (changes: Record<string, string | string[] | null>) => void] {
  const [params, setParams] = useSearchParams();
  const query: ProductQuery = {
    q: params.get("q") ?? undefined,
    category: params.get("category") ?? undefined,
    brand: params.getAll("brand"),
    min_price: numberParam(params.get("min_price")),
    max_price: numberParam(params.get("max_price")),
    in_stock: params.get("in_stock") === "true" || undefined,
    min_rating: numberParam(params.get("min_rating")),
    sort: (params.get("sort") as ProductSort) ?? "featured",
    page: numberParam(params.get("page")) ?? 1,
    page_size: PAGE_SIZE,
  };

  function update(changes: Record<string, string | string[] | null>) {
    const next = new URLSearchParams(params);
    for (const [key, value] of Object.entries(changes)) {
      next.delete(key);
      if (Array.isArray(value)) value.forEach((v) => next.append(key, v));
      else if (value !== null && value !== "") next.set(key, value);
    }
    // Any filter change starts again from page 1.
    if (!("page" in changes)) next.delete("page");
    setParams(next);
  }
  return [query, update];
}

export function ProductsPage() {
  const [query, update] = useProductQuery();
  const [filtersOpen, setFiltersOpen] = useState(false);

  const products = useQuery({
    queryKey: ["products", query],
    queryFn: () => catalogApi.products(query),
    placeholderData: keepPreviousData,
  });
  const categories = useQuery({ queryKey: ["categories"], queryFn: catalogApi.categories });
  const facets = useQuery({ queryKey: ["products", "facets"], queryFn: catalogApi.facets });

  const activeCategory = findCategory(categories.data ?? [], query.category);
  const hasFilters = Boolean(
    query.q || query.category || query.brand?.length || query.min_price !== undefined ||
      query.max_price !== undefined || query.in_stock || query.min_rating,
  );

  function goToPage(page: number) {
    update({ page: String(page) });
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-3xl font-bold tracking-tight" data-testid="products-heading">
            {activeCategory?.name ?? "Shop"}
          </h1>
          <p className="text-sm text-muted-foreground" data-testid="products-subheading">
            {query.q ? (
              <>
                Results for “<span className="font-medium text-foreground" data-testid="products-search-term">{query.q}</span>”
              </>
            ) : (
              activeCategory?.description ?? "Discover our products"
            )}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button
            variant="outline"
            className="lg:hidden"
            onClick={() => setFiltersOpen((open) => !open)}
            aria-expanded={filtersOpen}
            data-testid="filters-toggle"
          >
            <SlidersHorizontal /> Filters
          </Button>
          <label htmlFor="sort" className="hidden text-sm text-muted-foreground sm:block">
            Sort by
          </label>
          <Select
            id="sort"
            value={query.sort}
            onChange={(e) => update({ sort: e.target.value === "featured" ? null : e.target.value })}
            className="w-48"
            data-testid="sort-select"
          >
            {SORT_OPTIONS.map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </Select>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[16rem_1fr]">
        <aside
          className={cn(
            "h-fit space-y-6 rounded-(--radius-card) border border-border bg-card p-5 lg:block",
            filtersOpen ? "block" : "hidden",
          )}
          aria-label="Product filters"
          data-testid="filters"
        >
          <CategoryFilter
            categories={categories.data ?? []}
            selected={query.category}
            onSelect={(slug) => update({ category: slug })}
          />
          <PriceFilter
            key={`${query.min_price}-${query.max_price}`}
            min={query.min_price}
            max={query.max_price}
            bounds={facets.data ? [facets.data.min_price, facets.data.max_price] : undefined}
            onApply={(min, max) => update({ min_price: min, max_price: max })}
          />
          {facets.data && facets.data.brands.length > 0 && (
            <fieldset className="space-y-2.5" data-testid="filter-brands">
              <legend className="mb-2.5 text-sm font-semibold">Brand</legend>
              <div className="max-h-56 space-y-2 overflow-y-auto pr-1">
                {facets.data.brands.map((brand) => {
                  const checked = query.brand?.includes(brand) ?? false;
                  return (
                    <Checkbox
                      key={brand}
                      id={`brand-${brand}`}
                      label={brand}
                      checked={checked}
                      onChange={() =>
                        update({
                          brand: checked ? query.brand!.filter((b) => b !== brand) : [...(query.brand ?? []), brand],
                        })
                      }
                      data-testid={`filter-brand-${brand}`}
                    />
                  );
                })}
              </div>
            </fieldset>
          )}
          <fieldset className="space-y-1" data-testid="filter-rating">
            <legend className="mb-2.5 text-sm font-semibold">Rating</legend>
            {[4, 3, 2, 1].map((rating) => (
              <button
                key={rating}
                type="button"
                onClick={() => update({ min_rating: query.min_rating === rating ? null : String(rating) })}
                className={cn(
                  "flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-sm hover:bg-muted",
                  query.min_rating === rating && "bg-primary-soft text-primary",
                )}
                aria-pressed={query.min_rating === rating}
                data-testid={`filter-rating-${rating}`}
              >
                <span className="flex">
                  {[1, 2, 3, 4, 5].map((s) => (
                    <Star
                      key={s}
                      className={cn("size-3.5", s <= rating ? "fill-amber-400 text-amber-400" : "text-slate-300")}
                      aria-hidden
                    />
                  ))}
                </span>
                & up
              </button>
            ))}
          </fieldset>
          <Checkbox
            id="in-stock"
            label="In stock only"
            checked={query.in_stock ?? false}
            onChange={(e) => update({ in_stock: e.target.checked ? "true" : null })}
            data-testid="filter-in-stock"
          />
          {hasFilters && (
            <Button
              variant="outline"
              className="w-full"
              onClick={() =>
                update({ q: null, category: null, brand: null, min_price: null, max_price: null, in_stock: null, min_rating: null })
              }
              data-testid="filters-clear"
            >
              <X /> Clear all filters
            </Button>
          )}
        </aside>

        <section className="space-y-6" aria-live="polite" data-testid="product-results">
          {products.isLoading ? (
            <PageLoader label="Loading products…" />
          ) : products.isError ? (
            <ErrorState error={products.error} onRetry={() => products.refetch()} testId="products-error" />
          ) : products.data && products.data.items.length === 0 ? (
            <EmptyState
              title="No products found"
              description="Try a different search term or remove some filters."
              testId="products-empty"
              action={
                hasFilters ? (
                  <Button
                    variant="outline"
                    onClick={() =>
                      update({ q: null, category: null, brand: null, min_price: null, max_price: null, in_stock: null, min_rating: null })
                    }
                  >
                    Clear filters
                  </Button>
                ) : undefined
              }
            />
          ) : products.data ? (
            <>
              <div
                className={cn(
                  "grid grid-cols-1 gap-5 min-[480px]:grid-cols-2 xl:grid-cols-3",
                  products.isPlaceholderData && "opacity-60",
                )}
                data-testid="product-grid"
              >
                {products.data.items.map((product) => (
                  <ProductCard key={product.id} product={product} />
                ))}
              </div>
              <Pagination
                page={products.data.page}
                pages={products.data.pages}
                total={products.data.total}
                pageSize={products.data.page_size}
                onChange={goToPage}
                noun="products"
              />
            </>
          ) : null}
        </section>
      </div>
    </div>
  );
}

function findCategory(nodes: CategoryNode[], slug: string | undefined): CategoryNode | undefined {
  if (!slug) return undefined;
  for (const node of nodes) {
    if (node.slug === slug) return node;
    const child = node.children.find((c) => c.slug === slug);
    if (child) return child;
  }
  return undefined;
}

function CategoryFilter({
  categories,
  selected,
  onSelect,
}: {
  categories: CategoryNode[];
  selected?: string;
  onSelect: (slug: string | null) => void;
}) {
  const item = (slug: string | null, label: string, count: number | null, nested = false) => (
    <li key={slug ?? "all"}>
      <button
        type="button"
        onClick={() => onSelect(slug)}
        className={cn(
          "flex w-full items-center justify-between rounded-md px-2 py-1.5 text-left text-sm hover:bg-muted",
          nested && "pl-6",
          (selected ?? null) === slug && "bg-primary-soft font-medium text-primary",
        )}
        aria-current={(selected ?? null) === slug ? "true" : undefined}
        data-testid={`filter-category-${slug ?? "all"}`}
      >
        <span>{label}</span>
        {count !== null && <span className="text-xs text-muted-foreground">{count}</span>}
      </button>
    </li>
  );

  return (
    <nav aria-label="Categories" data-testid="filter-categories">
      <p className="mb-2.5 text-sm font-semibold">Categories</p>
      <ul className="space-y-0.5">
        {item(null, "All products", null)}
        {categories.map((category) => [
          item(category.slug, category.name, category.product_count),
          ...category.children.map((child) => item(child.slug, child.name, child.product_count, true)),
        ])}
      </ul>
    </nav>
  );
}

function PriceFilter({
  min,
  max,
  bounds,
  onApply,
}: {
  min?: number;
  max?: number;
  bounds?: [number, number];
  onApply: (min: string | null, max: string | null) => void;
}) {
  const [minValue, setMinValue] = useState(min?.toString() ?? "");
  const [maxValue, setMaxValue] = useState(max?.toString() ?? "");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => setError(null), [minValue, maxValue]);

  function submit(event: FormEvent) {
    event.preventDefault();
    const lo = minValue === "" ? null : Number(minValue);
    const hi = maxValue === "" ? null : Number(maxValue);
    if ((lo !== null && (Number.isNaN(lo) || lo < 0)) || (hi !== null && (Number.isNaN(hi) || hi < 0))) {
      setError("Prices must be positive numbers.");
      return;
    }
    if (lo !== null && hi !== null && lo > hi) {
      setError("Minimum price cannot be greater than maximum price.");
      return;
    }
    onApply(lo === null ? null : String(lo), hi === null ? null : String(hi));
  }

  return (
    <form onSubmit={submit} className="space-y-2.5" data-testid="filter-price" noValidate>
      <p className="text-sm font-semibold">Price</p>
      <div className="flex items-center gap-2">
        <Input
          type="number"
          inputMode="decimal"
          min={0}
          step="0.01"
          placeholder={bounds ? `$${Math.floor(bounds[0])}` : "Min"}
          aria-label="Minimum price"
          value={minValue}
          onChange={(e) => setMinValue(e.target.value)}
          aria-invalid={Boolean(error)}
          data-testid="filter-price-min"
        />
        <span className="text-muted-foreground">–</span>
        <Input
          type="number"
          inputMode="decimal"
          min={0}
          step="0.01"
          placeholder={bounds ? `$${Math.ceil(bounds[1])}` : "Max"}
          aria-label="Maximum price"
          value={maxValue}
          onChange={(e) => setMaxValue(e.target.value)}
          aria-invalid={Boolean(error)}
          data-testid="filter-price-max"
        />
      </div>
      {error && (
        <p role="alert" className="text-xs font-medium text-danger" data-testid="filter-price-error">
          {error}
        </p>
      )}
      <Button type="submit" variant="outline" size="sm" className="w-full" data-testid="filter-price-apply">
        Apply
      </Button>
    </form>
  );
}
