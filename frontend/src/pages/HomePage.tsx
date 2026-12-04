import { useQuery } from "@tanstack/react-query";
import { Activity, ArrowRight, BookOpen, RotateCcw, ShieldCheck, Truck } from "lucide-react";
import { Link } from "react-router";

import { catalogApi } from "@/api/endpoints";
import { useAuth } from "@/auth/AuthProvider";
import { ProductCard } from "@/components/shop/ProductCard";
import { ProductImage } from "@/components/shop/ProductImage";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ErrorState } from "@/components/ui/states";
import { Spinner } from "@/components/ui/spinner";

const PERKS = [
  { icon: Truck, title: "Free shipping over $50", text: "Flat $5.99 below that." },
  { icon: RotateCcw, title: "30-day returns", text: "Request a return from your order page." },
  { icon: ShieldCheck, title: "Test payments only", text: "Use 4242 4242 4242 4242 to pay." },
];

export function HomePage() {
  const { status, user } = useAuth();
  const featured = useQuery({
    queryKey: ["products", { featured: true }],
    queryFn: () => catalogApi.products({ featured: true, page_size: 8 }),
  });
  const categories = useQuery({ queryKey: ["categories"], queryFn: catalogApi.categories });

  return (
    <div className="space-y-12">
      <section
        className="relative overflow-hidden rounded-2xl bg-gradient-to-br from-blue-600 to-indigo-700 px-6 py-12 text-white sm:px-12"
        data-testid="home-hero"
      >
        <div className="max-w-2xl space-y-4">
          <Badge className="bg-white/15 text-white">Training environment</Badge>
          <h1 className="text-3xl font-bold tracking-tight sm:text-4xl" data-testid="home-title">
            {status === "authenticated" && user ? `Welcome back, ${user.first_name}!` : "QA Playground Store"}
          </h1>
          <p className="text-blue-100">
            A realistic e-commerce store built for practising UI, API and database test automation, with personas,
            configurable failures and a resettable database.
          </p>
          <div className="flex flex-wrap gap-3 pt-2">
            <Button asChild size="lg" className="bg-white text-primary hover:bg-blue-50">
              <Link to="/products" data-testid="home-shop-cta">
                Start shopping <ArrowRight />
              </Link>
            </Button>
            {status !== "authenticated" && (
              <Button
                asChild
                size="lg"
                variant="outline"
                className="border-white/40 bg-transparent text-white hover:bg-white/10"
              >
                <Link to="/login" data-testid="home-login-cta">
                  Log in with a demo account
                </Link>
              </Button>
            )}
          </div>
        </div>
      </section>

      <section className="grid gap-4 sm:grid-cols-3" data-testid="home-perks">
        {PERKS.map(({ icon: Icon, title, text }) => (
          <div key={title} className="flex items-center gap-3 rounded-(--radius-card) border border-border bg-card p-4">
            <span className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-primary-soft text-primary">
              <Icon className="size-5" aria-hidden />
            </span>
            <div>
              <p className="text-sm font-semibold">{title}</p>
              <p className="text-xs text-muted-foreground">{text}</p>
            </div>
          </div>
        ))}
      </section>

      <section className="space-y-4" data-testid="home-categories">
        <h2 className="text-xl font-bold tracking-tight">Shop by category</h2>
        {categories.isLoading ? (
          <Spinner />
        ) : categories.isError ? (
          <ErrorState error={categories.error} onRetry={() => categories.refetch()} />
        ) : (
          <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-6">
            {categories.data?.map((category) => (
              <Link
                key={category.id}
                to={`/products?category=${category.slug}`}
                className="group overflow-hidden rounded-(--radius-card) border border-border bg-card transition-shadow hover:shadow-md"
                data-testid={`home-category-${category.slug}`}
              >
                <ProductImage name={category.name} categorySlugs={[category.slug]} className="aspect-[4/3]" iconClassName="size-1/4" />
                <div className="p-3">
                  <p className="text-sm font-semibold group-hover:text-primary">{category.name}</p>
                  <p className="text-xs text-muted-foreground">{category.product_count} products</p>
                </div>
              </Link>
            ))}
          </div>
        )}
      </section>

      <section className="space-y-4" data-testid="home-featured">
        <div className="flex items-end justify-between">
          <h2 className="text-xl font-bold tracking-tight">Featured products</h2>
          <Link to="/products" className="text-sm font-medium text-primary hover:underline" data-testid="home-view-all">
            View all products
          </Link>
        </div>
        {featured.isLoading ? (
          <Spinner />
        ) : featured.isError ? (
          <ErrorState error={featured.error} onRetry={() => featured.refetch()} />
        ) : (
          <div className="grid grid-cols-1 gap-5 min-[480px]:grid-cols-2 lg:grid-cols-4">
            {featured.data?.items.map((product) => <ProductCard key={product.id} product={product} />)}
          </div>
        )}
      </section>

      <section className="flex flex-col gap-4 rounded-(--radius-card) border border-dashed border-border bg-card p-6 sm:flex-row sm:items-center sm:justify-between" data-testid="home-testers">
        <div>
          <p className="font-semibold">For testers</p>
          <p className="text-sm text-muted-foreground">
            Check backend health and feature flags, or explore every endpoint in the interactive API docs.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" asChild>
            <Link to="/status" data-testid="home-status-link">
              <Activity /> System status
            </Link>
          </Button>
          <Button variant="outline" asChild>
            <a href="/docs" target="_blank" rel="noreferrer" data-testid="home-api-docs-cta">
              <BookOpen /> API docs
            </a>
          </Button>
        </div>
      </section>
    </div>
  );
}
