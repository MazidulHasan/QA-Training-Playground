# QA Automation Training Playground

A realistic, locally runnable e-commerce application built for teaching QA automation:
UI, API and database testing, personas with deliberate behaviours, configurable
slowness and failures, a SQL practice IDE, and an MCP server for AI agents.

> **Build status: Phase 3 of 7 (API and SQL Practice) is complete.** The storefront
> (catalogue, search, filters, cart, checkout, orders, cancellations, returns, reviews,
> account, addresses, notifications), the admin back office (dashboard, products,
> categories, inventory, orders, returns, users, reviews, payments, audit log, settings),
> the full REST API with Swagger docs, and the SQL Practice IDE work end to end. The
> Behaviour Controller and the MCP server arrive in later phases. See the
> [phase roadmap](docs/ARCHITECTURE.md#phase-roadmap).

## Quick start

**Prerequisites:** Docker Engine with Compose v2, and `make`. See
[docs/DOCKER_SETUP.md](docs/DOCKER_SETUP.md) to install Docker on Ubuntu.

```bash
make start
```

The first start builds the images (a few minutes), creates `.env` with random
secrets, runs migrations and loads the seed data. Then open:

| What | URL |
|---|---|
| Application | http://localhost:8080 |
| Swagger UI | http://localhost:8080/docs |
| ReDoc | http://localhost:8080/redoc |
| REST API base | http://localhost:8000/api/v1 |

## Demo accounts

Passwords come from `.env` (`DEMO_USER_PASSWORD`, `ADMIN_PASSWORD`) and are shown on the login page.

| Username | Behaviour |
|---|---|
| `standard_user` | Normal, predictable behaviour. Starts with an empty cart. |
| `locked_out_user` | Login is blocked: `403 ACCOUNT_LOCKED`. |
| `problem_user` | Logs in normally; problematic UI/data behaviour arrives in Phase 4. |
| `performance_glitch_user` | Logs in normally; slow responses arrive in Phase 4. |
| `error_user` | Logs in normally; controlled errors arrive in Phase 4. |
| `visual_user` | Logs in normally; visual inconsistencies arrive in Phase 4. |
| `admin_user` | Full administrative permissions. |
| `support_user` | Limited back-office permissions (support role). |

The seed also contains eight regular customers (for example `olivia_martin`, and
`ethan_davis`, whose account is deactivated) with addresses, orders, reviews and returns.

The back office is at http://localhost:8080/admin (log in as `admin_user`, or as
`support_user` to see the limited support view).

## What you can test

| Area | Highlights |
|---|---|
| Catalogue | Search, category tree (parent includes sub-categories), brand / price / rating / stock filters, 7 sort orders, pagination. All state is in the URL. |
| Cart | Backend-calculated totals, 10-per-item limit, stock limits, unavailable-item warnings. |
| Checkout | Saved or one-off address; card, PayPal or cash on delivery; `Idempotency-Key` replay; declined cards keep the cart. |
| Orders | History, detail, cancellation (restores stock, refunds), 30-day returns, verified-purchase reviews. |
| Back office | Dashboard, product CRUD, inventory with optimistic locking (`409 VERSION_CONFLICT`), order status workflow, return processing, user locking, review moderation, payments, audit log searchable by request id, runtime settings and feature flags. |
| API | 102 documented operations at <http://localhost:8080/docs> (Swagger) and `/redoc`, grouped by area, with a consistent error format. See [docs/API_DOCUMENTATION.md](docs/API_DOCUMENTATION.md). |
| SQL Practice | A database IDE at `/sql`: editor with highlighting (Ctrl/⌘+Enter runs), table explorer, structure and foreign-key viewer, result grid, timings, error positions, query history, and 17 auto-checked exercises from `SELECT` to `DELETE`. |

**Test cards** (any future expiry, any 3-digit CVC):

| Card number | Result |
|---|---|
| `4242 4242 4242 4242` | Approved |
| `4000 0000 0000 0002` | Declined (`402 PAYMENT_DECLINED`) |
| `4000 0000 0000 9995` | Declined: insufficient funds |
| `4000 0000 0000 0069` | Declined: expired card |
| `4000 0000 0000 0127` | Declined: incorrect CVC |

A number that fails the Luhn check returns `422 INVALID_CARD_NUMBER` and no order is created.
The business rules behind these flows are listed in
[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md#8-business-rules).

## SQL Practice

Log in (for example as `standard_user`) and open **SQL Practice** in the header. Queries
run against the real training data as a restricted database role, so you can practise
`SELECT`, `JOIN`, `GROUP BY`, subqueries and also `INSERT`/`UPDATE`/`DELETE`, while DDL,
`TRUNCATE`, privilege changes, multiple statements and access to password hashes are
blocked. Every statement has a timeout and a row limit. Tick **Dry run** to roll back a
write; `make reset-db` restores the original data.

```bash
make sql-off                                         # hide SQL Practice
make sql-on                                          # show it again
make setting KEY=sql_practice.read_only VALUE=true   # allow only reads
make settings                                        # see every setting
```

The security model is described in
[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md#9-sql-practice).

## Everyday commands

```bash
make start      # build if needed, start, wait until healthy
make status     # container state + health checks
make logs       # follow logs (make logs SERVICE=backend)
make stop       # stop everything, keep data
make restart
make reset-db   # back to the original seed data
make clean      # stop and delete volumes (asks first)
make sql-on     # enable SQL Practice (make sql-off disables it)
make help       # list every command
```

Full reference: [docs/CLI_COMMANDS.md](docs/CLI_COMMANDS.md).

## Project layout

```
backend/          FastAPI app, SQLAlchemy models, Alembic migrations, seed data, tests
frontend/         React + TypeScript + Vite + Tailwind SPA, served by nginx
infra/postgres/   Database role bootstrap (least-privilege roles)
scripts/          Shell scripts behind the Makefile
docs/             Architecture, schema, Docker and CLI documentation
ProjectBuilder/   The original project brief
```

## Documentation

* [Architecture and design decisions](docs/ARCHITECTURE.md)
* [API reference and conventions](docs/API_DOCUMENTATION.md)
* [Database schema](docs/DATABASE_SCHEMA.md)
* [Docker setup and troubleshooting](docs/DOCKER_SETUP.md)
* [CLI commands](docs/CLI_COMMANDS.md)
* [Development without Docker](docs/DEVELOPMENT.md)

## Running the tests

```bash
make test-backend   # 237 pytest tests against a real PostgreSQL test database
```
