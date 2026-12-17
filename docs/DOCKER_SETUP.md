# Docker setup

## 1. Install Docker (Ubuntu)

```bash
sudo apt-get update
sudo apt-get install -y docker.io docker-compose-v2 make
sudo usermod -aG docker "$USER"   # run docker without sudo
newgrp docker                     # or log out and back in
docker compose version            # must print "Docker Compose version v2..."
```

On other systems, install Docker Desktop (macOS/Windows) or follow
https://docs.docker.com/engine/install/.

### Windows

1. Install [Docker Desktop](https://docs.docker.com/desktop/setup/install/windows-install/) (WSL 2 backend) and [Git for Windows](https://git-scm.com/download/win), which includes Git Bash.
2. Work in **Git Bash**. The repository's `.gitattributes` forces LF line endings, so the shell
   scripts run inside the Linux containers even when Git's `core.autocrlf` is `true`.
3. `make` is optional. Every target is a thin wrapper, so you can run the scripts directly:

   | `make` target | Without `make` (Git Bash, in the project folder) |
   |---|---|
   | `make start` / `stop` / `status` | `./scripts/start.sh` / `docker compose down` / `./scripts/status.sh` |
   | `make reset-db` | `./scripts/reset-db.sh` |
   | `make test-backend` / `test-mcp` | `docker compose exec -T backend python -m pytest -q` / `docker compose exec -T mcp-server python -m pytest -q` |
   | Behaviour and feature commands | `docker compose exec -T backend python -m app.cli <command>`, e.g. `... app.cli slow on --delay 2000` (see [CLI_COMMANDS.md](CLI_COMMANDS.md)) |
   | `make mcp-info` | `bash ./scripts/mcp-info.sh` |
   | `make test-e2e` / `test-postman` | `cd automation && npx playwright test` / `cd automation && npm run postman` |

   To get `make` itself: `winget install ezwinports.make`, then reopen Git Bash.
4. If you cloned before `.gitattributes` existed and see `/bin/bash^M: bad interpreter`, run
   `git rm --cached -r -q . && git reset --hard` (this discards uncommitted changes), then
   `make clean FORCE=1 && make start`.

## 2. Services

| Service | Image | Host port | Networks | Notes |
|---|---|---|---|---|
| `postgres` | `postgres:16-alpine` | none | `db_net` | Data in the `postgres_data` volume. Roles are created on the first start by `infra/postgres/init/01-create-roles.sh`. |
| `backend` | built from `backend/` | `127.0.0.1:8000` | `db_net`, `app_net` | Waits for the DB, migrates, applies grants, seeds an empty DB, then serves the API. |
| `frontend` | built from `frontend/` | `127.0.0.1:8080` | `app_net` | nginx serves the React build and proxies `/api`, `/docs`, `/redoc`, `/openapi.json` to the backend. |
| `mcp-server` | built from `mcp-server/` | `127.0.0.1:8765` | `db_net`, `app_net` | MCP server for AI agents: reads PostgreSQL as `qa_readonly`, calls the backend for administrative tools. See [MCP_SETUP.md](MCP_SETUP.md). |

* `db_net` is an **internal** network: PostgreSQL cannot be reached from the host or the internet.
* Host ports are bound to `127.0.0.1`, so the stack is not exposed to your LAN.
* Start-up order is enforced with health checks: `postgres` healthy → `backend` ready → `frontend` and `mcp-server`.
* All services use `restart: unless-stopped` and rotated JSON logs (10 MB × 3 files locally,
  × 5 on a server), so logs cannot fill the disk.
* On a server, `docker-compose.prod.yml` adds a `caddy` service (ports 80/443, automatic
  HTTPS) in front of `frontend`; see [DEPLOYMENT.md](DEPLOYMENT.md).

## 3. Configuration

`make start` creates `.env` from `.env.example` the first time, replacing each
`__GENERATE__` with a random 64-character secret. Edit `.env` to change ports,
token lifetimes or demo passwords, then run `make restart`. When a newer version adds
settings to `.env.example` (for example the MCP tokens), `make start` / `make env` appends the
missing keys to your existing `.env`, with fresh secrets, and leaves every other value alone.

| Variable | Default | Purpose |
|---|---|---|
| `FRONTEND_PORT` / `BACKEND_PORT` / `MCP_PORT` | 8080 / 8000 / 8765 | Host ports |
| `MCP_READ_TOKEN` / `MCP_ADMIN_TOKEN` | generated | MCP access tokens (`make mcp-info`); other `MCP_*` settings in [MCP_SETUP.md](MCP_SETUP.md#5-configuration) |
| `ENVIRONMENT` | `local` | `local`, `training` or `production` |
| `ACCESS_TOKEN_EXPIRE_MINUTES` | 30 | Access-token lifetime. Set it to 1 to practise session-expiry tests. |
| `REFRESH_TOKEN_EXPIRE_DAYS` | 7 | Refresh-token lifetime |
| `DEMO_USER_PASSWORD` / `ADMIN_PASSWORD` | see file | Persona passwords (seeded on reset) |
| `SHOW_DEMO_CREDENTIALS` | true | Show demo accounts on the login page |
| `ALLOW_DESTRUCTIVE_OPERATIONS` | true | Allows `reset-db`; always refused when `ENVIRONMENT=production` |

Changing a demo password affects new seeds only: run `make reset-db` afterwards.
Changing a **database** password after the first start requires `make clean`
(the roles were created with the old password).

## 4. Clean environment recreation

```bash
make reset-db         # keep containers, restore the original data (about 2 seconds)
make clean && make start   # remove everything including the volume, start from scratch
```

Both produce identical data: ids, order numbers and timestamps are deterministic.

To keep your own changes instead, take a snapshot and roll back to it later:

```bash
make backup                                   # backups/qa_playground-<UTC time>.dump
make restore FILE=backups/<file>.dump         # asks you to type RESTORE
```

## 5. Server deployment

The same images run on a VPS behind Caddy with HTTPS: `make env-prod`, set `DOMAIN` and
`ACME_EMAIL`, `make deploy`. Step-by-step guide for Hostinger (or any Ubuntu server):
[DEPLOYMENT.md](DEPLOYMENT.md).

## 6. Several branches side by side

Each checkout's `.env` sets its own `COMPOSE_PROJECT_NAME` and ports, and the image names include
the project name. Git worktrees of different branches can therefore run at the same time, each with
its own database:

```bash
./scripts/worktree-env.sh promotions 1 feature/R1.1-promotions   # or: make worktree NAME=promotions OFFSET=1 BRANCH=...
cd ../QA-Training-Playground-promotions && ./scripts/start.sh      # http://localhost:8081
```

Step-by-step guide: [PARALLEL_ENVIRONMENTS.md](PARALLEL_ENVIRONMENTS.md).

## Troubleshooting

| Symptom | Fix |
|---|---|
| `Cannot talk to the Docker daemon` | `sudo systemctl start docker`; make sure your user is in the `docker` group (`groups`). |
| `port is already allocated` | Change `FRONTEND_PORT` / `BACKEND_PORT` / `MCP_PORT` in `.env`, then `make start`. |
| `required variable MCP_READ_TOKEN is missing` | Your `.env` predates the MCP server: `make env`, then `make start`. |
| `/bin/bash^M: bad interpreter` (Windows) | Line endings: see [Windows](#windows), step 4. |
| Backend stays `unhealthy` | `make logs SERVICE=backend`. A `password authentication failed` error means `.env` passwords changed after the first start: run `make clean`. |
| Login page shows no demo accounts | `SHOW_DEMO_CREDENTIALS=false` in `.env`. |
| UI loads but API calls fail | `make status`: check the "Proxy → API" line. |
| Want a completely fresh start | `make clean FORCE=1 && make start` |
