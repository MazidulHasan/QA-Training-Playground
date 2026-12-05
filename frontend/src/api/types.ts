/** Types mirroring the backend's Pydantic schemas (see /openapi.json). */

export interface ApiErrorDetail {
  field: string | null;
  location?: string | null;
  message: string;
  type?: string | null;
  // SQL Practice database errors add PostgreSQL diagnostics.
  sqlstate?: string;
  detail?: string;
  hint?: string;
  position?: number;
  constraint?: string;
  table?: string;
  column?: string;
  duration_ms?: number;
}

export interface ApiErrorBody {
  error: {
    code: string;
    message: string;
    details: ApiErrorDetail[];
    request_id: string | null;
  };
}

export interface UserProfile {
  id: number;
  username: string;
  email: string;
  first_name: string;
  last_name: string;
  full_name: string;
  phone: string | null;
  persona: string | null;
  roles: string[];
  permissions: string[];
  is_active: boolean;
  created_at: string;
  last_login_at: string | null;
}

export interface TokenResponse {
  access_token: string;
  refresh_token: string;
  token_type: "bearer";
  expires_in: number;
  user: UserProfile;
}

export interface RegisterPayload {
  username: string;
  email: string;
  password: string;
  first_name: string;
  last_name: string;
  phone?: string | null;
}

export interface DemoAccount {
  username: string;
  password: string;
  role: string;
  description: string;
}

export interface DemoAccountsResponse {
  enabled: boolean;
  accounts: DemoAccount[];
}

export interface PublicConfig {
  app_name: string;
  version: string;
  environment: string;
  show_demo_credentials: boolean;
  settings: Record<string, unknown>;
  behaviour: PublicBehaviour;
}

export type BehaviourMode = "normal" | "slow" | "unstable" | "broken" | "clean" | "custom";

export interface PublicBehaviour {
  mode: BehaviourMode;
  ui_defects: string[];
  personas_enabled: boolean;
}

export interface ReadinessResponse {
  status: "ok" | "unavailable";
  database: string;
  schema_revision: string | null;
  expected_revision: string | null;
  migrations_current: boolean;
}

// ---------------------------------------------------------------------------------------------
// Phase 2: catalogue, cart, orders, account and back office
// ---------------------------------------------------------------------------------------------

export interface Page<T> {
  items: T[];
  total: number;
  page: number;
  page_size: number;
  pages: number;
}

export type StockStatus = "in_stock" | "low_stock" | "out_of_stock";
export type ProductSort = "featured" | "newest" | "price_asc" | "price_desc" | "name_asc" | "name_desc" | "rating_desc";
export type OrderStatus =
  | "pending"
  | "payment_failed"
  | "confirmed"
  | "processing"
  | "shipped"
  | "delivered"
  | "cancelled"
  | "refunded";
export type PaymentStatus = "pending" | "authorized" | "captured" | "failed" | "refunded";
export type PaymentMethod = "card" | "paypal" | "cash_on_delivery";
export type ReturnReason = "damaged" | "wrong_item" | "not_as_described" | "no_longer_needed" | "other";
export type ReturnStatus = "requested" | "approved" | "rejected" | "received" | "refunded";
export type ReviewStatus = "published" | "pending" | "rejected";

export interface CategoryRef {
  id: number;
  name: string;
  slug: string;
  /** Set for sub-categories. */
  parent_id: number | null;
}

export interface CategoryNode extends CategoryRef {
  description: string | null;
  display_order: number;
  is_active: boolean;
  product_count: number;
  children: CategoryNode[];
}

export interface ProductSummary {
  id: number;
  sku: string;
  name: string;
  slug: string;
  brand: string | null;
  price: number;
  compare_at_price: number | null;
  discount_percent: number | null;
  image_url: string | null;
  is_active: boolean;
  is_featured: boolean;
  rating_average: number | null;
  rating_count: number;
  stock_status: StockStatus;
  quantity_available: number;
  categories: CategoryRef[];
}

export interface ProductDetail extends ProductSummary {
  description: string;
  max_order_quantity: number;
  created_at: string;
  updated_at: string;
}

export interface ProductFacets {
  brands: string[];
  min_price: number;
  max_price: number;
}

export interface ProductQuery {
  q?: string;
  category?: string;
  brand?: string[];
  min_price?: number;
  max_price?: number;
  in_stock?: boolean;
  min_rating?: number;
  featured?: boolean;
  sort?: ProductSort;
  page?: number;
  page_size?: number;
}

export interface Review {
  id: number;
  product_id: number;
  rating: number;
  title: string;
  body: string;
  status: ReviewStatus;
  is_verified_purchase: boolean;
  author: { display_name: string };
  created_at: string;
  updated_at: string;
}

export interface RatingSummary {
  average: number | null;
  count: number;
  distribution: Record<string, number>;
}

export interface ReviewEligibility {
  eligible: boolean;
  reason: string | null;
  existing_review_id: number | null;
}

export interface ReviewInput {
  rating: number;
  title: string;
  body: string;
}

export interface Totals {
  subtotal: number;
  discount_total: number;
  shipping_total: number;
  tax_total: number;
  grand_total: number;
}

export interface CartLine {
  id: number;
  product: {
    id: number;
    sku: string;
    name: string;
    slug: string;
    image_url: string | null;
    price: number;
    is_active: boolean;
    quantity_available: number;
  };
  quantity: number;
  unit_price: number;
  line_total: number;
  is_available: boolean;
  issue: string | null;
}

export interface Cart {
  id: number | null;
  items: CartLine[];
  item_count: number;
  totals: Totals;
  can_checkout: boolean;
  currency: string;
}

export interface AddressInput {
  label: string;
  full_name: string;
  line1: string;
  line2?: string | null;
  city: string;
  state?: string | null;
  postal_code: string;
  country: string;
  phone?: string | null;
  delivery_instructions?: string | null;
  is_default?: boolean;
}

export interface Address extends Required<Omit<AddressInput, "is_default">> {
  id: number;
  is_default: boolean;
  created_at: string;
  updated_at: string;
}

export interface CardDetails {
  number: string;
  holder_name: string;
  expiry_month: number;
  expiry_year: number;
  cvc: string;
}

export type PaymentInput =
  | { method: "card"; card: CardDetails }
  | { method: "paypal"; paypal_email: string }
  | { method: "cash_on_delivery" };

export interface CheckoutRequest {
  shipping_address_id?: number;
  shipping_address?: AddressInput;
  payment: PaymentInput;
  notes?: string | null;
}

export interface ShippingAddress {
  full_name: string;
  line1: string;
  line2: string | null;
  city: string;
  state: string | null;
  postal_code: string;
  country: string;
  phone: string | null;
}

export interface OrderItem {
  id: number;
  product_id: number;
  sku: string;
  product_name: string;
  unit_price: number;
  quantity: number;
  line_total: number;
  returned_quantity: number;
  returnable_quantity: number;
}

export interface Payment {
  id: number;
  amount: number;
  currency: string;
  method: PaymentMethod;
  status: PaymentStatus;
  provider_reference: string | null;
  card_brand: string | null;
  card_last4: string | null;
  failure_reason: string | null;
  processed_at: string | null;
  created_at: string;
}

export interface OrderSummary {
  id: number;
  order_number: string;
  status: OrderStatus;
  placed_at: string;
  item_count: number;
  grand_total: number;
  currency: string;
}

export interface OrderDetail extends OrderSummary, Totals {
  shipping_address: ShippingAddress;
  notes: string | null;
  items: OrderItem[];
  payments: Payment[];
  shipped_at: string | null;
  delivered_at: string | null;
  cancelled_at: string | null;
  cancel_reason: string | null;
  can_cancel: boolean;
  can_return: boolean;
  return_deadline: string | null;
}

export interface ReturnRequest {
  id: number;
  return_number: string;
  order_id: number;
  order_number: string;
  order_item_id: number;
  product_name: string;
  sku: string;
  quantity: number;
  reason: ReturnReason;
  comment: string | null;
  status: ReturnStatus;
  resolution_note: string | null;
  refund_amount: number | null;
  created_at: string;
  resolved_at: string | null;
}

export interface ReturnInput {
  order_item_id: number;
  quantity: number;
  reason: ReturnReason;
  comment?: string | null;
}

export interface Notification {
  id: number;
  type: string;
  title: string;
  message: string;
  link: string | null;
  is_read: boolean;
  read_at: string | null;
  created_at: string;
}

export interface ProfileUpdate {
  first_name?: string;
  last_name?: string;
  phone?: string | null;
}

// --- Back office -------------------------------------------------------------------------------

export interface CustomerRef {
  id: number;
  username: string;
  full_name: string;
  email: string;
}

export interface AdminOrderSummary extends OrderSummary {
  customer: CustomerRef;
}

export interface AdminOrderDetail extends OrderDetail {
  customer: CustomerRef;
  allowed_transitions: OrderStatus[];
  returns: ReturnRequest[];
}

export interface AdminProduct {
  id: number;
  sku: string;
  name: string;
  slug: string;
  description: string;
  brand: string | null;
  price: number;
  compare_at_price: number | null;
  image_url: string | null;
  is_active: boolean;
  is_featured: boolean;
  category_ids: number[];
  category_names: string[];
  quantity_available: number;
  low_stock_threshold: number;
  stock_status: StockStatus;
  rating_average: number | null;
  rating_count: number;
  created_at: string;
  updated_at: string;
}

export interface ProductWrite {
  sku: string;
  name: string;
  description: string;
  brand?: string | null;
  price: number;
  compare_at_price?: number | null;
  image_url?: string | null;
  is_active?: boolean;
  is_featured?: boolean;
  category_ids: number[];
  quantity_available?: number;
  low_stock_threshold?: number;
}

export interface CategoryWrite {
  name: string;
  slug?: string | null;
  description?: string | null;
  parent_id?: number | null;
  display_order?: number;
  is_active?: boolean;
}

export interface InventoryItem {
  product_id: number;
  sku: string;
  product_name: string;
  is_active: boolean;
  quantity_available: number;
  low_stock_threshold: number;
  warehouse_location: string | null;
  stock_status: StockStatus;
  version: number;
  updated_at: string;
}

export interface AdminUser {
  id: number;
  username: string;
  email: string;
  first_name: string;
  last_name: string;
  full_name: string;
  phone: string | null;
  persona: string | null;
  roles: string[];
  is_active: boolean;
  is_locked: boolean;
  locked_reason: string | null;
  last_login_at: string | null;
  created_at: string;
  order_count: number;
}

export interface AdminUserCreate {
  username: string;
  email: string;
  password: string;
  first_name: string;
  last_name: string;
  phone?: string | null;
  roles: string[];
}

export interface AdminUserUpdate {
  email?: string;
  first_name?: string;
  last_name?: string;
  phone?: string | null;
  roles?: string[];
  is_active?: boolean;
  is_locked?: boolean;
  locked_reason?: string | null;
}

export interface Role {
  id: number;
  name: string;
  description: string;
  permissions: string[];
}

export interface AdminReview extends Review {
  product_name: string;
  username: string;
}

export interface AdminPayment extends Payment {
  order_id: number;
  order_number: string;
  username: string;
}

export interface AuditLog {
  id: number;
  actor_user_id: number | null;
  actor_username: string | null;
  action: string;
  entity_type: string | null;
  entity_id: string | null;
  details: Record<string, unknown>;
  ip_address: string | null;
  request_id: string | null;
  created_at: string;
}

export interface DashboardStats {
  total_revenue: number;
  orders_total: number;
  orders_last_30_days: number;
  average_order_value: number;
  customers_total: number;
  new_customers_last_30_days: number;
  products_active: number;
  low_stock_products: number;
  out_of_stock_products: number;
  pending_returns: number;
  pending_reviews: number;
  orders_by_status: Record<string, number>;
  sales_by_month: { period: string; revenue: number; orders: number }[];
  top_products: { product_id: number; sku: string; name: string; units_sold: number; revenue: number }[];
  recent_orders: AdminOrderSummary[];
}

// --- Settings and feature flags -------------------------------------------------------------
export interface AppSetting {
  key: string;
  value: unknown;
  default: unknown;
  category: string;
  description: string;
  is_public: boolean;
  editable: boolean;
  is_default: boolean;
  updated_at: string | null;
  updated_by: string | null;
}

// --- Behaviour Controller -------------------------------------------------------------------
export type BehaviourProfile = "normal" | "slow" | "unstable" | "broken" | "clean";

export interface SlowConfig {
  global_delay_ms: number;
  api_delay_ms: number;
  db_delay_ms: number;
  endpoint_delays: Record<string, number>;
}

export interface ChaosConfig {
  failure_rate: number;
  timeout_rate: number;
  timeout_ms: number;
  endpoint_failures: Record<string, number>;
  fail_after_processing: boolean;
  seed: number | null;
}

export interface PersonaConfig {
  enabled: boolean;
  performance_glitch_delay_ms: number;
}

export interface DefectInfo {
  key: string;
  layer: "api" | "ui";
  title: string;
  symptom: string;
}

export interface PersonaBehaviourInfo {
  persona: string;
  layer: string;
  summary: string;
}

export interface BehaviourOverview {
  mode: BehaviourMode;
  profiles: BehaviourProfile[];
  slow: SlowConfig;
  chaos: ChaosConfig;
  broken: { defects: string[] };
  personas: PersonaConfig;
  defects_catalog: DefectInfo[];
  persona_behaviours: PersonaBehaviourInfo[];
  database_reset_allowed: boolean;
}

export interface BehaviourEvent {
  at: string;
  kind: "slow" | "chaos" | "defect" | "persona";
  label: string;
  request_id: string | null;
  method: string | null;
  path: string | null;
  details: Record<string, unknown>;
}

// --- Payments ---------------------------------------------------------------------------------
export interface PaymentWithOrder extends Payment {
  order_id: number;
  order_number: string;
}

// --- SQL Practice -----------------------------------------------------------------------------
export interface SqlPracticeStatus {
  enabled: boolean;
  read_only: boolean;
  max_rows: number;
  timeout_ms: number;
  max_sql_length: number;
  database_role: string;
  allowed_statements: string[];
}

export type SqlMode = "commit" | "rollback";

export interface SqlExecuteRequest {
  sql: string;
  mode?: SqlMode;
  confirm_full_table_write?: boolean;
}

export type SqlValue = string | number | boolean | null | Record<string, unknown> | unknown[];

export interface SqlExecuteResult {
  status: "success";
  statement_type: string;
  is_write: boolean;
  columns: { name: string; type: string }[];
  rows: SqlValue[][];
  row_count: number;
  truncated: boolean;
  rows_affected: number | null;
  committed: boolean;
  mode: SqlMode;
  duration_ms: number;
  message: string;
  history_id: number;
}

export interface SqlHistoryEntry {
  id: number;
  sql: string;
  statement_type: string | null;
  status: "success" | "error" | "rejected";
  rows_returned: number | null;
  rows_affected: number | null;
  duration_ms: number | null;
  committed: boolean;
  error_code: string | null;
  error_message: string | null;
  created_at: string;
}

export interface SqlColumnInfo {
  name: string;
  data_type: string;
  nullable: boolean;
  default: string | null;
  comment: string | null;
  is_primary_key: boolean;
  references: { table: string; column: string } | null;
}

export interface SqlForeignKey {
  name: string;
  table: string;
  columns: string[];
  references_table: string;
  references_columns: string[];
  on_delete: string;
}

export interface SqlTableInfo {
  name: string;
  comment: string | null;
  row_count: number;
  privileges: string[];
  read_only: boolean;
  columns: SqlColumnInfo[];
  primary_key: string[];
  foreign_keys: SqlForeignKey[];
  referenced_by: { name: string; table: string; columns: string[] }[];
  unique_constraints: { name: string; columns: string[] }[];
  check_constraints: { name: string; definition: string }[];
  indexes: { name: string; is_unique: boolean; is_primary: boolean; definition: string }[];
}

export interface SqlSchema {
  tables: SqlTableInfo[];
  relationships: SqlForeignKey[];
}

export interface SqlExercise {
  slug: string;
  title: string;
  topic: string;
  difficulty: "beginner" | "intermediate" | "advanced";
  description: string;
  hint: string;
  solution: string;
  check: "result" | "change";
  ordered: boolean;
}

export interface SqlExerciseCheck {
  slug: string;
  passed: boolean;
  message: string;
  expected_rows: number | null;
  actual_rows: number | null;
  rows_affected: number | null;
  duration_ms: number;
}
