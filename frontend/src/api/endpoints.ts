import { apiRequest } from "./client";
import type {
  AppSetting,
  BehaviourEvent,
  BehaviourOverview,
  BehaviourProfile,
  ChaosConfig,
  PersonaConfig,
  SlowConfig,
  AddressInput,
  Address,
  AdminOrderDetail,
  AdminOrderSummary,
  AdminPayment,
  AdminProduct,
  AdminReview,
  AdminUser,
  AdminUserCreate,
  AdminUserUpdate,
  AuditLog,
  Cart,
  CategoryNode,
  CategoryWrite,
  CheckoutRequest,
  DashboardStats,
  DemoAccountsResponse,
  InventoryItem,
  Notification,
  OrderDetail,
  OrderStatus,
  OrderSummary,
  Page,
  ProductDetail,
  ProductFacets,
  ProductQuery,
  ProductSummary,
  ProductWrite,
  ProfileUpdate,
  PublicConfig,
  RatingSummary,
  ReadinessResponse,
  RegisterPayload,
  ReturnInput,
  ReturnRequest,
  ReturnStatus,
  Review,
  ReviewEligibility,
  ReviewInput,
  ReviewStatus,
  Role,
  SqlExecuteRequest,
  SqlExecuteResult,
  SqlExercise,
  SqlExerciseCheck,
  SqlHistoryEntry,
  SqlPracticeStatus,
  SqlSchema,
  TokenResponse,
  UserProfile,
} from "./types";

type QueryValue = string | number | boolean | null | undefined | (string | number)[];

/** Builds "?a=1&b=2" from an object, skipping empty values and repeating array values. */
export function queryString(params: object): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params as Record<string, QueryValue>)) {
    if (value === undefined || value === null || value === "") continue;
    if (Array.isArray(value)) value.forEach((v) => search.append(key, String(v)));
    else search.set(key, String(value));
  }
  const text = search.toString();
  return text ? `?${text}` : "";
}

export const authApi = {
  login: (username: string, password: string) =>
    apiRequest<TokenResponse>("/auth/login", { method: "POST", body: { username, password }, auth: false }),
  register: (payload: RegisterPayload) =>
    apiRequest<UserProfile>("/auth/register", { method: "POST", body: payload, auth: false }),
  logout: (refreshToken: string) =>
    apiRequest<void>("/auth/logout", { method: "POST", body: { refresh_token: refreshToken }, auth: false }),
  me: () => apiRequest<UserProfile>("/auth/me"),
  demoAccounts: () => apiRequest<DemoAccountsResponse>("/auth/demo-accounts", { auth: false }),
};

export const systemApi = {
  publicConfig: () => apiRequest<PublicConfig>("/config/public", { auth: false }),
  readiness: () => apiRequest<ReadinessResponse>("/health/ready", { auth: false }),
};

export const catalogApi = {
  categories: () => apiRequest<CategoryNode[]>("/categories", { auth: false }),
  // Sent with the token when signed in: persona behaviours (problem_user, performance_glitch_user)
  // depend on who is browsing. Public endpoints ignore an invalid token instead of answering 401.
  products: (query: ProductQuery) => apiRequest<Page<ProductSummary>>(`/products${queryString(query)}`),
  facets: () => apiRequest<ProductFacets>("/products/facets", { auth: false }),
  product: (id: number) => apiRequest<ProductDetail>(`/products/${id}`),
  reviews: (id: number, page = 1, sort = "newest") =>
    apiRequest<Page<Review>>(`/products/${id}/reviews${queryString({ page, sort, page_size: 5 })}`, { auth: false }),
  rating: (id: number) => apiRequest<RatingSummary>(`/products/${id}/rating`, { auth: false }),
  eligibility: (id: number) => apiRequest<ReviewEligibility>(`/products/${id}/reviews/eligibility`),
  createReview: (id: number, review: ReviewInput) =>
    apiRequest<Review>(`/products/${id}/reviews`, { method: "POST", body: review }),
  updateReview: (reviewId: number, review: Partial<ReviewInput>) =>
    apiRequest<Review>(`/reviews/${reviewId}`, { method: "PATCH", body: review }),
  deleteReview: (reviewId: number) => apiRequest<void>(`/reviews/${reviewId}`, { method: "DELETE" }),
};

export const cartApi = {
  get: () => apiRequest<Cart>("/cart"),
  add: (productId: number, quantity: number) =>
    apiRequest<Cart>("/cart/items", { method: "POST", body: { product_id: productId, quantity } }),
  update: (itemId: number, quantity: number) =>
    apiRequest<Cart>(`/cart/items/${itemId}`, { method: "PATCH", body: { quantity } }),
  remove: (itemId: number) => apiRequest<Cart>(`/cart/items/${itemId}`, { method: "DELETE" }),
  clear: () => apiRequest<Cart>("/cart", { method: "DELETE" }),
};

export const orderApi = {
  checkout: (request: CheckoutRequest, idempotencyKey: string) =>
    apiRequest<OrderDetail>("/checkout", {
      method: "POST",
      body: request,
      headers: { "Idempotency-Key": idempotencyKey },
    }),
  list: (page = 1, status?: OrderStatus) =>
    apiRequest<Page<OrderSummary>>(`/orders${queryString({ page, status })}`),
  get: (id: number) => apiRequest<OrderDetail>(`/orders/${id}`),
  cancel: (id: number, reason: string) =>
    apiRequest<OrderDetail>(`/orders/${id}/cancel`, { method: "POST", body: { reason } }),
  requestReturn: (orderId: number, input: ReturnInput) =>
    apiRequest<ReturnRequest>(`/orders/${orderId}/returns`, { method: "POST", body: input }),
  returns: (page = 1) => apiRequest<Page<ReturnRequest>>(`/returns${queryString({ page })}`),
};

export const accountApi = {
  updateProfile: (data: ProfileUpdate) => apiRequest<UserProfile>("/users/me", { method: "PATCH", body: data }),
  changePassword: (currentPassword: string, newPassword: string) =>
    apiRequest<void>("/users/me/password", {
      method: "PUT",
      body: { current_password: currentPassword, new_password: newPassword },
    }),
  addresses: () => apiRequest<Address[]>("/addresses"),
  createAddress: (data: AddressInput) => apiRequest<Address>("/addresses", { method: "POST", body: data }),
  updateAddress: (id: number, data: Partial<AddressInput>) =>
    apiRequest<Address>(`/addresses/${id}`, { method: "PATCH", body: data }),
  deleteAddress: (id: number) => apiRequest<void>(`/addresses/${id}`, { method: "DELETE" }),
  setDefaultAddress: (id: number) => apiRequest<Address>(`/addresses/${id}/default`, { method: "POST" }),
  notifications: (page = 1, unreadOnly = false) =>
    apiRequest<Page<Notification>>(`/notifications${queryString({ page, unread_only: unreadOnly || undefined })}`),
  unreadCount: () => apiRequest<{ unread: number }>("/notifications/unread-count"),
  markRead: (id: number) => apiRequest<Notification>(`/notifications/${id}/read`, { method: "POST" }),
  markAllRead: () => apiRequest<{ updated: number }>("/notifications/read-all", { method: "POST" }),
  deleteNotification: (id: number) => apiRequest<void>(`/notifications/${id}`, { method: "DELETE" }),
};

export interface AdminListQuery {
  page?: number;
  page_size?: number;
  q?: string;
  status?: string;
  [key: string]: QueryValue;
}

export const adminApi = {
  dashboard: () => apiRequest<DashboardStats>("/admin/dashboard"),

  users: (query: AdminListQuery) => apiRequest<Page<AdminUser>>(`/admin/users${queryString(query)}`),
  createUser: (data: AdminUserCreate) => apiRequest<AdminUser>("/admin/users", { method: "POST", body: data }),
  updateUser: (id: number, data: AdminUserUpdate) =>
    apiRequest<AdminUser>(`/admin/users/${id}`, { method: "PATCH", body: data }),
  deleteUser: (id: number) => apiRequest<void>(`/admin/users/${id}`, { method: "DELETE" }),
  roles: () => apiRequest<Role[]>("/admin/roles"),

  products: (query: AdminListQuery) => apiRequest<Page<AdminProduct>>(`/admin/products${queryString(query)}`),
  createProduct: (data: ProductWrite) => apiRequest<AdminProduct>("/admin/products", { method: "POST", body: data }),
  updateProduct: (id: number, data: Partial<ProductWrite>) =>
    apiRequest<AdminProduct>(`/admin/products/${id}`, { method: "PATCH", body: data }),
  deleteProduct: (id: number) => apiRequest<void>(`/admin/products/${id}`, { method: "DELETE" }),

  categories: () => apiRequest<CategoryNode[]>("/admin/categories"),
  createCategory: (data: CategoryWrite) =>
    apiRequest<CategoryNode>("/admin/categories", { method: "POST", body: data }),
  updateCategory: (id: number, data: CategoryWrite) =>
    apiRequest<CategoryNode>(`/admin/categories/${id}`, { method: "PUT", body: data }),
  deleteCategory: (id: number) => apiRequest<void>(`/admin/categories/${id}`, { method: "DELETE" }),

  inventory: (query: AdminListQuery) => apiRequest<Page<InventoryItem>>(`/admin/inventory${queryString(query)}`),
  updateInventory: (
    productId: number,
    data: { quantity_available?: number; low_stock_threshold?: number; warehouse_location?: string | null; version: number },
  ) => apiRequest<InventoryItem>(`/admin/inventory/${productId}`, { method: "PATCH", body: data }),
  adjustInventory: (productId: number, delta: number, reason: string) =>
    apiRequest<InventoryItem>(`/admin/inventory/${productId}/adjust`, { method: "POST", body: { delta, reason } }),

  orders: (query: AdminListQuery) => apiRequest<Page<AdminOrderSummary>>(`/admin/orders${queryString(query)}`),
  order: (id: number) => apiRequest<AdminOrderDetail>(`/admin/orders/${id}`),
  updateOrderStatus: (id: number, status: OrderStatus, note?: string) =>
    apiRequest<AdminOrderDetail>(`/admin/orders/${id}/status`, { method: "PATCH", body: { status, note } }),

  returns: (query: AdminListQuery) => apiRequest<Page<ReturnRequest>>(`/admin/returns${queryString(query)}`),
  updateReturn: (id: number, status: ReturnStatus, note?: string) =>
    apiRequest<ReturnRequest>(`/admin/returns/${id}`, { method: "PATCH", body: { status, note } }),

  reviews: (query: AdminListQuery) => apiRequest<Page<AdminReview>>(`/admin/reviews${queryString(query)}`),
  moderateReview: (id: number, status: ReviewStatus) =>
    apiRequest<AdminReview>(`/admin/reviews/${id}`, { method: "PATCH", body: { status } }),
  deleteReview: (id: number) => apiRequest<void>(`/admin/reviews/${id}`, { method: "DELETE" }),

  payments: (query: AdminListQuery) => apiRequest<Page<AdminPayment>>(`/admin/payments${queryString(query)}`),
  auditLogs: (query: AdminListQuery) => apiRequest<Page<AuditLog>>(`/admin/audit-logs${queryString(query)}`),
  auditActions: () => apiRequest<string[]>("/admin/audit-logs/actions"),

  settings: (category?: string) => apiRequest<AppSetting[]>(`/admin/settings${queryString({ category })}`),
  updateSetting: (key: string, value: unknown) =>
    apiRequest<AppSetting>(`/admin/settings/${encodeURIComponent(key)}`, { method: "PUT", body: { value } }),
  resetSetting: (key: string) =>
    apiRequest<AppSetting>(`/admin/settings/${encodeURIComponent(key)}`, { method: "DELETE" }),
};

export const behaviourApi = {
  overview: () => apiRequest<BehaviourOverview>("/admin/behaviour"),
  applyProfile: (name: BehaviourProfile, options?: { delay_ms?: number; failure_rate?: number }) =>
    apiRequest<BehaviourOverview>(`/admin/behaviour/profiles/${name}`, { method: "POST", body: options ?? {} }),
  updateSlow: (config: SlowConfig) => apiRequest<BehaviourOverview>("/admin/behaviour/slow", { method: "PUT", body: config }),
  updateChaos: (config: ChaosConfig) =>
    apiRequest<BehaviourOverview>("/admin/behaviour/chaos", { method: "PUT", body: config }),
  updateBroken: (defects: string[]) =>
    apiRequest<BehaviourOverview>("/admin/behaviour/broken", { method: "PUT", body: { defects } }),
  updatePersonas: (config: PersonaConfig) =>
    apiRequest<BehaviourOverview>("/admin/behaviour/personas", { method: "PUT", body: config }),
  events: (limit = 50) => apiRequest<BehaviourEvent[]>(`/admin/behaviour/events${queryString({ limit })}`),
  clearEvents: () => apiRequest<void>("/admin/behaviour/events", { method: "DELETE" }),
  resetDatabase: () =>
    apiRequest<{ message: string; counts: Record<string, number> }>("/admin/behaviour/reset-database", {
      method: "POST",
      body: { confirm: "RESET" },
    }),
};

export const sqlApi = {
  status: () => apiRequest<SqlPracticeStatus>("/sql-practice/status"),
  execute: (request: SqlExecuteRequest) =>
    apiRequest<SqlExecuteResult>("/sql-practice/execute", { method: "POST", body: request }),
  schema: () => apiRequest<SqlSchema>("/sql-practice/schema"),
  history: (query: { page?: number; page_size?: number; status?: string }) =>
    apiRequest<Page<SqlHistoryEntry>>(`/sql-practice/history${queryString(query)}`),
  deleteHistoryEntry: (id: number) => apiRequest<void>(`/sql-practice/history/${id}`, { method: "DELETE" }),
  clearHistory: () => apiRequest<{ deleted: number }>("/sql-practice/history", { method: "DELETE" }),
  exercises: () => apiRequest<SqlExercise[]>("/sql-practice/exercises"),
  checkExercise: (slug: string, sql: string) =>
    apiRequest<SqlExerciseCheck>(`/sql-practice/exercises/${slug}/check`, { method: "POST", body: { sql } }),
};
