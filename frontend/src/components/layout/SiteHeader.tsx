import { useQuery } from "@tanstack/react-query";
import {
  Bell,
  BookOpen,
  ChevronDown,
  Database,
  FlaskConical,
  LayoutDashboard,
  LogOut,
  Package,
  RotateCcw,
  Search,
  ShoppingBag,
  ShoppingCart,
  UserRound,
} from "lucide-react";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { Link, NavLink, useNavigate, useSearchParams } from "react-router";
import { toast } from "sonner";

import { accountApi } from "@/api/endpoints";
import { useAuth } from "@/auth/AuthProvider";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useUiDefect } from "@/hooks/useBehaviour";
import { useCart } from "@/hooks/useCart";
import { useFeatureFlag } from "@/hooks/usePublicConfig";
import { cn } from "@/lib/utils";

const navLinkClass = ({ isActive }: { isActive: boolean }) =>
  cn(
    "rounded-md px-3 py-2 text-sm font-medium whitespace-nowrap transition-colors",
    isActive ? "bg-primary-soft text-primary" : "text-slate-600 hover:text-foreground",
  );

function CountBadge({ count, testId }: { count: number; testId: string }) {
  if (count <= 0) return null;
  return (
    <span
      className="absolute -top-0.5 -right-0.5 flex h-4.5 min-w-4.5 items-center justify-center rounded-full bg-primary px-1 text-[10px] font-bold text-white"
      data-testid={testId}
    >
      {count > 99 ? "99+" : count}
    </span>
  );
}

function HeaderSearch({ className, testId = "header-search" }: { className?: string; testId?: string }) {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const current = params.get("q") ?? "";
  const [value, setValue] = useState(current);

  // Follow the URL when the query changes elsewhere (filters, back button).
  useEffect(() => setValue(current), [current]);

  function submit(event: FormEvent) {
    event.preventDefault();
    const q = value.trim();
    navigate(q ? `/products?q=${encodeURIComponent(q)}` : "/products");
  }

  return (
    <form onSubmit={submit} role="search" className={cn("relative", className)} data-testid={testId}>
      <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
      <input
        type="search"
        value={value}
        onChange={(e) => setValue(e.target.value)}
        placeholder="Search products…"
        aria-label="Search products"
        maxLength={100}
        className="h-10 w-full rounded-lg border border-transparent bg-muted pr-3 pl-9 text-sm focus-visible:border-ring focus-visible:bg-card focus-visible:outline-none"
        data-testid={`${testId}-input`}
      />
    </form>
  );
}

export function SiteHeader() {
  const { status, user, logout, hasPermission } = useAuth();
  const navigate = useNavigate();
  const { data: cart } = useCart();
  // ui_cart_badge_stale defect: the badge keeps the count it had when the page loaded.
  const staleBadge = useUiDefect("ui_cart_badge_stale");
  const firstCount = useRef<number | null>(null);
  if (cart && firstCount.current === null) firstCount.current = cart.item_count;
  const cartCount = (staleBadge ? firstCount.current : cart?.item_count) ?? 0;
  const { data: unread } = useQuery({
    queryKey: ["notifications", "unread-count"],
    queryFn: accountApi.unreadCount,
    enabled: status === "authenticated",
    refetchInterval: 60_000,
  });

  async function handleLogout() {
    await logout();
    toast.success("You have been logged out.");
    navigate("/login");
  }

  const isShopper = status === "authenticated" && hasPermission("cart:manage");
  // Shown to visitors too (the page asks them to log in); hidden when the flag is off.
  const sqlEnabled = useFeatureFlag("features.sql_practice_enabled");
  const showSql = sqlEnabled && (status !== "authenticated" || hasPermission("sql_practice:use"));

  return (
    <header className="sticky top-0 z-40 border-b border-border bg-card/95 backdrop-blur" data-testid="site-header">
      <div className="mx-auto flex h-16 max-w-7xl items-center gap-2 px-4 sm:gap-4 sm:px-6 lg:px-8">
        <Link to="/" className="flex shrink-0 items-center gap-2 font-semibold" data-testid="header-logo">
          <span className="flex size-8 items-center justify-center rounded-lg bg-primary text-white">
            <ShoppingBag className="size-4.5" aria-hidden />
          </span>
          <span className="hidden lg:inline">QA Playground Store</span>
        </Link>

        <nav className="flex items-center gap-1" aria-label="Main navigation" data-testid="main-nav">
          <NavLink to="/" end className={navLinkClass} data-testid="nav-home">
            Home
          </NavLink>
          <NavLink to="/products" className={navLinkClass} data-testid="nav-shop">
            Shop
          </NavLink>
          {showSql && (
            <NavLink to="/sql" className={(state) => cn(navLinkClass(state), "flex items-center gap-1.5")} data-testid="nav-sql">
              <Database className="hidden size-4 sm:block" aria-hidden />
              <span className="hidden sm:inline">SQL Practice</span>
              <span className="sm:hidden">SQL</span>
            </NavLink>
          )}
          <NavLink
            to="/lab"
            className={(state) => cn(navLinkClass(state), "hidden items-center gap-1.5 md:flex")}
            aria-label="Test Lab"
            title="Test Lab"
            data-testid="nav-lab"
          >
            <FlaskConical className="size-4" aria-hidden />
            <span className="hidden xl:inline">Test Lab</span>
          </NavLink>
          <a
            href="/docs"
            target="_blank"
            rel="noreferrer"
            className="hidden items-center gap-1.5 rounded-md px-3 py-2 text-sm font-medium whitespace-nowrap text-slate-600 hover:text-foreground md:flex"
            data-testid="nav-api-docs"
          >
            <BookOpen className="size-4" aria-hidden />
            API Docs
          </a>
        </nav>

        <HeaderSearch className="ml-auto hidden w-full max-w-xs md:block" />

        <div className="ml-auto flex items-center gap-1 md:ml-0">
          {isShopper && (
            <Button variant="ghost" size="icon" asChild className="relative">
              <Link to="/cart" aria-label={`Cart, ${cartCount} items`} data-testid="header-cart">
                <ShoppingCart className="size-5!" />
                <CountBadge count={cartCount} testId="header-cart-count" />
              </Link>
            </Button>
          )}
          {status === "authenticated" && (
            <Button variant="ghost" size="icon" asChild className="relative">
              <Link to="/notifications" aria-label={`Notifications, ${unread?.unread ?? 0} unread`} data-testid="header-notifications">
                <Bell className="size-5!" />
                <CountBadge count={unread?.unread ?? 0} testId="header-notifications-count" />
              </Link>
            </Button>
          )}

          {status === "authenticated" && user ? (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="ghost" className="gap-2 px-2" data-testid="user-menu-trigger">
                  <span className="flex size-8 items-center justify-center rounded-full bg-primary-soft text-sm font-semibold text-primary">
                    {user.first_name.charAt(0)}
                    {user.last_name.charAt(0)}
                  </span>
                  <span className="hidden text-sm lg:inline" data-testid="user-menu-name">
                    {user.first_name}
                  </span>
                  <ChevronDown className="hidden text-muted-foreground sm:block" aria-hidden />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" data-testid="user-menu">
                <DropdownMenuLabel>
                  <p className="font-medium">{user.full_name}</p>
                  <p className="text-xs text-muted-foreground" data-testid="user-menu-username">
                    @{user.username}
                  </p>
                </DropdownMenuLabel>
                <DropdownMenuSeparator />
                <DropdownMenuItem onSelect={() => navigate("/account")} data-testid="user-menu-account">
                  <UserRound aria-hidden /> My account
                </DropdownMenuItem>
                {hasPermission("orders:place") && (
                  <DropdownMenuItem onSelect={() => navigate("/orders")} data-testid="user-menu-orders">
                    <Package aria-hidden /> My orders
                  </DropdownMenuItem>
                )}
                {hasPermission("returns:create") && (
                  <DropdownMenuItem onSelect={() => navigate("/returns")} data-testid="user-menu-returns">
                    <RotateCcw aria-hidden /> My returns
                  </DropdownMenuItem>
                )}
                {hasPermission("admin:access") && (
                  <>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem onSelect={() => navigate("/admin")} data-testid="user-menu-admin">
                      <LayoutDashboard aria-hidden /> Admin dashboard
                    </DropdownMenuItem>
                  </>
                )}
                <DropdownMenuSeparator />
                <DropdownMenuItem onSelect={handleLogout} data-testid="user-menu-logout">
                  <LogOut aria-hidden /> Log out
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          ) : status === "anonymous" ? (
            <>
              <Button variant="ghost" asChild>
                <Link to="/login" data-testid="header-login-link">Log in</Link>
              </Button>
              <Button asChild className="hidden sm:inline-flex">
                <Link to="/register" data-testid="header-register-link">Create account</Link>
              </Button>
            </>
          ) : null}
        </div>
      </div>
      <div className="border-t border-border px-4 py-2 md:hidden">
        <HeaderSearch testId="header-search-mobile" />
      </div>
    </header>
  );
}
