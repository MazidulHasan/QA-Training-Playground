# Contributing

Thanks for helping improve the QA Automation Training Playground. This project is a teaching
tool, so a change is only finished when it is **tested, documented and deterministic**: students
and their automation suites must get the same result every time.

## Set up

```bash
git clone https://github.com/<you>/QA-Training-Playground.git
cd QA-Training-Playground
make start                # Docker stack with seed data: http://localhost:8080
make automation-install   # Node.js 20+: Playwright + Chromium, Newman
make test-all             # every suite; must be green before you start
```

Windows: use Git Bash; `make` is optional (see [docs/DOCKER_SETUP.md](docs/DOCKER_SETUP.md#windows)).
Working on the code without Docker: [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md).

## Workflow

1. Create a branch from `main`: `feature/<short-name>` or `fix/<short-name>`.
2. Keep each pull request to one topic. Write commit messages in the imperative
   ("Add return window setting"), with the reason in the body when it is not obvious.
3. Run the checks below locally, then open a pull request. CI
   ([`.github/workflows/ci.yml`](.github/workflows/ci.yml)) runs lint, the frontend build and
   every suite against the real Docker stack. It must be green before merging.

## Checks

| Area | Command |
|---|---|
| Python style (backend and MCP) | `ruff check backend mcp-server && ruff format --check backend mcp-server` |
| Frontend types and build | `cd frontend && npm run build` |
| Backend tests (pytest, real PostgreSQL) | `make test-backend` |
| MCP server tests | `make test-mcp` |
| Seed fixtures up to date | `make fixtures-check` |
| End-to-end (API, UI, behaviour) | `make test-e2e` |
| Postman collection | `make test-postman` |

## Where things live

| You want to… | Look in |
|---|---|
| Add or change an API endpoint | `backend/app/api/v1/` (routes), `backend/app/schemas/` (request/response models), `backend/app/services/` (business rules) |
| Add a permission or role rule | `backend/app/core/permissions.py` |
| Add an error code | `backend/app/core/errors.py` (every error uses the standard body) |
| Change the database | `backend/app/models/`, then a migration (below) |
| Change the seed data | `backend/app/seed/data.py`, then `make fixtures` |
| Add a runtime setting or feature flag | `DEFAULT_SETTINGS` in `backend/app/services/settings_service.py` |
| Add an intentional defect or persona behaviour | `DEFECTS` / `PERSONA_BEHAVIOURS` in `backend/app/services/behaviour_service.py`, the hook in the service or component, and [docs/USER_PERSONAS.md](docs/USER_PERSONAS.md) |
| Add a CLI command | `backend/app/cli.py`, a `make` target in `Makefile`, [docs/CLI_COMMANDS.md](docs/CLI_COMMANDS.md) |
| Add a page or component | `frontend/src/pages/`, `frontend/src/components/`; API calls in `frontend/src/api/` |
| Add an MCP tool | `mcp-server/qa_mcp/server.py` and a test in `mcp-server/tests/` |
| Add an example test | `automation/tests/{api,ui,behaviour}/`; page objects in `automation/tests/pages/` |

The reasoning behind the structure is in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## Rules that keep the playground useful for training

**Determinism**
* Seed data is fixed: no `random` without a seed, no "now" in seed timestamps.
* After changing the seed, run `make fixtures` and commit `automation/fixtures/seed-data.json`
  (CI fails otherwise).
* Simulated behaviour (delays, failures, defects) must be switchable off: the `clean` profile
  turns every simulation and persona behaviour off.

**Testability**
* Every interactive element gets a `data-testid`. Put business keys in ids
  (`cart-item-SPO-004`), never list positions. Status badges expose `data-status`.
* Never rename or remove an existing test id or error code without updating the example
  suites and the docs: student suites depend on them.
* Errors use the standard body (`code`, `message`, `details`, `request_id`) with a specific
  `code`, so tests can assert on it.

**Security**
* Never commit `.env`, tokens, real credentials or dumps (`backups/` is ignored).
* New secrets go in `.env.example` **and** `.env.production.example` as `__GENERATE__`.
* Every new endpoint declares its permission; add a test for the `401` and `403` cases.
* SQL Practice and MCP stay restricted: no new grants for `qa_sql_practice` or `qa_readonly`
  on credential tables, and no DDL.
* Destructive operations check `destructive_operations_allowed` (always off when
  `ENVIRONMENT=production`).

**Line endings and scripts**
* `.gitattributes` forces LF. Shell scripts run inside Linux containers, so keep them LF and
  POSIX/bash, and mark them executable (`git update-index --chmod=+x scripts/<file>.sh`).

## Database migrations

The backend image contains a copy of the code (no bind mount), so generate the migration in
the running container and copy it out:

```bash
make build && make start  # the container must already have your model changes
docker compose exec -u root backend alembic revision --autogenerate -m "describe the change"
docker compose cp backend:/app/alembic/versions/<generated file>.py backend/alembic/versions/
```

Review the file before committing:

* Delete the `op.drop_table_comment(...)` lines that autogenerate adds for every table: table
  comments are defined in the migrations, not in the models.
* Autogenerate misses standalone sequences and some `CHECK` constraints; add them by hand.

Then `make build && make start` (the backend applies migrations and grants on start-up) and
`make reset-db` to check that a fresh seed still works.

Grants for the restricted roles are applied after every migration by
`backend/app/db/privileges.py`; update it when you add a table. Document the table in
[docs/DATABASE_SCHEMA.md](docs/DATABASE_SCHEMA.md).

## Documentation

Update the docs in the same pull request as the change:

| Change | Update |
|---|---|
| Endpoint, error code, request or response | Swagger descriptions in code, [docs/API_DOCUMENTATION.md](docs/API_DOCUMENTATION.md) |
| Table or column | [docs/DATABASE_SCHEMA.md](docs/DATABASE_SCHEMA.md) |
| `make` target or CLI command | [docs/CLI_COMMANDS.md](docs/CLI_COMMANDS.md), `make help` text |
| Persona, profile or defect | [docs/USER_PERSONAS.md](docs/USER_PERSONAS.md), [docs/QA_TRAINING_SCENARIOS.md](docs/QA_TRAINING_SCENARIOS.md) |
| MCP tool | [docs/MCP_SETUP.md](docs/MCP_SETUP.md) |
| Environment variable, service or port | [docs/DOCKER_SETUP.md](docs/DOCKER_SETUP.md), [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) |

## Pull request checklist

- [ ] One topic; the description says what changed and why.
- [ ] Tests added or updated (backend, MCP or automation), and all checks pass locally.
- [ ] New UI elements have `data-testid`s; no existing test id or error code was broken.
- [ ] Seed changes: `make fixtures` was run and `seed-data.json` is committed.
- [ ] Docs updated (table above).
- [ ] No secrets, `.env` files or dumps in the diff.

## Reporting problems

Open an issue with the steps to reproduce, the expected and actual result, and the
`X-Request-ID` of the failing response (the audit log at Admin › Audit log can be searched by
it). Check first that the behaviour is not one of the
[intentional defects or persona behaviours](docs/USER_PERSONAS.md).
