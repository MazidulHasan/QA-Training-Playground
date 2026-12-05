import {
  BarChart3,
  ClipboardList,
  CreditCard,
  FolderTree,
  Gauge,
  LayoutDashboard,
  LogOut,
  Menu,
  MessageSquareText,
  Package,
  RotateCcw,
  ScrollText,
  Settings,
  Store,
  Users,
  Warehouse,
  X,
  type LucideIcon,
} from "lucide-react";
import { useState } from "react";
import { Link, NavLink, Outlet, useLocation, useNavigate } from "react-router";
import { toast } from "sonner";

import { useAuth } from "@/auth/AuthProvider";
import { EnvironmentBar } from "@/components/layout/EnvironmentBar";
import { cn } from "@/lib/utils";

interface NavItem {
  to: string;
  label: string;
  icon: LucideIcon;
  permission: string;
  end?: boolean;
}

export const ADMIN_NAV: NavItem[] = [
  { to: "/admin", label: "Dashboard", icon: LayoutDashboard, permission: "admin:access", end: true },
  { to: "/admin/orders", label: "Orders", icon: ClipboardList, permission: "orders:read_all" },
  { to: "/admin/returns", label: "Returns", icon: RotateCcw, permission: "returns:manage" },
  { to: "/admin/products", label: "Products", icon: Package, permission: "admin:access" },
  { to: "/admin/categories", label: "Categories", icon: FolderTree, permission: "admin:access" },
  { to: "/admin/inventory", label: "Inventory", icon: Warehouse, permission: "inventory:read" },
  { to: "/admin/users", label: "Users", icon: Users, permission: "users:read" },
  { to: "/admin/reviews", label: "Reviews", icon: MessageSquareText, permission: "reviews:moderate" },
  { to: "/admin/payments", label: "Payments", icon: CreditCard, permission: "payments:read" },
  { to: "/admin/audit-logs", label: "Audit log", icon: ScrollText, permission: "audit_logs:read" },
  { to: "/admin/behaviour", label: "Behaviour", icon: Gauge, permission: "settings:read" },
  { to: "/admin/settings", label: "Settings", icon: Settings, permission: "settings:read" },
];

/** `prefix` keeps test ids unique: the desktop sidebar and the mobile drawer can both be in the DOM. */
function Sidebar({ onNavigate, prefix = "admin" }: { onNavigate?: () => void; prefix?: string }) {
  const { hasPermission, logout } = useAuth();
  const navigate = useNavigate();

  async function handleLogout() {
    await logout();
    toast.success("You have been logged out.");
    navigate("/login");
  }

  return (
    <div className="flex h-full flex-col bg-admin-sidebar text-emerald-50">
      <Link to="/admin" className="flex h-16 items-center gap-2.5 px-6 font-semibold" onClick={onNavigate} data-testid={`${prefix}-logo`}>
        <span className="flex size-8 items-center justify-center rounded-lg bg-admin-accent">
          <BarChart3 className="size-4.5 text-white" aria-hidden />
        </span>
        Back office
      </Link>
      <nav className="flex-1 space-y-1 overflow-y-auto px-3 py-4" aria-label="Admin navigation" data-testid={`${prefix}-nav`}>
        {ADMIN_NAV.filter((item) => hasPermission(item.permission)).map(({ to, label, icon: Icon, end }) => (
          <NavLink
            key={to}
            to={to}
            end={end}
            onClick={onNavigate}
            className={({ isActive }) =>
              cn(
                "flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium transition-colors",
                isActive ? "bg-admin-accent text-white shadow-sm" : "text-emerald-100/80 hover:bg-admin-sidebar-hover hover:text-white",
              )
            }
            data-testid={`${prefix}-nav-${label.toLowerCase().replace(/\s+/g, "-")}`}
          >
            <Icon className="size-4.5" aria-hidden />
            {label}
          </NavLink>
        ))}
      </nav>
      <div className="space-y-1 border-t border-white/10 px-3 py-4">
        <Link
          to="/"
          onClick={onNavigate}
          className="flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium text-emerald-100/80 hover:bg-admin-sidebar-hover hover:text-white"
          data-testid={`${prefix}-back-to-store`}
        >
          <Store className="size-4.5" aria-hidden /> Back to store
        </Link>
        <button
          type="button"
          onClick={handleLogout}
          className="flex w-full cursor-pointer items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium text-emerald-100/80 hover:bg-admin-sidebar-hover hover:text-white"
          data-testid={`${prefix}-logout`}
        >
          <LogOut className="size-4.5" aria-hidden /> Log out
        </button>
      </div>
    </div>
  );
}

export function AdminLayout() {
  const { user } = useAuth();
  const [open, setOpen] = useState(false);
  const location = useLocation();
  const current = ADMIN_NAV.find((item) => (item.end ? location.pathname === item.to : location.pathname.startsWith(item.to)));

  return (
    <div className="flex min-h-screen flex-col bg-slate-50" data-testid="admin-layout">
      <EnvironmentBar />
      <div className="flex flex-1">
        {/* The aside stretches to the page height (so its colour never ends); the inner panel sticks. */}
        <aside className="hidden w-64 shrink-0 bg-admin-sidebar lg:block" data-testid="admin-sidebar">
          <div className="sticky top-0 h-screen">
            <Sidebar />
          </div>
        </aside>

        {open && (
          <div className="fixed inset-0 z-50 lg:hidden" role="dialog" aria-modal="true" aria-label="Admin navigation">
            <button type="button" className="absolute inset-0 bg-slate-950/50" onClick={() => setOpen(false)} aria-label="Close menu" />
            <div className="relative h-full w-72 max-w-[85vw]">
              <Sidebar onNavigate={() => setOpen(false)} prefix="admin-drawer" />
              <button
                type="button"
                onClick={() => setOpen(false)}
                className="absolute top-4 right-3 rounded-md p-1.5 text-emerald-100 hover:bg-white/10"
                aria-label="Close menu"
                data-testid="admin-menu-close"
              >
                <X className="size-5" />
              </button>
            </div>
          </div>
        )}

        <div className="flex min-w-0 flex-1 flex-col">
          <header className="sticky top-0 z-30 flex h-16 items-center gap-3 border-b border-border bg-card/95 px-4 backdrop-blur sm:px-6" data-testid="admin-header">
            <button
              type="button"
              className="rounded-md p-2 hover:bg-muted lg:hidden"
              onClick={() => setOpen(true)}
              aria-label="Open menu"
              data-testid="admin-menu-open"
            >
              <Menu className="size-5" />
            </button>
            <p className="font-semibold" data-testid="admin-section-title">{current?.label ?? "Back office"}</p>
            <div className="ml-auto flex items-center gap-3">
              <div className="hidden text-right sm:block">
                <p className="text-sm font-medium" data-testid="admin-user-name">{user?.full_name}</p>
                <p className="text-xs text-muted-foreground">{user?.roles.join(", ")}</p>
              </div>
              <span className="flex size-9 items-center justify-center rounded-full bg-emerald-100 text-sm font-semibold text-emerald-800">
                {user?.first_name.charAt(0)}
                {user?.last_name.charAt(0)}
              </span>
            </div>
          </header>
          <main className="flex-1 p-4 sm:p-6 lg:p-8" data-testid="admin-content">
            <Outlet />
          </main>
        </div>
      </div>
    </div>
  );
}
