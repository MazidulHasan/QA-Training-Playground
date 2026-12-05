# Architecture — QA Automation Training Playground

This document describes how the playground is put together and why. It is updated at the end of every build phase.

> **Build status:** Phases 1 (Foundation), 2 (Business application), 3 (API and SQL Practice), 4 (QA features: personas, Behaviour Controller, Test Lab), 5 (MCP server), 6 (automation readiness) and 7 (documentation and deployment) are complete. See [Phase roadmap](#phase-roadmap).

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
                            ▲ admin tools (REST) │ db_net (internal, no host access)
  AI agents (Claude Code ┌──┴───────────────┐    ▼
  and other MCP clients) │  mcp-server      │  ┌─────────────────────────┐
  ─────────────────────► │  (MCP :8765)     │─►│  postgres 16            │
   Bearer token          │  read-only SQL   │  │  qa_app / qa_sql_practice│
                         └──────────────────┘  │  / qa_readonly roles     │
                                               └─────────────────────────┘
```

| Service      | Responsibility | Exposed on host |
|--------------|----------------|-----------------|
| `frontend`   | Production React build served by nginx; proxies `/api`, `/docs`, `/redoc`, `/openapi.json` to the backend so the browser talks to a single origin. | `127.0.0.1:8080` |
| `backend`    | FastAPI application: authentication, RBAC, all business rules, REST API, Swagger, behaviour simulation, SQL practice execution. Runs migrations and seeding on start-up. | `127.0.0.1:8000` (for direct API testing) |
| `postgres`   | PostgreSQL 16. Only reachable on the internal `db_net` network. | not exposed |
| `mcp-server` | Python MCP server (official SDK) for AI agents: schema discovery and read-only SQL as `qa_readonly`, application tools, and administrative tools that call the backend API. Token-protected. See [section 12](#12-mcp-server). | `127.0.0.1:8765` |
| `caddy`      | Server deployments only (`docker-compose.prod.yml`): TLS termination with automatic Let's Encrypt certificates, HSTS, compression, access log; forwards to `frontend` and, if `MCP_PUBLIC=true`, `/mcp` to `mcp-server`. See [section 7](#7-deployment-hostinger-vps). | `:80`, `:443` (public) |
| `redis`      | Not used. Phase 4 did not need it: behaviour settings are cached in-process for one second (see [section 11](#11-behaviour-controller)). | not exposed |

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
| `qa_readonly` | MCP server | `SELECT` only on the same tables as SQL Practice can read (never credentials, refresh tokens or SQL history); `default_transaction_read_only = on`. |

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
│   │                           #   sql_guard + sql_practice_service + sql_exercises (SQL Practice),
│   │                           #   behaviour_service (Behaviour Controller, personas, defects)
│   ├── api/                    # dependencies + /api/v1 routers
│   ├── middleware/             # request-id + access logging, behaviour simulation (slow / chaos)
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
│   ├── hooks/                  # cart, public config, behaviour (UI defects, persona behaviours)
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
2. `BehaviourMiddleware` applies slow mode (delays) and unstable mode (injected 500 / 504) from the cached `behaviour.*` settings. Persona behaviours and broken-mode defects are applied later, inside the services.
3. The router validates the payload with Pydantic, so invalid input returns `422` in the standard error format.
4. Dependencies resolve the DB session, the current user (JWT) and the required permissions.
5. A service function applies business rules inside one transaction.
6. The access log line is written: request id, user id, method, path, status and duration.

## 7. Deployment (Hostinger VPS)

The same images run on a server, with a production overlay. Guide: [DEPLOYMENT.md](DEPLOYMENT.md).

| Concern | How it is handled |
|---|---|
| Configuration per environment | `.env.production.example` → `.env` (`make env-prod`). It sets `COMPOSE_FILE=docker-compose.yml:docker-compose.prod.yml`, so every `make` target and `docker compose` command uses the overlay without extra flags. |
| HTTPS and reverse proxy | Caddy (`infra/caddy/Caddyfile`): automatic Let's Encrypt certificate for `DOMAIN`, HTTP→HTTPS redirect, HSTS, `Server` header removed, 4 MB body limit. nginx in `frontend` keeps the forwarded `https` scheme for the backend. |
| Exposure | Only Caddy publishes ports on all interfaces. Frontend, backend and MCP stay on `127.0.0.1`; PostgreSQL has no port. `/mcp` is routed only when `MCP_PUBLIC=true` (bearer token still required, domain added to the MCP host allow-list); otherwise MCP is reached through an SSH tunnel. |
| Secrets | Generated per server; `make deploy` refuses example domains, default passwords and `ENVIRONMENT=local`. Demo credentials are hidden on the login page. |
| Environment modes | `training` (default on a server): every feature, behind logins and permissions. `production`: SQL Practice, database reset and MCP administrative tools are switched off in code, whatever the other settings say. |
| Production build | React is always served as a static production build by nginx. Python images are built with `INSTALL_DEV=false` (no pytest or ruff). |
| Backups and persistence | `make backup` / `make restore` (`pg_dump` custom format with owner and grants; safety backup before every restore; retention `BACKUP_KEEP`). Volumes: `postgres_data`, `caddy_data` (certificates). |
| Logging and health | JSON-file logs rotated by Docker; Caddy JSON access log with credentials redacted; health checks on every service; `restart: unless-stopped`. |
| Resources | Memory limits: postgres 768 MB, backend 512 MB, MCP 256 MB, Caddy 128 MB, frontend 64 MB. Measured at idle: about 250 MB in total. One uvicorn worker by design (in-process behaviour state, repeatable seeded chaos). |

**Decision:** the server template uses `ENVIRONMENT=training`, not `production`. The point of
a hosted playground is that students can practise SQL writes, behaviour modes and resets; the
brief's requirement that these "must not be publicly accessible without appropriate
authentication and authorization" is met by logins and permissions. `production` remains one
setting away for a locked-down showcase.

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

## 11. Behaviour Controller

The Behaviour Controller makes the application slow, unstable or broken on purpose, without code
changes or restarts. It has one source of truth, four ways in and three ways to observe it.

| | |
|---|---|
| Configuration | `application_settings` keys `behaviour.mode`, `behaviour.slow`, `behaviour.chaos`, `behaviour.broken`, `behaviour.personas`, each with a validator in `settings_service.py`. They are not editable through the generic settings API (`409 SETTING_NOT_EDITABLE`). |
| Ways in | **Admin › Behaviour** (`/admin/behaviour`), `/api/v1/admin/behaviour/*`, `make` targets (→ `python -m app.cli`), and the MCP administrative tools (through the REST API). All of them call `behaviour_service`, which validates, derives the mode, writes one `behaviour.*` audit entry and commits in one transaction. |
| Profiles | `normal`, `slow`, `unstable`, `broken`, `clean` replace the whole configuration. Separate changes combine; the mode is then derived (`custom` when several are on). |
| Observability | `X-Simulated-Behaviour` response header; JSON log lines from logger `qa_playground.behaviour` with the request id; the last 200 events in memory (`GET /admin/behaviour/events`); audit entries for every configuration change. |

Where each effect is applied:

| Effect | Layer | Code |
|---|---|---|
| Global / API / per-endpoint delay | ASGI middleware, before the route runs | `middleware/behaviour.py` |
| Injected 500 / timeout 504 | ASGI middleware; before the route runs, or after it (`fail_after_processing`) | `middleware/behaviour.py` |
| Database delay | Request DB-session dependency, once per request | `api/deps.py` |
| API defects (`cart_tax_miscalculated`, …) | The service that owns the rule | cart, catalogue and order services, each guarded by `defect_active(key)` |
| Persona behaviours (API) | The service or route that owns the workflow | `persona_active(user, persona, behaviour)`, `persona_delay`, `persona_error` |
| UI defects and UI persona behaviours | React components | `hooks/useBehaviour.ts`, read from `GET /config/public` → `behaviour` |

Design decisions:

* **Deterministic unless asked otherwise.** Personas and defects never use randomness. Chaos uses
  randomness only while it is switched on, and `chaos.seed` makes even that repeatable.
* **The controller cannot lock itself out.** `/api/v1/health/*` and `/api/v1/admin/behaviour/*`
  are exempt from delays and failures, and the CLI works without HTTP.
* **Fast but fresh.** The middleware reads a snapshot cached for 1 second. Changes made through
  the API invalidate it immediately; CLI changes (another process) are picked up within a second.
  This is why Redis was not needed.
* **Back office shows the truth.** API defects only affect storefront endpoints, so admins and
  tests can use the back office (or SQL) to see what really happened.
* **Database reset** (`POST /admin/behaviour/reset-database`, `make reset-db`) runs the same
  drop → migrate → grant → seed sequence as the CLI. It needs `database:reset`, the body
  `{"confirm": "RESET"}` and `ALLOW_DESTRUCTIVE_OPERATIONS=true` on a non-production environment.
  The seed restores every setting, so the mode returns to `normal`.

Personas, defects and profiles are listed in [USER_PERSONAS.md](USER_PERSONAS.md).

## 12. MCP server

`mcp-server/` is a separate service so that AI tooling never runs inside the business
application and can be replaced or removed without touching it.

```
mcp-server/qa_mcp/
├── __main__.py   # HTTP (uvicorn, /mcp) or stdio; /healthz; DNS-rebinding protection
├── config.py     # environment variables → frozen Settings
├── auth.py       # bearer-token middleware (401), roles reader/admin, per-tool checks
├── database.py   # qa_readonly connections, catalogue queries, execute_read_query
├── backend.py    # REST client for the backend (public config, OpenAPI, admin calls)
└── server.py     # the 20 tools (MCPServer from the official Python SDK 2.3)
```

| Decision | Choice | Reason |
|---|---|---|
| Transport | Streamable HTTP on `/mcp` (default) and stdio via `docker compose exec`. | HTTP serves any number of clients and needs no Docker access on the client; stdio suits clients that launch processes. |
| Authentication | Two static bearer tokens generated into `.env` (`MCP_READ_TOKEN`, `MCP_ADMIN_TOKEN`), checked by an ASGI middleware before the MCP protocol. | Simple to set up in every MCP client. Full OAuth would add an authorization server for a local training tool. |
| Authorization | Each administrative tool checks the caller's role from its own request headers (`ctx.headers`). | A reader can discover every tool but gets a clear error, instead of a confusing "tool not found". |
| Reads | Direct SQL as `qa_readonly`, in a read-only transaction, prepared (one statement only), with timeout and row cap. | Fast, and safe by construction: the guarantees come from PostgreSQL, not from parsing. |
| Writes | Never direct. Administrative tools call the backend API as `admin_user`. | One implementation of every rule: the backend validates, checks `behaviour:control` / `database:reset`, and audits (`X-Request-ID: mcp-…`). |
| Production | Administrative tools are force-disabled when `ENVIRONMENT=production`. | "Destructive operations only on a disposable training environment." |

Setup, tools and the security model in detail: [MCP_SETUP.md](MCP_SETUP.md).

## 13. Automation readiness and CI

| Piece | Where | Purpose |
|---|---|---|
| Stable test hooks | `data-testid` on every interactive element; business keys in ids (`cart-item-SPO-004`); `data-status` on badges | Locators that survive redesigns and data changes. |
| Seed fixtures | `automation/fixtures/seed-data.json` from `python -m app.cli export-fixtures` (reseeds the **`_test`** database, never the training data) | Tests read ids, prices and stock instead of hard-coding them. `make fixtures-check` fails CI when the seed changes without regenerating the file. |
| Deterministic start | Playwright global setup: `POST /admin/behaviour/reset-database` + `normal` profile | Every run starts from the same data and behaviour. |
| Example suites | `automation/` (Playwright 1.65, Newman 6) | API + database (58), UI (25), behaviour (8), Postman (29 requests). See [QA_TRAINING_SCENARIOS.md](QA_TRAINING_SCENARIOS.md). |
| Database checks | Through the SQL Practice API (`automation/tests/support/db.js`) | Tests verify stored data without PostgreSQL being exposed. |
| CI | `.github/workflows/ci.yml` | Job 1: ruff and the frontend build. Job 2: `make start`, then backend, MCP, fixture-drift, Playwright and Newman against the real Docker stack; uploads the Playwright report; prints service logs on failure. |

## Phase roadmap

| Phase | Scope | Status |
|---|---|---|
| 1 | Foundation: Docker Compose, PostgreSQL, FastAPI, React, migrations, authentication, seed data | ✅ Done |
| 2 | Business application: storefront, cart, checkout, orders, admin dashboard | ✅ Done |
| 3 | Complete API coverage, Swagger polish, SQL Practice + feature flag | ✅ Done |
| 4 | Persona behaviours, Behaviour Controller (slow / unstable / broken / clean), profiles, CLI controls, database reset API, Test Lab | ✅ Done |
| 5 | MCP server: database, application and administrative tools, token auth, stdio + HTTP | ✅ Done |
| 6 | Automation examples (Playwright JS: API, UI, database, behaviour; Postman collection), seed fixtures, CI (GitHub Actions) | ✅ Done |
| 7 | Documentation set (CONTRIBUTING, DEPLOYMENT), production overlay with Caddy/HTTPS, deploy preflight, backup and restore | ✅ Done |
