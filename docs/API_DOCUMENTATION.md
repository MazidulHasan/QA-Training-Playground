# API reference

The backend is a REST API under `/api/v1`. The interactive documentation is generated from
the code, so it is always current:

| URL | What |
|---|---|
| <http://localhost:8080/docs> | Swagger UI: try requests in the browser. Click **Authorize** and log in with a demo account. |
| <http://localhost:8080/redoc> | ReDoc: the same reference, easier to read |
| <http://localhost:8080/openapi.json> | OpenAPI 3.1 document, for generating clients or importing into Postman |

Every operation has a stable `operationId` (for example `list_products`,
`admin_update_order_status`), which code generators use as method names.

## Conventions

| Topic | Rule |
|---|---|
| Format | JSON request and response bodies, `snake_case` field names, ISO 8601 UTC timestamps. |
| Money | Decimal strings with two places, for example `"129.99"`, never floats. |
| Lists | Paged lists accept `page` (from 1) and `page_size` and return `{ "items", "total", "page", "page_size", "pages" }`. |
| Request id | Every response has an `X-Request-ID` header. Send your own to correlate logs; it is stored in the audit log. |
| Idempotency | `POST /checkout` accepts an `Idempotency-Key` header. Repeating a key returns the first order instead of creating another. |
| Concurrency | Inventory updates carry a `version`; a stale version returns `409 VERSION_CONFLICT`. |

## Authentication

```bash
curl -s -X POST http://localhost:8080/api/v1/auth/login \
  -H 'Content-Type: application/json' \
  -d '{"username": "standard_user", "password": "<password from the login page>"}'
```

The response holds an `access_token` (valid 30 minutes, `ACCESS_TOKEN_EXPIRE_MINUTES`) and a
`refresh_token` (7 days). Send the access token as `Authorization: Bearer <token>`. Exchange the
refresh token at `POST /auth/refresh`; each refresh token works once. Demo passwords are listed
on the login page and by `GET /auth/demo-accounts`.

Access is permission-based. `GET /auth/me` lists the caller's roles and permissions. A missing
or expired token returns `401`, and a missing permission returns `403 FORBIDDEN`.

## Errors

Every error, including validation errors, has the same shape:

```json
{
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "The request contains invalid or missing fields.",
    "details": [
      { "field": "password", "location": "body", "message": "String should have at least 8 characters", "type": "string_too_short" }
    ],
    "request_id": "7d1f3c0a9b8e4b6f"
  }
}
```

Assert on `code` rather than `message`: codes are stable, messages may be reworded. The codes
each operation can return are listed in Swagger under **Responses**.

## SQL Practice

```bash
TOKEN=...   # access token of a user with sql_practice:use (any customer)

# Run a statement
curl -s -X POST http://localhost:8080/api/v1/sql-practice/execute \
  -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
  -d '{"sql": "SELECT name, price FROM products ORDER BY price DESC LIMIT 3"}'

# Dry run a write: it executes, reports the affected rows, then rolls back
curl -s -X POST http://localhost:8080/api/v1/sql-practice/execute \
  -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
  -d '{"sql": "UPDATE products SET stock_quantity = 0 WHERE sku = '\''AUD-001'\''", "mode": "rollback"}'
```

A successful run returns `columns` (name and PostgreSQL type), `rows`, `row_count`,
`truncated` (the row limit was reached), `rows_affected`, `committed` and `duration_ms`.

| Situation | Status and code |
|---|---|
| Statement not allowed | `422` with `STATEMENT_NOT_ALLOWED` (DDL, `TRUNCATE`, `GRANT`, …), `MULTIPLE_STATEMENTS`, `FUNCTION_NOT_ALLOWED` (`set_config`, `pg_terminate_backend`, `pg_read_file`, …), `EMPTY_QUERY` or `SQL_TOO_LONG` |
| `UPDATE`/`DELETE` without `WHERE` and without `"confirm_full_table_write": true` | `422 FULL_TABLE_WRITE_NOT_CONFIRMED` |
| Write while `sql_practice.read_only` is on | `403 READ_ONLY_MODE` |
| Syntax error | `400 SQL_SYNTAX_ERROR`, with `position` (1-based, in your text) in `details[0]` |
| Table the practice role may not read or change | `403 SQL_PERMISSION_DENIED` |
| Constraint violated | `409 CONSTRAINT_VIOLATION`, with `constraint`, `table` and `column` in `details[0]` |
| Timeout / lock wait | `400 QUERY_TIMEOUT` / `409 LOCK_TIMEOUT` |
| Feature switched off | `403 FEATURE_DISABLED` |

Errors from PostgreSQL include `sqlstate`, `hint` and `detail` in `details[0]`.

## Settings

```bash
ADMIN=...   # access token of admin_user
curl -s http://localhost:8080/api/v1/admin/settings?category=sql_practice -H "Authorization: Bearer $ADMIN"
curl -s -X PUT http://localhost:8080/api/v1/admin/settings/sql_practice.max_rows \
  -H "Authorization: Bearer $ADMIN" -H 'Content-Type: application/json' -d '{"value": 200}'
curl -s -X DELETE http://localhost:8080/api/v1/admin/settings/sql_practice.max_rows -H "Authorization: Bearer $ADMIN"   # back to default
```

A value of the wrong type or outside its range returns `422 INVALID_SETTING_VALUE`; an unknown
key returns `404 SETTING_NOT_FOUND`; `behaviour.*` keys return `409 SETTING_NOT_EDITABLE`.

## Behaviour Controller

Admin-only endpoints that switch the training simulation. Reading needs `settings:read`,
changing needs `behaviour:control`, resetting the database also needs `database:reset`.
They are never slowed down or failed by the simulation itself, so they always work.

```bash
ADMIN=...   # access token of admin_user
H=(-H "Authorization: Bearer $ADMIN" -H 'Content-Type: application/json')
curl -s http://localhost:8080/api/v1/admin/behaviour "${H[@]}"                          # mode + configuration
curl -s -X POST http://localhost:8080/api/v1/admin/behaviour/profiles/slow "${H[@]}" -d '{"delay_ms": 2000}'
curl -s -X PUT  http://localhost:8080/api/v1/admin/behaviour/slow "${H[@]}"   -d '{"api_delay_ms": 0, "endpoint_delays": {"/api/v1/products": 3000}}'
curl -s -X PUT  http://localhost:8080/api/v1/admin/behaviour/chaos "${H[@]}"   -d '{"failure_rate": 20, "timeout_rate": 5, "timeout_ms": 10000, "seed": 42}'
curl -s -X PUT  http://localhost:8080/api/v1/admin/behaviour/broken "${H[@]}" -d '{"defects": ["cart_tax_miscalculated"]}'
curl -s -X POST http://localhost:8080/api/v1/admin/behaviour/profiles/clean "${H[@]}"     # back to a predictable state
curl -s "http://localhost:8080/api/v1/admin/behaviour/events?limit=20" "${H[@]}"          # what was simulated
curl -s -X POST http://localhost:8080/api/v1/admin/behaviour/reset-database "${H[@]}" -d '{"confirm": "RESET"}'
```

| What you see | Meaning |
|---|---|
| `X-Simulated-Behaviour` response header | Every simulated effect on that request, e.g. `slow:1500ms`, `chaos:500`, `defect:cart_tax_miscalculated`, `persona:error_user:cart_remove_fails`. Absent on unaffected requests. |
| `500 INTERNAL_ERROR` | Injected failure (unstable mode), or an `error_user` controlled error. Same body as a real server error. |
| `504 GATEWAY_TIMEOUT` | Injected timeout: the server waited `timeout_ms` first. |
| `502 PAYMENT_GATEWAY_ERROR` | `error_user` paying by card. |
| `422 UNKNOWN_DEFECT` / `404 UNKNOWN_PROFILE` | Invalid Behaviour Controller input. |
| `403 DESTRUCTIVE_OPERATIONS_DISABLED` | Database reset on an environment that does not allow it. |

`GET /config/public` (no login) has a `behaviour` block with the current `mode`, the active
`ui_defects` and `personas_enabled`, so a test can check the environment before it starts.
Modes, defects and personas are described in [USER_PERSONAS.md](USER_PERSONAS.md) and
[ARCHITECTURE.md](ARCHITECTURE.md#11-behaviour-controller).

## Endpoint catalogue

111 operations, grouped as in Swagger. Generated from the OpenAPI document.

### Health

| Method | Path | Summary |
|---|---|---|
| `GET` | `/api/v1/health` | Liveness probe |
| `GET` | `/api/v1/health/ready` | Readiness probe (database and migrations) |

### Authentication

| Method | Path | Summary |
|---|---|---|
| `POST` | `/api/v1/auth/register` | Register a new customer account |
| `POST` | `/api/v1/auth/login` | Log in with username (or e-mail) and password |
| `POST` | `/api/v1/auth/token` | OAuth2 password flow (used by Swagger's Authorize button) |
| `POST` | `/api/v1/auth/refresh` | Exchange a refresh token for new tokens |
| `POST` | `/api/v1/auth/logout` | Revoke a refresh token |
| `GET` | `/api/v1/auth/me` | Current user's profile, roles and permissions |
| `GET` | `/api/v1/auth/demo-accounts` | Demo persona accounts shown on the login page |

### Configuration

| Method | Path | Summary |
|---|---|---|
| `GET` | `/api/v1/config/public` | Public feature flags and app information |

### Profile

| Method | Path | Summary |
|---|---|---|
| `GET` | `/api/v1/users/me` | Your profile |
| `PATCH` | `/api/v1/users/me` | Update your name or phone |
| `PUT` | `/api/v1/users/me/password` | Change your password |

### Addresses

| Method | Path | Summary |
|---|---|---|
| `GET` | `/api/v1/addresses` | Your saved addresses (default first) |
| `POST` | `/api/v1/addresses` | Add an address |
| `GET` | `/api/v1/addresses/{address_id}` | One address |
| `PUT` | `/api/v1/addresses/{address_id}` | Replace an address |
| `PATCH` | `/api/v1/addresses/{address_id}` | Partially update an address |
| `DELETE` | `/api/v1/addresses/{address_id}` | Delete an address |
| `POST` | `/api/v1/addresses/{address_id}/default` | Make an address the default |

### Notifications

| Method | Path | Summary |
|---|---|---|
| `GET` | `/api/v1/notifications` | Your notifications (newest first) |
| `GET` | `/api/v1/notifications/unread-count` | Number of unread notifications |
| `POST` | `/api/v1/notifications/read-all` | Mark all as read |
| `POST` | `/api/v1/notifications/{notification_id}/read` | Mark one as read |
| `DELETE` | `/api/v1/notifications/{notification_id}` | Delete a notification |

### Catalog

| Method | Path | Summary |
|---|---|---|
| `GET` | `/api/v1/categories` | Category tree with product counts |
| `GET` | `/api/v1/categories/{slug}` | One category by slug |
| `GET` | `/api/v1/products` | Search, filter, sort and paginate products |
| `GET` | `/api/v1/products/facets` | Brands and price range for filters |
| `GET` | `/api/v1/products/{product_id}` | Product details |

### Reviews

| Method | Path | Summary |
|---|---|---|
| `GET` | `/api/v1/products/{product_id}/reviews` | Published reviews of a product |
| `POST` | `/api/v1/products/{product_id}/reviews` | Review a purchased product |
| `GET` | `/api/v1/products/{product_id}/rating` | Average rating and star distribution |
| `GET` | `/api/v1/products/{product_id}/reviews/eligibility` | Can the current user review this product? |
| `PATCH` | `/api/v1/reviews/{review_id}` | Edit your review |
| `DELETE` | `/api/v1/reviews/{review_id}` | Delete your review |

### Cart

| Method | Path | Summary |
|---|---|---|
| `GET` | `/api/v1/cart` | Current cart with backend-calculated totals |
| `DELETE` | `/api/v1/cart` | Remove all lines |
| `POST` | `/api/v1/cart/items` | Add a product (merges with an existing line) |
| `PATCH` | `/api/v1/cart/items/{item_id}` | Change a line's quantity |
| `DELETE` | `/api/v1/cart/items/{item_id}` | Remove a line |

### Checkout

| Method | Path | Summary |
|---|---|---|
| `POST` | `/api/v1/checkout` | Place an order from the cart |

### Orders

| Method | Path | Summary |
|---|---|---|
| `GET` | `/api/v1/orders` | Your order history |
| `GET` | `/api/v1/orders/by-number/{order_number}` | Find one of your orders by order number |
| `GET` | `/api/v1/orders/{order_id}` | Order details |
| `POST` | `/api/v1/orders/{order_id}/cancel` | Cancel an order |
| `POST` | `/api/v1/orders/{order_id}/returns` | Request a return for an order line |
| `GET` | `/api/v1/returns` | Your return requests |

### Payments

| Method | Path | Summary |
|---|---|---|
| `GET` | `/api/v1/payments` | Your payment attempts (newest first) |
| `GET` | `/api/v1/orders/{order_id}/payments` | Payments of one of your orders |

### SQL Practice

| Method | Path | Summary |
|---|---|---|
| `GET` | `/api/v1/sql-practice/status` | Is SQL Practice enabled, and its limits |
| `POST` | `/api/v1/sql-practice/execute` | Run one SQL statement |
| `GET` | `/api/v1/sql-practice/schema` | Tables, columns, keys and relationships |
| `GET` | `/api/v1/sql-practice/schema/tables/{table_name}` | Structure of one table |
| `GET` | `/api/v1/sql-practice/schema/relationships` | All foreign-key relationships |
| `GET` | `/api/v1/sql-practice/history` | Your query history (newest first) |
| `DELETE` | `/api/v1/sql-practice/history` | Clear your query history |
| `DELETE` | `/api/v1/sql-practice/history/{entry_id}` | Delete one history entry |
| `GET` | `/api/v1/sql-practice/exercises` | Practice exercises |
| `GET` | `/api/v1/sql-practice/exercises/{slug}` | One exercise |
| `POST` | `/api/v1/sql-practice/exercises/{slug}/check` | Check your answer to an exercise |

### Admin: Dashboard

| Method | Path | Summary |
|---|---|---|
| `GET` | `/api/v1/admin/dashboard` | Dashboard statistics |

### Admin: Users

| Method | Path | Summary |
|---|---|---|
| `GET` | `/api/v1/admin/users` | List users |
| `POST` | `/api/v1/admin/users` | Create a user |
| `GET` | `/api/v1/admin/roles` | Roles and their permissions |
| `GET` | `/api/v1/admin/users/{user_id}` | One user |
| `PATCH` | `/api/v1/admin/users/{user_id}` | Update, lock, unlock or deactivate a user |
| `DELETE` | `/api/v1/admin/users/{user_id}` | Delete a user |

### Admin: Catalog

| Method | Path | Summary |
|---|---|---|
| `GET` | `/api/v1/admin/products` | List all products (incl. inactive) |
| `POST` | `/api/v1/admin/products` | Create a product |
| `GET` | `/api/v1/admin/products/{product_id}` | One product |
| `PUT` | `/api/v1/admin/products/{product_id}` | Replace a product |
| `PATCH` | `/api/v1/admin/products/{product_id}` | Partially update a product |
| `DELETE` | `/api/v1/admin/products/{product_id}` | Delete a product |
| `GET` | `/api/v1/admin/categories` | All categories (incl. inactive) |
| `POST` | `/api/v1/admin/categories` | Create a category |
| `GET` | `/api/v1/admin/categories/{category_id}` | One category (with its sub-categories) |
| `PUT` | `/api/v1/admin/categories/{category_id}` | Replace a category |
| `PATCH` | `/api/v1/admin/categories/{category_id}` | Partially update a category |
| `DELETE` | `/api/v1/admin/categories/{category_id}` | Delete a category |

### Admin: Inventory

| Method | Path | Summary |
|---|---|---|
| `GET` | `/api/v1/admin/inventory` | Stock levels (lowest first) |
| `GET` | `/api/v1/admin/inventory/{product_id}` | Stock of one product |
| `PATCH` | `/api/v1/admin/inventory/{product_id}` | Set stock level or threshold |
| `POST` | `/api/v1/admin/inventory/{product_id}/adjust` | Add or remove stock |

### Admin: Orders

| Method | Path | Summary |
|---|---|---|
| `GET` | `/api/v1/admin/orders` | All orders |
| `GET` | `/api/v1/admin/orders/{order_id}` | Order details with customer |
| `PATCH` | `/api/v1/admin/orders/{order_id}/status` | Change an order's status |

### Admin: Returns

| Method | Path | Summary |
|---|---|---|
| `GET` | `/api/v1/admin/returns` | All return requests |
| `GET` | `/api/v1/admin/returns/{return_id}` | One return request |
| `PATCH` | `/api/v1/admin/returns/{return_id}` | Approve, reject, receive or refund |

### Admin: Reviews

| Method | Path | Summary |
|---|---|---|
| `GET` | `/api/v1/admin/reviews` | All reviews |
| `GET` | `/api/v1/admin/reviews/{review_id}` | One review (any status) |
| `PATCH` | `/api/v1/admin/reviews/{review_id}` | Publish, hold or reject a review |
| `DELETE` | `/api/v1/admin/reviews/{review_id}` | Delete a review |

### Admin: Payments

| Method | Path | Summary |
|---|---|---|
| `GET` | `/api/v1/admin/payments` | All payments |
| `GET` | `/api/v1/admin/payments/{payment_id}` | One payment |

### Admin: Audit logs

| Method | Path | Summary |
|---|---|---|
| `GET` | `/api/v1/admin/audit-logs` | Audit trail (newest first) |
| `GET` | `/api/v1/admin/audit-logs/actions` | Distinct audit actions |

### Admin: Settings

| Method | Path | Summary |
|---|---|---|
| `GET` | `/api/v1/admin/settings` | All application settings |
| `GET` | `/api/v1/admin/settings/{key}` | One setting |
| `PUT` | `/api/v1/admin/settings/{key}` | Change a setting or feature flag |
| `DELETE` | `/api/v1/admin/settings/{key}` | Reset a setting to its default |

### Admin: Behaviour

| Method | Path | Summary |
|---|---|---|
| `GET` | `/api/v1/admin/behaviour` | Current behaviour configuration |
| `POST` | `/api/v1/admin/behaviour/profiles/{name}` | Apply a named profile |
| `PUT` | `/api/v1/admin/behaviour/slow` | Configure latency (slow mode) |
| `PUT` | `/api/v1/admin/behaviour/chaos` | Configure failure injection (unstable mode) |
| `PUT` | `/api/v1/admin/behaviour/broken` | Choose intentional defects (broken mode) |
| `PUT` | `/api/v1/admin/behaviour/personas` | Turn persona behaviours on or off |
| `GET` | `/api/v1/admin/behaviour/events` | Recent simulated effects |
| `DELETE` | `/api/v1/admin/behaviour/events` | Clear the event list |
| `POST` | `/api/v1/admin/behaviour/reset-database` | Reset the database to the original seed data |
