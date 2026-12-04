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

## 2. Services

| Service | Image | Host port | Networks | Notes |
|---|---|---|---|---|
| `postgres` | `postgres:16-alpine` | none | `db_net` | Data in the `postgres_data` volume. Roles are created on the first start by `infra/postgres/init/01-create-roles.sh`. |
| `backend` | built from `backend/` | `127.0.0.1:8000` | `db_net`, `app_net` | Waits for the DB, migrates, applies grants, seeds an empty DB, then serves the API. |
| `frontend` | built from `frontend/` | `127.0.0.1:8080` | `app_net` | nginx serves the React build and proxies `/api`, `/docs`, `/redoc`, `/openapi.json` to the backend. |

* `db_net` is an **internal** network: PostgreSQL cannot be reached from the host or the internet.
* Host ports are bound to `127.0.0.1`, so the stack is not exposed to your LAN.
* Start-up order is enforced with health checks: `postgres` healthy → `backend` ready → `frontend`.
* All services use `restart: unless-stopped`.

## 3. Configuration

`make start` creates `.env` from `.env.example` the first time, replacing each
`__GENERATE__` with a random 64-character secret. Edit `.env` to change ports,
token lifetimes or demo passwords, then run `make restart`.

| Variable | Default | Purpose |
|---|---|---|
| `FRONTEND_PORT` / `BACKEND_PORT` | 8080 / 8000 | Host ports |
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

## Troubleshooting

| Symptom | Fix |
|---|---|
| `Cannot talk to the Docker daemon` | `sudo systemctl start docker`; make sure your user is in the `docker` group (`groups`). |
| `port is already allocated` | Change `FRONTEND_PORT` / `BACKEND_PORT` in `.env`, then `make start`. |
| Backend stays `unhealthy` | `make logs SERVICE=backend`. A `password authentication failed` error means `.env` passwords changed after the first start: run `make clean`. |
| Login page shows no demo accounts | `SHOW_DEMO_CREDENTIALS=false` in `.env`. |
| UI loads but API calls fail | `make status`: check the "Proxy → API" line. |
| Want a completely fresh start | `make clean FORCE=1 && make start` |
