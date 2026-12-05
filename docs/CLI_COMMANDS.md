# CLI commands

All commands run from the project root. `make help` prints this list.

## Everyday and maintenance

| Command | What it does |
|---|---|
| `make start` | Creates `.env` if needed, builds images, starts all services and waits until they are healthy (up to 5 min). Prints the URLs and demo logins. |
| `make stop` | Stops and removes the containers. **Database data is kept** (named volume). |
| `make restart` | `stop` then `start`. Picks up `.env` changes. |
| `make status` | Container state plus HTTP health checks (frontend, API, DB + migrations, nginx proxy) and the schema revision. |
| `make logs` | Follows logs of all services. `make logs SERVICE=backend` for one service. |
| `make reset-db` | Drops all data, re-runs migrations, re-applies role grants and loads the original seed data, which also resets every setting (behaviour mode `normal`). Requires running services. Also available as **Admin › Behaviour › Reset database** and `POST /api/v1/admin/behaviour/reset-database`. |
| `make clean` | Stops services and **deletes the database volume** after typing `yes`. `make clean FORCE=1` skips the prompt. |
| `make backup` | Writes `backups/<db>-<UTC time>.dump` (`pg_dump` custom format, `chmod 600`) and keeps the newest `BACKUP_KEEP` (14). Safe while running. |
| `make restore FILE=backups/<file>.dump` | Replaces the database with a dump after you type `RESTORE` (`FORCE=1` skips). Takes a safety backup first, stops the backend and MCP server, recreates the database with its owner and grants, starts them again. |
| `make build` | Rebuilds the images without starting them. |
| `make test-backend` | Runs the backend pytest suite inside the backend container (uses the separate `qa_playground_test` database). |
| `make test-mcp` | Runs the MCP server tests inside the `mcp-server` container, against the running stack. Read-only except for behaviour settings, which are restored. |
| `make automation-install` | Installs the example suite in `automation/` (`npm ci`) and Chromium. Needs Node.js 20+. |
| `make test-e2e` | All Playwright projects (API + database, UI, behaviour). **Resets the database first**; `RESET_DB=false make test-e2e` keeps your data. |
| `make test-api` / `make test-ui` | Only the API + database project / only the browser project. |
| `make test-postman` | Runs the Postman collection with Newman. |
| `make fixtures` | Regenerates `automation/fixtures/seed-data.json` from the seed (reseeds the separate `_test` database, never the training data). |
| `make fixtures-check` | Fails if `seed-data.json` no longer matches the seed (run in CI). |
| `make test-all` | `test-backend`, `test-mcp`, `fixtures-check`, `test-e2e` and `test-postman`. |
| `make mcp-info` | Prints the MCP endpoint, the read and admin tokens, and ready-to-paste `claude mcp add` commands. See [MCP_SETUP.md](MCP_SETUP.md). |
| `make mcp-logs` | Follows the MCP server log: every tool call with its role, and rejected requests. |
| `make psql` | `psql` session as the application role. |
| `make psql-practice` | `psql` session as the restricted SQL-practice role. Try `DROP TABLE orders;`. |
| `make sql-on` | Enables SQL Practice: the header link appears and `/api/v1/sql-practice/*` works. |
| `make sql-off` | Disables SQL Practice: the link disappears, `/sql` shows a "disabled" page and the API returns `403 FEATURE_DISABLED`. |
| `make settings` | Lists every runtime setting and feature flag with its current value; changed values are marked. |
| `make setting KEY=… VALUE=…` | Changes one setting. `VALUE` is JSON: `make setting KEY=sql_practice.read_only VALUE=true`, `make setting KEY=sql_practice.max_rows VALUE=200`. Invalid values are rejected with the reason. |

## Deployment (VPS)

| Command | What it does |
|---|---|
| `make env-prod` | Creates `.env` from `.env.production.example`: random secrets, short random passwords, `ENVIRONMENT=training`, demo credentials hidden, production overlay on (`COMPOSE_FILE`). Refuses to overwrite an existing `.env`. |
| `make deploy` | Checks `.env` (real `DOMAIN` and `ACME_EMAIL`, no default passwords, server `ENVIRONMENT`), then builds and starts everything behind Caddy with HTTPS. Use it for updates too: `make backup && git pull && make deploy`. |

With the production `.env`, every other command (`make status`, `make logs SERVICE=caddy`,
`make reset-db`, …) works unchanged. Guide: [DEPLOYMENT.md](DEPLOYMENT.md).

## Behaviour Controller

These change how the running application behaves, for every user, without a restart (within one
second). They do the same as **Admin › Behaviour** and `/api/v1/admin/behaviour`, and every change
is audited. See [USER_PERSONAS.md](USER_PERSONAS.md) for what each mode and defect does.

| Command | What it does |
|---|---|
| `make behaviour` | Shows the mode and every slow, chaos, defect and persona setting. |
| `make profile PROFILE=normal\|slow\|unstable\|broken\|clean` | Applies a profile (replaces the whole configuration). Accepts `DELAY` and `FAILURE_RATE`. |
| `make profile-normal` | No simulation; persona behaviours on. |
| `make profile-slow [DELAY=1500]` | Every API response delayed by `DELAY` ms. |
| `make profile-unstable [FAILURE_RATE=20]` | `FAILURE_RATE`% of API requests fail with 500; 5% time out (504 after 10 s). |
| `make profile-broken` | Every intentional defect on. |
| `make profile-clean` | No simulation and persona behaviours off: the deterministic environment for automation runs. |
| `make slow-on [DELAY=1500]` | Delays every `/api` response by `DELAY` ms (keeps per-endpoint delays). |
| `make slow-off` | Removes every delay: global, API, database and per-endpoint. |
| `make api-slow ENDPOINT=/api/v1/products DELAY=3000` | Extra delay for one path prefix. `DELAY=0` removes it. |
| `make chaos-on [FAILURE_RATE=20] [TIMEOUT_RATE=5] [SEED=42]` | Intermittent `500`s (and `504` timeouts). `SEED` makes the sequence repeatable. |
| `make chaos-off` | Stops all failure injection, global and per-endpoint. |
| `make api-fail ENDPOINT=/api/v1/checkout RATE=50` | Failure rate for one path prefix. `RATE=0` removes it. |
| `make broken-on [DEFECTS=a,b]` | Turns on all defects, or only the listed keys. Unknown keys are rejected. |
| `make broken-off` | Turns every defect off. |
| `make personas-on` / `make personas-off` | Persona behaviours (problem_user, error_user, …) on or off. |

Each command prints the resulting configuration, for example:

```
$ make chaos-on FAILURE_RATE=20
mode:      unstable
slow:      global=0ms api=0ms db=0ms endpoints={}
chaos:     failure=20% timeout=0% (10000ms) endpoints={} after_processing=false seed=null
defects:   (none)
personas:  on (performance_glitch_delay_ms=3000)
```

A typical automation run: `make reset-db && make profile-clean`, run the suite, then switch
modes to practise flaky-test investigation.

Settings changes apply immediately (no restart): they are stored in the `application_settings`
table, which the backend reads on every request. The same changes can be made in
**Admin › Settings** or with `PUT /api/v1/admin/settings/{key}`, and all of them are audited
(`settings.updated`).

## Backend management commands

The scripts call these inside the backend container. You can run them yourself with
`docker compose exec backend python -m app.cli <command>`:

| Command | Purpose |
|---|---|
| `wait-for-db [--timeout 60]` | Wait until PostgreSQL accepts connections |
| `migrate` | `alembic upgrade head` + role grants |
| `seed [--if-empty]` | Load seed data (refuses to run if data exists unless `--if-empty`) |
| `reset-db --yes` | Drop everything and reseed (refused when `ENVIRONMENT=production`) |
| `status` | Print schema revision and seed state as JSON |
| `feature sql-practice\|registration\|reviews on\|off\|status` | Turn a feature flag on or off (`make sql-on` calls `feature sql-practice on`) |
| `settings [--category features\|sql_practice\|store\|behaviour]` | List settings |
| `set-setting KEY JSON_VALUE` | Change one setting, with the same validation as the API |
| `behaviour` | Print the Behaviour Controller configuration |
| `profile NAME [--delay MS] [--failure-rate PCT]` | Apply a profile |
| `slow on [--delay MS]` / `slow off` | API latency |
| `api-slow ENDPOINT MS` | Per-endpoint delay (0 removes) |
| `chaos on [--failure-rate PCT] [--timeout-rate PCT] [--seed N]` / `chaos off` | Failure injection |
| `api-fail ENDPOINT PCT` | Per-endpoint failure rate (0 removes) |
| `broken on [--defects a,b]` / `broken off` | Intentional defects |
| `personas on\|off` | Persona behaviours |
| `export-fixtures` | Reseed the `_test` database and print the seed fixtures as JSON (`make fixtures`) |
