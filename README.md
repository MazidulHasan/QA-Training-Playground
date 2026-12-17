# QA Automation Training Playground

A realistic, locally runnable e-commerce application built for teaching QA automation:
UI, API and database testing, personas with deliberate behaviours, configurable
slowness and failures, a SQL practice IDE, and an MCP server for AI agents.

> **Build status: all 7 phases are complete.** The storefront
> (catalogue, search, filters, cart, checkout, orders, cancellations, returns, reviews,
> account, addresses, notifications), the admin back office (dashboard, products,
> categories, inventory, orders, returns, users, reviews, payments, audit log, settings),
> the full REST API with Swagger docs, the SQL Practice IDE, the persona behaviours, the
> Behaviour Controller (slow / unstable / broken / clean profiles), the Test Lab and the
> MCP server for AI agents work end to end, with example Playwright and Postman suites and
> GitHub Actions CI, and a production setup for a VPS (Caddy with automatic HTTPS, backups).
> See the [phase roadmap](docs/ARCHITECTURE.md#phase-roadmap).

## Quick start

New here? Open the **[user guide](docs/USER_GUIDE.html)** in your browser for a step-by-step
walkthrough.

**Prerequisites:** Docker Engine with Compose v2, and `make`. See
[docs/DOCKER_SETUP.md](docs/DOCKER_SETUP.md) to install Docker on Ubuntu, or for
[Windows notes](docs/DOCKER_SETUP.md#windows) (Docker Desktop, Git Bash, no `make` needed).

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
| MCP server (AI agents) | http://localhost:8765/mcp (token: `make mcp-info`) |

## Demo accounts

Passwords come from `.env` (`DEMO_USER_PASSWORD`, `ADMIN_PASSWORD`) and are shown on the login page.

| Username | Behaviour |
|---|---|
| `standard_user` | Normal, predictable behaviour. Starts with an empty cart. |
| `locked_out_user` | Login is blocked: `403 ACCOUNT_LOCKED`. |
| `problem_user` | Sorting is ignored, cart quantity changes are silently dropped, every product has the same image and cards open the wrong product. |
| `performance_glitch_user` | Login, product pages and checkout take 3 seconds longer. |
| `error_user` | Removing a cart line and saving an address fail with `500`; card checkout fails with `502`. |
| `visual_user` | Deliberate visual inconsistencies on the storefront (logo, prices, buttons, cart badge). |
| `admin_user` | Full administrative permissions. |
| `support_user` | Limited back-office permissions (support role). |

Every behaviour is deterministic and is listed in [docs/USER_PERSONAS.md](docs/USER_PERSONAS.md).
The **clean** profile (`make profile-clean`) switches persona behaviours off.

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
| API | 111 documented operations at <http://localhost:8080/docs> (Swagger) and `/redoc`, grouped by area, with a consistent error format. See [docs/API_DOCUMENTATION.md](docs/API_DOCUMENTATION.md). |
| Behaviour Controller | **Admin › Behaviour**: profiles `normal`, `slow`, `unstable`, `broken` and `clean`; API, database and per-endpoint latency; injected `500`s and timeouts (optionally seeded and repeatable, or *after* the request was processed); ten intentional defects; persona switch; live list of simulated effects; database reset. Every affected response carries `X-Simulated-Behaviour`. |
| Test Lab | `/lab`: dynamic ids, delayed and disappearing elements, shuffled lists, late-enabled buttons and live API data, each with stable test ids and a `?seed=` for repeatable runs. |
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

## Behaviour Controller

Make the application slow, unstable or broken without touching the code. Changes apply within a
second, for every user, and are audited. The same controls are in **Admin › Behaviour**.

```bash
make profile-clean                                  # deterministic: no simulation, personas off
make slow-on DELAY=2000                             # every API response +2 s
make api-slow ENDPOINT=/api/v1/products DELAY=3000  # one endpoint +3 s
make chaos-on FAILURE_RATE=20                       # 20% of API calls fail with 500
make chaos-on FAILURE_RATE=50 SEED=42               # ...in a repeatable order
make broken-on                                      # all ten intentional defects
make profile-normal                                 # back to normal
make behaviour                                      # what is on right now
```

Profiles, defects and personas: [docs/USER_PERSONAS.md](docs/USER_PERSONAS.md).

## Test automation

Example suites in [`automation/`](automation/README.md) test the same workflows through the UI,
the API and the database, against a freshly reset database:

```bash
make automation-install   # once (Node.js 20+): npm ci + Chromium
make test-e2e             # 91 Playwright tests: API + database, UI, behaviour modes (~35 s)
make test-postman         # Postman collection via Newman: 29 requests, 88 assertions
```

Known values (users, SKUs, prices, stock, order numbers, test cards) come from
[`automation/fixtures/seed-data.json`](automation/fixtures/seed-data.json), generated from the
seed with `make fixtures`. Every scenario from UI login to race conditions is mapped to a test
or an exercise in [docs/QA_TRAINING_SCENARIOS.md](docs/QA_TRAINING_SCENARIOS.md).

## AI agents (MCP)

An MCP server lets AI agents such as Claude Code explore the schema, run read-only SQL, list
the REST endpoints and, with the admin token, switch slow/chaos modes or reset the database.

```bash
make mcp-info     # endpoint, tokens and the exact `claude mcp add ...` commands
```

```bash
claude mcp add --transport http qa-playground http://localhost:8765/mcp   --header "Authorization: Bearer <MCP_READ_TOKEN>"
```

20 tools, two roles (read-only and admin), stdio and HTTP, examples for Claude Code, Claude
Desktop, VS Code and Cursor: [docs/MCP_SETUP.md](docs/MCP_SETUP.md).

## Everyday commands

```bash
make start      # build if needed, start, wait until healthy
make status     # container state + health checks
make logs       # follow logs (make logs SERVICE=backend)
make stop       # stop everything, keep data
make restart
make reset-db   # back to the original seed data
make clean      # stop and delete volumes (asks first)
make backup    # dump the database to backups/ (make restore FILE=... rolls back)
make sql-on     # enable SQL Practice (make sql-off disables it)
make help       # list every command
```

Full reference: [docs/CLI_COMMANDS.md](docs/CLI_COMMANDS.md). Something not working? `make status`,
then the troubleshooting tables in [docs/DOCKER_SETUP.md](docs/DOCKER_SETUP.md#troubleshooting)
(local) and [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md#10-troubleshooting) (server).

## Deploy to a server

Run the playground for a class on a Hostinger VPS (or any Ubuntu server) at
`https://playground.yourdomain.com`:

```bash
make env-prod     # .env with generated secrets and passwords; then set DOMAIN and ACME_EMAIL
make deploy       # checks the settings, builds, starts behind Caddy with automatic HTTPS
```

Only HTTPS is public; the database is never exposed, demo passwords are hidden, admin
features need the admin login, and MCP is reached through an SSH tunnel unless you publish it.
Server preparation, DNS, backups, cron jobs and troubleshooting:
[docs/DEPLOYMENT.md](docs/DEPLOYMENT.md).

## Project layout

```
backend/          FastAPI app, SQLAlchemy models, Alembic migrations, seed data, tests
frontend/         React + TypeScript + Vite + Tailwind SPA, served by nginx
mcp-server/       MCP server for AI agents (official Python SDK), with its tests
automation/       Example Playwright (UI, API, database) and Postman suites, seed fixtures
.github/workflows CI: lint, build, then every suite against the Docker stack
infra/postgres/   Database role bootstrap (least-privilege roles)
infra/caddy/      Reverse proxy with automatic HTTPS for server deployments
scripts/          Shell scripts behind the Makefile
docs/             Architecture, schema, Docker and CLI documentation
ProjectBuilder/   The original project brief
```

## Documentation

* **[User guide](docs/USER_GUIDE.html)**: start here. A step-by-step guide for everyone, from
  installation to a 15-minute tour, testing, automation and troubleshooting. Open the file in a
  browser; it works offline.
* [Architecture and design decisions](docs/ARCHITECTURE.md)
* [API reference and conventions](docs/API_DOCUMENTATION.md)
* [Database schema](docs/DATABASE_SCHEMA.md)
* [Docker setup and troubleshooting](docs/DOCKER_SETUP.md)
* [Running several branches side by side](docs/PARALLEL_ENVIRONMENTS.md) (main on :8080, feature branches on :8081, :8082, …)
* [Release R1.1.0 documents](docs/releases/R1.1.0/00-README.md): BRD, FRS, technical design, test plan, RTM, release plan
* [Deployment to a VPS (Hostinger), backups and operations](docs/DEPLOYMENT.md)
* [CLI commands](docs/CLI_COMMANDS.md)
* [User personas, behaviour modes and defects](docs/USER_PERSONAS.md)
* [MCP server setup for AI agents](docs/MCP_SETUP.md)
* [QA training scenarios](docs/QA_TRAINING_SCENARIOS.md) and the [automation examples](automation/README.md)
* [Development without Docker](docs/DEVELOPMENT.md)
* [Contributing](CONTRIBUTING.md)

## Running the tests

```bash
make test-backend   # 277 pytest tests against a real PostgreSQL test database
make test-mcp       # 54 MCP server tests against the running stack
make test-e2e       # 91 Playwright tests (resets the database)
make test-postman   # Postman collection through Newman
make test-all       # all of the above, plus the seed-fixture drift check
```

The same runs on every push and pull request in GitHub Actions
([`.github/workflows/ci.yml`](.github/workflows/ci.yml)).
