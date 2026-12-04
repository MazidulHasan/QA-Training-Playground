# CLI commands

All commands run from the project root. `make help` prints this list.

## Available now

| Command | What it does |
|---|---|
| `make start` | Creates `.env` if needed, builds images, starts all services and waits until they are healthy (up to 5 min). Prints the URLs and demo logins. |
| `make stop` | Stops and removes the containers. **Database data is kept** (named volume). |
| `make restart` | `stop` then `start`. Picks up `.env` changes. |
| `make status` | Container state plus HTTP health checks (frontend, API, DB + migrations, nginx proxy) and the schema revision. |
| `make logs` | Follows logs of all services. `make logs SERVICE=backend` for one service. |
| `make reset-db` | Drops all data, re-runs migrations, re-applies role grants and loads the original seed data. Requires running services. |
| `make clean` | Stops services and **deletes the database volume** after typing `yes`. `make clean FORCE=1` skips the prompt. |
| `make build` | Rebuilds the images without starting them. |
| `make test-backend` | Runs the backend pytest suite inside the backend container (uses the separate `qa_playground_test` database). |
| `make psql` | `psql` session as the application role. |
| `make psql-practice` | `psql` session as the restricted SQL-practice role. Try `DROP TABLE orders;`. |
| `make sql-on` | Enables SQL Practice: the header link appears and `/api/v1/sql-practice/*` works. |
| `make sql-off` | Disables SQL Practice: the link disappears, `/sql` shows a "disabled" page and the API returns `403 FEATURE_DISABLED`. |
| `make settings` | Lists every runtime setting and feature flag with its current value; changed values are marked. |
| `make setting KEY=… VALUE=…` | Changes one setting. `VALUE` is JSON: `make setting KEY=sql_practice.read_only VALUE=true`, `make setting KEY=sql_practice.max_rows VALUE=200`. Invalid values are rejected with the reason. |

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

## Planned (later phases)

These need backend features that do not exist yet; they will be added together with those features:

| Command | Phase |
|---|---|
| `make slow-on [DELAY=2000]` / `make slow-off` / `make api-slow ENDPOINT=... DELAY=...` | 4: Behaviour Controller |
| `make chaos-on [FAILURE_RATE=20]` / `make chaos-off` | 4: Behaviour Controller |
| `make profile-normal|slow|unstable|broken|clean` | 4: Environment profiles |
