# Architecture — QA Automation Training Playground

This document describes how the playground is put together and why. It is updated at the end of every build phase.

> **Build status:** Phases 1 (Foundation), 2 (Business application) and 3 (API and SQL Practice) are complete. See [Phase roadmap](#phase-roadmap) for what exists today and what is still to come.

## 1. System overview

```
                         ┌──────────────────────────────────────────────┐
  Browser / Playwright   │  frontend  (nginx :8080)                     │
  ─────────────────────► │  React SPA  ── /api/*, /docs ──► reverse proxy│
                         └───────────────────────┬──────────────────────┘
  API clients (Postman,                          │ app_net
  pytest, REST Assured)  ┌───────────────────────▼──────────────────────┐
  ─────────────────────► │  backend  (FastAPI :8000)                    │
        :8000            │  auth · business logic · REST /api/v1        │
                         │  feature flags · behaviour simulation        │
                         │  SQL practice executor (restricted role)     │
                         └───────────────────────┬──────────────────────┘
                                                 │ db_net (internal, no host access)
  AI agents (Claude Code ┌──────────────────┐    ▼
  and other MCP clients) │  mcp-server      │  ┌─────────────────────────┐
  ─────────────────────► │  (Phase 5)       │─►│  postgres 16            │
                         └──────────────────┘  │  qa_app / qa_sql_practice│
                                               │  / qa_readonly roles     │
                                               └─────────────────────────┘
```

| Service      | Responsibility | Exposed on host |
|--------------|----------------|-----------------|
| `frontend`   | Production React build served by nginx; proxies `/api`, `/docs`, `/redoc`, `/openapi.json` to the backend so the browser talks to a single origin. | `127.0.0.1:8080` |
| `backend`    | FastAPI application: authentication, RBAC, all business rules, REST API, Swagger, behaviour simulation, SQL practice execution. Runs migrations and seeding on start-up. | `127.0.0.1:8000` (for direct API testing) |
| `postgres`   | PostgreSQL 16. Only reachable on the internal `db_net` network. | not exposed |
| `mcp-server` | (Phase 5) Separate Python MCP server for AI agents. | (Phase 5) |
| `redis`      | Optional, (Phase 4) only if a feature needs it. The settings table is the source of truth, so Redis is not required for correctness. | not exposed |

## 2. Key design decisions

| Decision | Choice | Reason |
|---|---|---|
| Backend style | Layered: `api` (HTTP) → `services` (business rules) → `models` (SQLAlchemy). | Students can read one layer at a time; business rules never live in route handlers. |
| DB access | SQLAlchemy 2.x **synchronous** ORM with psycopg 3. | Simpler to read and debug than async; FastAPI runs sync handlers in a thread pool, which is plenty for a training app. |
| Enumerations | `VARCHAR` + `CHECK` constraints, not native Postgres enums. | Easier to evolve in migrations and easier for students to read in SQL. |
| Money | `NUMERIC(10,2)`; all prices calculated on the backend. | No floating-point rounding errors; business rule "prices are calculated on the backend". |
| Ratings | Calculated with aggregate queries, not stored as cached columns. | Avoids data that can drift; a good SQL exercise (`AVG`, `GROUP BY`). |
| Auth | JWT access token (short-lived) + rotating refresh token stored **hashed** in `refresh_tokens`. | Allows real logout, refresh, and session-expiry scenarios to be tested. |
| Passwords | bcrypt (cost configurable via `BCRYPT_ROUNDS`). | Industry standard; low cost in dev keeps seeding fast. |
| Authorization | Roles → permissions (`role_permissions`). Endpoints declare required permissions; checks happen in the backend. | "Enforce permissions in the backend, not just the frontend." |
| Personas | `users.persona` column (e.g. `problem_user`) drives persona behaviour. | Explicit, queryable and testable instead of hidden `if username == ...` checks. |
| Error format | Every error is `{"error": {"code", "message", "details", "request_id"}}`. | Gives API tests one stable contract to assert against. |
| Observability | Every request gets an `X-Request-ID`; structured JSON access logs record method, path, status, duration, user. | "All simulated behaviours should be logged and observable." |
| Frontend UI kit | Tailwind CSS v4 + shadcn/ui-style components built on Radix primitives, lucide icons, sonner toasts. | Modern, accessible, and every component forwards `data-testid`. |
| Data fetching | TanStack Query + a small typed `fetch` client. | Realistic loading, error and empty states; automatic cache invalidation. |
| Seeding | Fixed input data and a fixed base date (`2026-01-01`); no randomness at run time. | Every reset produces byte-identical data, so tests are repeatable. |
| Secrets | `.env` is generated from `.env.example` on first `make start`, with random DB passwords and JWT secret. Demo passwords are configurable. | No hard-coded secrets in source. |

## 3. Database roles (least privilege)

| Role | Used by | Privileges |
|---|---|---|
| `POSTGRES_USER` (superuser) | Postgres container init only | Creates the roles below. Never used by the application. |
| `qa_app` | Backend | Owns the schema; runs migrations, seed and reset. |
| `qa_sql_practice` | SQL Practice executor | `SELECT/INSERT/UPDATE/DELETE` on business tables; `SELECT` only on roles, permissions, settings, audit logs and `alembic_version`. No DDL, no temporary tables, no access to `user_credentials`, `refresh_tokens` or `sql_query_history`. |
| `qa_readonly` | MCP server (Phase 5) | `SELECT` only. |

Role creation is done by `infra/postgres/init/01-create-roles.sh` (first container start). Grants are re-applied by the backend after every migration or reset (`app/db/privileges.py`), so they survive `make reset-db`. The same step revokes `CONNECT` and `TEMPORARY` from `PUBLIC` on the database and grants `CONNECT` back to the restricted roles only.

## 4. Backend layout

```
backend/
├── Dockerfile                  # python:3.12-slim, non-root user
├── requirements*.txt           # pinned dependencies
├── alembic.ini / alembic/      # migrations (versions/0001_initial_schema.py ...)
├── scripts/entrypoint.sh       # wait for DB → migrate → grant → seed if empty → serve
├── app/
│   ├── main.py                 # app factory, middleware, routers, error handlers
│   ├── cli.py                  # python -m app.cli migrate|seed|reset-db|grant
│   ├── core/                   # config, security (JWT/bcrypt), logging, errors
│   ├── db/                     # engine/session, declarative base, privileges
│   ├── models/                 # SQLAlchemy models (one module per aggregate)
│   ├── schemas/                # Pydantic request/response models
│   ├── services/               # business rules: auth, catalog, cart, order, payment_gateway,
│   │                           #   review, account, notification, admin, audit, settings,
│   │                           #   sql_guard + sql_practice_service + sql_exercises (SQL Practice)
│   ├── api/                    # dependencies + /api/v1 routers
│   ├── middleware/             # request-id + access logging
│   └── seed/                   # deterministic seed data + loader
└── tests/                      # pytest against a real PostgreSQL test database
```

## 5. Frontend layout

```
frontend/
├── Dockerfile / nginx.conf     # multi-stage build → nginx with /api reverse proxy
├── src/
│   ├── api/                    # typed fetch client, endpoint functions, types
│   ├── auth/                   # AuthProvider, token storage, route guards
│   ├── components/ui/          # Button, Input, Dialog, Table, Pagination, Tabs ... (data-testid aware)
│   ├── components/layout/      # storefront header, footer, environment bar
│   ├── components/shop/        # product card, generated product images, address form
│   ├── components/admin/       # back-office layout (sidebar) and list helpers
│   ├── components/sql/         # SQL Practice: CodeMirror editor, schema explorer, result grid, exercises
│   ├── hooks/                  # cart, public config
│   └── pages/                  # storefront pages; pages/admin/ for the back office
```

Routes are code-split: the storefront home, login and product list load first; every other
page (and the whole back office) is a lazily loaded chunk, and vendor libraries are split
into long-lived `react`, `radix` and `vendor` chunks. The CodeMirror editor has its own
`codemirror` chunk that only the SQL Practice page loads.

Test ids follow `<area>-<element>` (for example `cart-item-SPO-004`, `checkout-error`,
`admin-nav-orders`). Rows carry the business key (SKU, order number, username) so tests do
not depend on list order, and status badges expose the raw value as `data-status`.

## 6. Request lifecycle (backend)

1. `RequestContextMiddleware` assigns or propagates `X-Request-ID` and starts a timer.
2. (Phase 4) The behaviour middleware applies slow, unstable or broken simulation from `application_settings`.
3. The router validates the payload with Pydantic, so invalid input returns `422` in the standard error format.
4. Dependencies resolve the DB session, the current user (JWT) and the required permissions.
5. A service function applies business rules inside one transaction.
6. The access log line is written: request id, user id, method, path, status and duration.

## 7. Deployment path (Hostinger VPS)

The same images run in production. Planned in Phase 7: a `docker-compose.prod.yml` override with Caddy for automatic HTTPS, no host port for the backend, `ENVIRONMENT=production`, demo credentials hidden, SQL Practice, MCP admin tools and destructive operations disabled unless explicitly enabled, and `pg_dump`-based backup and restore targets.

## 8. Business rules

These rules are enforced by the backend (`app/services/`) and covered by `backend/tests/`.

| Area | Rule |
|---|---|
| Pricing | Totals are always calculated on the backend. Tax 8% of the subtotal; shipping free from $50, otherwise $5.99. Order lines store the unit price at purchase time, so later price changes never alter existing orders. |
| Cart | One active cart per user; adding an existing product merges lines. Max 10 units per line and never more than in stock (`422 QUANTITY_LIMIT_EXCEEDED`, `409 INSUFFICIENT_STOCK`). Inactive products cannot be added (`409 PRODUCT_UNAVAILABLE`); lines that became invalid are flagged and block checkout. |
| Checkout | Locks the cart and the inventory rows (`SELECT … FOR UPDATE`, product-id order to avoid deadlocks), re-checks stock, charges the simulated gateway and decrements stock in one transaction. Two buyers racing for the last unit get one `201` and one `409`. |
| Idempotency | An `Idempotency-Key` header makes checkout safe to retry: a repeat returns the original order with `200` and `Idempotent-Replayed: true`. A declined attempt does not consume the key. |
| Payments | A declined card creates a `payment_failed` order (visible in history), keeps the cart and stock untouched and returns `402 PAYMENT_DECLINED`. Cash on delivery orders start `pending` and are captured on delivery. |
| Cancellation | Customers can cancel `pending`, `confirmed` or `processing` orders; stock is restored and captured payments refunded. |
| Order workflow | Admins move orders `pending → confirmed → processing → shipped → delivered`; any other jump returns `409 INVALID_STATUS_TRANSITION`. |
| Returns | Allowed on delivered orders within `store.return_window_days` (30). `requested → approved → received → refunded` (or `rejected`). Receiving restocks; refunding pays unit price × quantity + tax and refunds the order when everything was returned. |
| Reviews | Only for products from a delivered (or refunded) order, one per product (`403 NOT_PURCHASED`, `409 ALREADY_REVIEWED`). Only `published` reviews are public and count towards ratings. |
| Inventory | Admin edits send the row `version`; a stale version returns `409 VERSION_CONFLICT` (optimistic locking). Adjustments cannot make stock negative. |
| Access | Another user's order, address or cart line returns `404`, not `403`, so ids cannot be probed. Back-office endpoints check permissions per action; locking or deactivating a user revokes their sessions. |
| Audit | Business and admin actions are written to `audit_logs` with the actor, IP and `X-Request-ID`. |

## 9. SQL Practice

Students run real SQL against the training database from `/sql` (or `POST /api/v1/sql-practice/execute`).
Each layer below holds on its own, so a gap in one is caught by the next:

| Layer | Where | What it enforces |
|---|---|---|
| Authentication and permission | API | Login plus the `sql_practice:use` permission. |
| Feature flag | API and UI | `features.sql_practice_enabled` (`make sql-on`/`sql-off`, Admin › Settings). Off: `403 FEATURE_DISABLED`. Always off when `ENVIRONMENT=production` (`403 SQL_PRACTICE_UNAVAILABLE`). |
| Statement guard | `app/services/sql_guard.py` | A tokenizer that understands comments, strings, dollar quoting and quoted identifiers. Allows exactly **one** `SELECT`, `WITH`, `INSERT`, `UPDATE`, `DELETE`, `MERGE`, `EXPLAIN`, `VALUES`, `TABLE` or `SHOW`. Rejects DDL, `TRUNCATE`, `GRANT`, `SET`, transaction control, `COPY`, `DO`, `CALL`, `LOCK`, and functions such as `set_config`, `pg_terminate_backend`, `pg_read_file`, advisory locks and `query_to_xml`. `UPDATE`/`DELETE` without `WHERE` needs `confirm_full_table_write`. |
| Database role | PostgreSQL | Runs as `qa_sql_practice`, never as the owner. Privileges, not the guard, protect secrets, roles and settings: a forbidden statement fails with `42501`. |
| Transaction limits | `sql_practice_service` | Every run is one transaction with a local `statement_timeout` (`sql_practice.timeout_ms`, default 5 s), a 2 s `lock_timeout` and `TimeZone=UTC`. Read statements run `READ ONLY` and are rolled back. Writes are committed, or rolled back in dry-run mode. `sql_practice.read_only` blocks writes entirely. |
| Row limit | `sql_practice_service` | `SELECT` results are read through a server-side cursor, so at most `sql_practice.max_rows` (default 500) rows ever leave the database. |
| Pool limit | `get_practice_engine()` | A small, separate connection pool. When it is exhausted the API answers `503 SQL_PRACTICE_BUSY` instead of queueing. |
| Audit and history | `sql_query_history`, `audit_logs` | Every run, including rejected ones, is saved per user (newest 200). Committed writes are also audited as `sql_practice.write` with the request id. |

The schema explorer (`GET /sql-practice/schema`) is read by the application role from
`pg_catalog`, filtered by `has_table_privilege()` for the practice role, so hidden tables
never appear. Exercises are checked against **live** data: query exercises compare the
student's rows with the reference solution's rows. Change exercises run the student's
statement and a verification query in a transaction that is always rolled back.

## 10. Runtime settings

`application_settings` is the single source of truth for feature flags and runtime limits.
Every key has a validator in `app/services/settings_service.py` (type and range), so the API,
the CLI and the admin page all accept exactly the same values. `behaviour.*` keys are reserved
for the Behaviour Controller and cannot be edited through the settings API
(`409 SETTING_NOT_EDITABLE`). Public keys are served by `GET /api/v1/config/public`, which the
UI polls every 30 seconds.

## Phase roadmap

| Phase | Scope | Status |
|---|---|---|
| 1 | Foundation: Docker Compose, PostgreSQL, FastAPI, React, migrations, authentication, seed data | ✅ Done |
| 2 | Business application: storefront, cart, checkout, orders, admin dashboard | ✅ Done |
| 3 | Complete API coverage, Swagger polish, SQL Practice + feature flag | ✅ Done |
| 4 | Persona behaviours, Behaviour Controller (slow / unstable / broken / clean), profiles, CLI controls | ⏳ |
| 5 | MCP server | ⏳ |
| 6 | Automation examples (Playwright JS, API collection), CI | ⏳ |
| 7 | Documentation set and VPS deployment | ⏳ |
