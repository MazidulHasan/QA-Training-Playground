# Database schema

PostgreSQL 16. The schema is created by Alembic (`backend/alembic/versions/`), never by hand.
Constraint names follow a fixed convention, so tests can assert on them:
`pk_<table>`, `fk_<table>_<column>_<referred table>`, `uq_<table>_<columns>`, `ck_<table>_<name>`, `ix_<table>_<columns>`.

## Entity relationships

```mermaid
erDiagram
    users ||--o| user_credentials : "has"
    users ||--o{ refresh_tokens : "has"
    users }o--o{ roles : "user_roles"
    roles }o--o{ permissions : "role_permissions"
    users ||--o{ addresses : "has"
    users ||--o{ carts : "owns"
    carts ||--o{ cart_items : "contains"
    products ||--o{ cart_items : "in"
    products }o--o{ categories : "product_categories"
    categories ||--o{ categories : "parent of"
    products ||--|| inventory : "stocked as"
    users ||--o{ orders : "places"
    orders ||--o{ order_items : "contains"
    products ||--o{ order_items : "sold as"
    orders ||--o{ payments : "paid by"
    addresses |o--o{ orders : "ships to (snapshot)"
    users ||--o{ reviews : "writes"
    products ||--o{ reviews : "receives"
    orders |o--o{ reviews : "verifies"
    orders ||--o{ return_requests : "has"
    order_items ||--o{ return_requests : "returned"
    users ||--o{ notifications : "receives"
    users |o--o{ audit_logs : "acts in"
```

## Tables

### Identity and access

| Table | Key columns | Rules |
|---|---|---|
| `users` | `id`, `username` (unique), `email` (unique), `first_name`, `last_name`, `phone`, `persona`, `is_active`, `is_locked`, `locked_reason`, `last_login_at` | Username and e-mail must be lower case (`ck_users_email_lowercase`, `ck_users_username_lowercase`); `persona` is one of the seven persona names or NULL. |
| `user_credentials` | `user_id` (PK, FK), `password_hash`, `password_changed_at`, `failed_login_attempts` | bcrypt hashes, kept **out of `users`** so SQL Practice can read users safely. Hidden from restricted roles. |
| `refresh_tokens` | `user_id`, `token_hash` (SHA-256, unique), `expires_at`, `revoked_at` | Raw tokens are never stored. Hidden from restricted roles. |
| `roles` | `name` (unique): `customer`, `support`, `admin` | |
| `permissions` | `code` (unique), e.g. `orders:place`, `products:write` | Endpoints check permissions, not role names. |
| `role_permissions` | (`role_id`, `permission_id`) | Many-to-many. |
| `user_roles` | (`user_id`, `role_id`), `assigned_at` | Deleting a user cascades; deleting a role in use is blocked (`RESTRICT`). |
| `addresses` | `user_id`, `label`, `full_name`, `line1`, `line2`, `city`, `state`, `postal_code`, `country` (ISO-2), `is_default` | **At most one default address per user** (partial unique index `uq_addresses_one_default_per_user`). |

### Catalogue

| Table | Key columns | Rules |
|---|---|---|
| `categories` | `name`, `slug` (both unique), `parent_id` (self FK), `display_order`, `is_active` | Two-level tree: `audio` and `wearables` are children of `electronics`. |
| `products` | `sku`, `slug` (unique), `name`, `brand`, `price`, `compare_at_price`, `is_active`, `is_featured` | `price >= 0`; `compare_at_price` NULL or `>= price`. |
| `product_categories` | (`product_id`, `category_id`) | A product can be in several categories. |
| `inventory` | `product_id` (unique), `quantity_available`, `low_stock_threshold`, `warehouse_location`, `version` | `quantity_available >= 0`, so stock can never go negative. `version` supports optimistic-locking exercises. |
| `reviews` | `product_id`, `user_id`, `order_id`, `rating`, `title`, `body`, `status`, `is_verified_purchase` | `rating` 1-5; **one review per user per product** (`uq_reviews_product_id_user_id`); status `published`, `pending`, `rejected`. |

### Shopping and orders

| Table | Key columns | Rules |
|---|---|---|
| `carts` | `user_id`, `status` (`active`, `converted`, `abandoned`) | **One active cart per user** (partial unique index). |
| `cart_items` | `cart_id`, `product_id`, `quantity` | `quantity > 0`; one line per product per cart. |
| `orders` | `order_number` (`ORD-100001`…, from `order_number_seq`), `user_id`, `status`, `subtotal`, `discount_total`, `shipping_total`, `tax_total`, `grand_total`, `ship_*` snapshot, `idempotency_key`, `placed_at`, `shipped_at`, `delivered_at`, `cancelled_at` | `grand_total = subtotal - discount_total + shipping_total + tax_total` is enforced by `ck_orders_grand_total_consistent`. `(user_id, idempotency_key)` is unique, which blocks duplicate checkouts. Users with orders cannot be deleted (`RESTRICT`). |
| `order_items` | `order_id`, `product_id`, `product_name`, `sku`, `unit_price`, `quantity`, `line_total` | Snapshot of the product at purchase time. `line_total = unit_price * quantity` is enforced. |
| `payments` | `order_id`, `amount`, `method` (`card`, `paypal`, `cash_on_delivery`), `status` (`pending`, `authorized`, `captured`, `failed`, `refunded`), `provider_reference` (unique), `card_last4`, `failure_reason` | `card_last4` must be 4 digits. |
| `return_requests` | `return_number` (`RMA-5001`…), `order_id`, `order_item_id`, `user_id`, `quantity`, `reason`, `status`, `refund_amount` | Status: `requested`, `approved`, `rejected`, `received`, `refunded`. |

**Order statuses:** `pending` (awaiting payment, e.g. cash on delivery), `payment_failed`,
`confirmed`, `processing`, `shipped`, `delivered`, `cancelled`, `refunded`.

**Totals rule:** shipping is free when the subtotal is $50 or more, otherwise $5.99; tax is 8 % of the subtotal.

### System

| Table | Key columns | Notes |
|---|---|---|
| `notifications` | `user_id`, `type`, `title`, `message`, `link`, `is_read`, `read_at` | |
| `audit_logs` | `actor_user_id`, `actor_username` (snapshot), `action`, `entity_type`, `entity_id`, `details` (JSONB), `ip_address`, `request_id` | Logins, failed logins, registrations, token refreshes and logouts are recorded. `request_id` matches the `X-Request-ID` response header. |
| `application_settings` | `key` (PK), `value` (JSONB), `category`, `description`, `is_public`, `updated_by_id` | Feature flags, SQL Practice limits, store rules and the Behaviour Controller (`behaviour.mode`, `behaviour.slow`, `behaviour.chaos`, `behaviour.broken`, `behaviour.personas`). Public keys are served by `GET /api/v1/config/public`. Change them with `make setting` or Admin › Settings. |
| `sql_query_history` | `user_id`, `sql`, `statement_type`, `status`, `rows_returned`, `rows_affected`, `duration_ms`, `committed`, `error_code`, `error_message`, `created_at` | Statements run in SQL Practice, newest 200 per user. Hidden from the practice role itself. |

Every table carries a `COMMENT`, which the SQL Practice table explorer shows
(`SELECT obj_description('orders'::regclass);`).

## Database roles

| Role | Can do | Cannot do |
|---|---|---|
| `qa_app` | Everything in its own database (owner) | Create databases or roles |
| `qa_sql_practice` | `SELECT/INSERT/UPDATE/DELETE` on business tables; `SELECT` on `roles`, `permissions`, `role_permissions`, `user_roles`, `audit_logs`, `application_settings`, `alembic_version` | Any DDL or temporary tables; reading `user_credentials`, `refresh_tokens` or `sql_query_history`; changing roles, settings or audit logs. The backend sets the statement timeout (`sql_practice.timeout_ms`), a 2 s lock timeout and the row limit for every run. |
| `qa_readonly` | `SELECT` on everything except secrets | Any write (`default_transaction_read_only = on`) |

`PUBLIC` has no `CONNECT` or `TEMPORARY` privilege on the database; only the roles above can connect.

## Backup and restore

```bash
make backup                                  # backups/qa_playground-<UTC time>.dump
make restore FILE=backups/<file>.dump        # replaces the database (asks first)
make reset-db                                # back to the original seed instead
```

Dumps are `pg_dump` custom-format archives that include the database owner and the `CONNECT`
grants; table grants for the restricted roles are part of the dump as well. The roles themselves
are cluster-wide and created by `infra/postgres/init/01-create-roles.sh`. Details:
[DEPLOYMENT.md](DEPLOYMENT.md#8-backup-and-restore).

## Seed data at a glance

| Data | Count | Notable cases |
|---|---|---|
| Users | 16 | 7 personas, `support_user`, 8 customers (`ethan_davis` is deactivated; `liam_oconnor`'s last name contains an apostrophe) |
| Categories | 8 | 2 sub-categories |
| Products | 39 | 3 out of stock, 5 low stock, 1 inactive (`BOO-004`), 1 free (`ACC-005`), 1 very long name (`HOM-007`) |
| Orders | 24 | Every status; 2 order lines paid at a different price than today's (`AUD-001`, `CLO-001`) |
| Reviews | 20 | Includes `pending` and `rejected` reviews |
| Return requests | 4 | `requested`, `approved`, `rejected`, `refunded` |

`standard_user` starts with an **empty cart**; `olivia_martin` has an active cart with two lines.

## Example queries

```sql
-- Orders with customer and item count
SELECT o.order_number, u.username, o.status, o.grand_total, COUNT(oi.id) AS items
FROM orders o
JOIN users u ON u.id = o.user_id
JOIN order_items oi ON oi.order_id = o.id
GROUP BY o.id, u.username
ORDER BY o.placed_at DESC;

-- Products whose price changed since they were sold
SELECT oi.sku, oi.unit_price AS paid, p.price AS current_price
FROM order_items oi JOIN products p ON p.id = oi.product_id
WHERE oi.unit_price <> p.price;

-- Average rating per product (published reviews only)
SELECT p.name, ROUND(AVG(r.rating), 2) AS avg_rating, COUNT(*) AS reviews
FROM products p JOIN reviews r ON r.product_id = p.id AND r.status = 'published'
GROUP BY p.id ORDER BY avg_rating DESC;

-- Low-stock report
SELECT p.sku, p.name, i.quantity_available, i.low_stock_threshold
FROM inventory i JOIN products p ON p.id = i.product_id
WHERE i.quantity_available <= i.low_stock_threshold
ORDER BY i.quantity_available;
```
