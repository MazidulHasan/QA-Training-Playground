import { lazy, Suspense, type ComponentType, type ReactNode } from "react";
import { createBrowserRouter, RouterProvider } from "react-router";

import { RequireAuth } from "@/auth/RequireAuth";
import { RequirePermission } from "@/auth/RequirePermission";
import { AppLayout } from "@/components/layout/AppLayout";
import { PageLoader } from "@/components/ui/spinner";
import { HomePage } from "@/pages/HomePage";
import { LoginPage } from "@/pages/LoginPage";
import { NotFoundPage } from "@/pages/NotFoundPage";
import { ProductsPage } from "@/pages/ProductsPage";
import { RegisterPage } from "@/pages/RegisterPage";

/** Lazy-loads a named export so each area becomes its own chunk. */
function page<K extends string>(loader: () => Promise<Record<K, ComponentType>>, name: K) {
  const Component: ComponentType = lazy(() => loader().then((module) => ({ default: module[name] as ComponentType })));
  return (
    <Suspense fallback={<PageLoader />}>
      <Component />
    </Suspense>
  );
}

const shopper = (children: ReactNode) => <RequirePermission permission="cart:manage">{children}</RequirePermission>;
const admin = (permission: string, children: ReactNode) => (
  <RequirePermission permission={permission}>{children}</RequirePermission>
);

const router = createBrowserRouter([
  {
    element: <AppLayout />,
    children: [
      { path: "/", element: <HomePage /> },
      { path: "/login", element: <LoginPage /> },
      { path: "/register", element: <RegisterPage /> },
      { path: "/products", element: <ProductsPage /> },
      { path: "/products/:productId", element: page(() => import("@/pages/ProductDetailPage"), "ProductDetailPage") },
      { path: "/status", element: page(() => import("@/pages/StatusPage"), "StatusPage") },
      { path: "/lab", element: page(() => import("@/pages/LabPage"), "LabPage") },
      { path: "/cart", element: shopper(page(() => import("@/pages/CartPage"), "CartPage")) },
      {
        path: "/checkout",
        element: (
          <RequirePermission permission="orders:place">
            {page(() => import("@/pages/CheckoutPage"), "CheckoutPage")}
          </RequirePermission>
        ),
      },
      { path: "/orders", element: <RequireAuth>{page(() => import("@/pages/OrdersPage"), "OrdersPage")}</RequireAuth> },
      {
        path: "/orders/:orderId",
        element: <RequireAuth>{page(() => import("@/pages/OrderDetailPage"), "OrderDetailPage")}</RequireAuth>,
      },
      { path: "/returns", element: <RequireAuth>{page(() => import("@/pages/ReturnsPage"), "ReturnsPage")}</RequireAuth> },
      {
        path: "/notifications",
        element: <RequireAuth>{page(() => import("@/pages/NotificationsPage"), "NotificationsPage")}</RequireAuth>,
      },
      { path: "/account", element: <RequireAuth>{page(() => import("@/pages/AccountPage"), "AccountPage")}</RequireAuth> },
      { path: "*", element: <NotFoundPage /> },
    ],
  },
  {
    element: <AppLayout workspace />,
    children: [
      {
        path: "/sql",
        element: (
          <RequirePermission permission="sql_practice:use">
            {page(() => import("@/pages/SqlPracticePage"), "SqlPracticePage")}
          </RequirePermission>
        ),
      },
    ],
  },
  {
    path: "/admin",
    element: admin("admin:access", page(() => import("@/components/admin/AdminLayout"), "AdminLayout")),
    children: [
      { index: true, element: page(() => import("@/pages/admin/DashboardPage"), "DashboardPage") },
      { path: "products", element: page(() => import("@/pages/admin/ProductsAdminPage"), "ProductsAdminPage") },
      { path: "categories", element: page(() => import("@/pages/admin/CategoriesAdminPage"), "CategoriesAdminPage") },
      {
        path: "inventory",
        element: admin("inventory:read", page(() => import("@/pages/admin/InventoryAdminPage"), "InventoryAdminPage")),
      },
      {
        path: "orders",
        element: admin("orders:read_all", page(() => import("@/pages/admin/OrdersAdminPage"), "OrdersAdminPage")),
      },
      {
        path: "orders/:orderId",
        element: admin("orders:read_all", page(() => import("@/pages/admin/OrdersAdminPage"), "OrderAdminDetailPage")),
      },
      {
        path: "returns",
        element: admin("returns:manage", page(() => import("@/pages/admin/ReturnsAdminPage"), "ReturnsAdminPage")),
      },
      { path: "users", element: admin("users:read", page(() => import("@/pages/admin/UsersAdminPage"), "UsersAdminPage")) },
      {
        path: "reviews",
        element: admin("reviews:moderate", page(() => import("@/pages/admin/ReviewsAdminPage"), "ReviewsAdminPage")),
      },
      {
        path: "payments",
        element: admin("payments:read", page(() => import("@/pages/admin/PaymentsAdminPage"), "PaymentsAdminPage")),
      },
      {
        path: "audit-logs",
        element: admin("audit_logs:read", page(() => import("@/pages/admin/AuditLogsAdminPage"), "AuditLogsAdminPage")),
      },
      {
        path: "behaviour",
        element: admin("settings:read", page(() => import("@/pages/admin/BehaviourAdminPage"), "BehaviourAdminPage")),
      },
      {
        path: "settings",
        element: admin("settings:read", page(() => import("@/pages/admin/SettingsAdminPage"), "SettingsAdminPage")),
      },
      { path: "*", element: <NotFoundPage /> },
    ],
  },
]);

export function App() {
  return <RouterProvider router={router} />;
}
