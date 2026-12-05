# Deployment (Hostinger VPS or any Linux server)

This guide puts the playground on a public HTTPS address, for example
`https://playground.yourdomain.com`, so students can use it without installing anything. It
uses the same Docker images as local development plus a small production overlay:

```
Internet ──443/80──► caddy (automatic HTTPS) ──► frontend nginx ──► backend ──► postgres
                         │                       (React build,      (FastAPI)   (internal network,
                         └─ /mcp (optional) ──►   proxies /api)                   never exposed)
                            mcp-server
```

| File | Purpose |
|---|---|
| `docker-compose.prod.yml` | Adds Caddy on ports 80/443, builds images without test tooling, sets memory limits. |
| `infra/caddy/Caddyfile` | HTTPS certificate (Let's Encrypt), HTTP→HTTPS redirect, HSTS, compression, JSON access log, optional `/mcp` route. |
| `.env.production.example` | Server settings: domain, generated passwords and secrets, `training` mode, demo passwords hidden. |
| `scripts/deploy.sh` | `make deploy`: refuses to start with unsafe or unfinished settings, then builds and starts. |
| `scripts/backup-db.sh`, `scripts/restore-db.sh` | `make backup`, `make restore`. |

Everything below was rehearsed end to end with `DOMAIN=localhost` (see [Rehearse locally](#11-rehearse-locally)).

## 1. Choose a server

| Resource | Needed | Notes |
|---|---|---|
| CPU / RAM | 1 vCPU, 4 GB (Hostinger **KVM 1** or larger) | The running stack uses about 250 MB; the memory limits add up to 1.7 GB. Building the images is the heaviest step. |
| Disk | 10 GB free | Images about 1 GB, database and backups a few MB. |
| OS | Ubuntu 24.04 LTS | In hPanel choose the plain **Ubuntu 24.04** template (or the one with Docker preinstalled). |

Workers: the backend runs one uvicorn worker on purpose. Behaviour settings are cached
in-process and seeded chaos must produce the same failure sequence for everyone, which
several worker processes would break. One worker easily serves a class.

## 2. Point a domain at the server

In hPanel open **Domains › DNS / Nameservers** for your domain and add:

| Type | Name | Points to | TTL |
|---|---|---|---|
| `A` | `playground` (or `@` for the bare domain) | the VPS IPv4 address (hPanel › VPS › Overview) | 300 |
| `AAAA` (optional) | `playground` | the VPS IPv6 address | 300 |

Check it from your computer before deploying (Caddy needs it to obtain the certificate):

```bash
nslookup playground.yourdomain.com     # must print the VPS address
```

## 3. Prepare the server (once)

Log in as root (`ssh root@<vps-ip>`, password from hPanel, or the hPanel browser terminal):

```bash
# Updates and a non-root user for running the playground
apt-get update && apt-get -y upgrade
apt-get install -y git make ufw unattended-upgrades
adduser qa                      # choose a password
usermod -aG sudo qa

# Firewall: SSH, HTTP and HTTPS only
ufw allow OpenSSH
ufw allow 80/tcp
ufw allow 443/tcp
ufw allow 443/udp               # HTTP/3
ufw enable

# Docker Engine + Compose v2 (official repository)
curl -fsSL https://get.docker.com | sh
usermod -aG docker qa
```

If hPanel's **VPS › Firewall** feature is enabled for the server, allow TCP 22, 80, 443
(and UDP 443) there too: it filters traffic before it reaches `ufw`.

Docker publishes ports past `ufw`. That is safe here because the only ports published on
all interfaces are Caddy's 80 and 443; the frontend (8080), backend (8000) and MCP (8765)
ports are bound to `127.0.0.1` and PostgreSQL has no port at all.

Recommended: copy your SSH key (`ssh-copy-id qa@<vps-ip>` from your computer), then set
`PasswordAuthentication no` in `/etc/ssh/sshd_config` and `systemctl restart ssh`. Test a
new key-based login in a second terminal before closing the first one.

Small servers: if the image build is killed for lack of memory, add swap:
`fallocate -l 2G /swapfile && chmod 600 /swapfile && mkswap /swapfile && swapon /swapfile && echo '/swapfile none swap sw 0 0' >> /etc/fstab`.

## 4. Deploy

As the `qa` user (`ssh qa@<vps-ip>`):

```bash
sudo mkdir -p /opt/qa-playground && sudo chown qa: /opt/qa-playground
git clone https://github.com/<you>/QA-Training-Playground.git /opt/qa-playground
cd /opt/qa-playground

make env-prod          # creates .env with random secrets and passwords
nano .env              # set DOMAIN and ACME_EMAIL; review ENVIRONMENT and MCP_PUBLIC
make deploy            # checks .env, builds, starts, waits until healthy (5-10 minutes the first time)
```

`make deploy` refuses to start while `DOMAIN` or `ACME_EMAIL` still hold the example values,
while a password is one of the public defaults (`Admin@123`, `Playground@123`), or while
`ENVIRONMENT` is `local`. It warns if demo credentials are shown or MCP is public.

Open `https://playground.yourdomain.com`. The first request can take a few seconds while
Caddy obtains the certificate.

## 5. Accounts and passwords

```bash
grep -E '^(DEMO_USER_PASSWORD|ADMIN_PASSWORD)=' .env
```

* `DEMO_USER_PASSWORD`: every persona (`standard_user`, `problem_user`, `error_user`, …).
  Share it with students.
* `ADMIN_PASSWORD`: `admin_user` and `support_user`. Keep it for instructors.
* `SHOW_DEMO_CREDENTIALS=false` keeps both off the login page.

Passwords are applied when the database is seeded. To change them: edit `.env`, then
`make backup && make reset-db` (the reset reseeds and **deletes** all data).

Students can also register their own accounts at `/register`.

## 6. What is public and what is protected

| Area | Access on the server |
|---|---|
| Storefront, `/lab`, Swagger UI (`/docs`), ReDoc | Public, like any shop. |
| Cart, checkout, orders, account | Logged-in users. |
| SQL Practice (`/sql`) | Logged-in users with `sql_practice:use` (customers and support). Restricted DB role, timeouts and row limits. Turn it off with `make sql-off` or allow reads only with `make setting KEY=sql_practice.read_only VALUE=true`. |
| Back office, Behaviour Controller, settings, database reset | `admin_user` (permission-checked on every API call). The reset additionally needs `ALLOW_DESTRUCTIVE_OPERATIONS=true` and is refused when `ENVIRONMENT=production`. |
| MCP server | Not published by default: reach it through an SSH tunnel ([section 9](#9-ai-agents-mcp-on-the-server)). Always needs a bearer token. |
| PostgreSQL | Never reachable from outside: internal Docker network, no port. |

### `training` or `production`?

| `ENVIRONMENT` | Use it for | Effect |
|---|---|---|
| `training` (template default) | A class or workshop | Every feature on, protected by logins and roles as above. |
| `production` | A public showcase nobody should be able to change | SQL Practice off, database reset refused, MCP administrative tools off, whatever the other settings say. |

Because registration is open, anyone who registers on a `training` server can use SQL Practice
to change the shared data (by design: students practise `UPDATE` and `DELETE`). For a public
server, consider read-only SQL, or a nightly reset (next section).

## 7. Operations

| Task | Command (in `/opt/qa-playground`) |
|---|---|
| Status and health checks | `make status`, or `curl -s https://<domain>/api/v1/health/ready` |
| Logs | `make logs` · `make logs SERVICE=caddy` (JSON access log, tokens redacted) · `make logs SERVICE=backend` |
| Update to the latest version | `make backup && git pull && make deploy` (migrations run automatically) |
| Restart / stop | `make restart` · `make stop` (data is kept) |
| Reset the training data | `make reset-db` |
| Change a behaviour mode for a lesson | `make profile-slow`, `make chaos-on FAILURE_RATE=20`, … (or Admin › Behaviour) |

Logs are rotated by Docker (10 MB × 5 files per service), so they cannot fill the disk.
Every service has a health check and `restart: unless-stopped`, so the stack comes back after
a reboot or a crash. For outside monitoring, point an uptime checker at
`https://<domain>/api/v1/health/ready`.

### Scheduled jobs

`crontab -e` as `qa`:

```cron
# Daily backup at 02:00, keeps the newest BACKUP_KEEP dumps (default 14)
0 2 * * * cd /opt/qa-playground && bash ./scripts/backup-db.sh >> "$HOME/qa-playground-cron.log" 2>&1
# Optional, for public training servers: fresh seed data every night at 03:00
0 3 * * * cd /opt/qa-playground && bash ./scripts/reset-db.sh >> "$HOME/qa-playground-cron.log" 2>&1
```

## 8. Backup and restore

```bash
make backup                                              # backups/qa_playground-<UTC time>.dump
make restore FILE=backups/qa_playground-20261205-020000.dump   # asks you to type RESTORE
```

* Backups are `pg_dump` custom-format archives with the database owner and grants. Files are
  `chmod 600` because they contain password hashes.
* `make restore` first takes a safety backup, stops the backend and MCP server, recreates the
  database from the file and starts everything again. The database roles must already exist,
  which they do on any server started with `make deploy`.
* Keep copies off the server, for example from your computer:
  `scp 'qa@<vps-ip>:/opt/qa-playground/backups/*.dump' ./qa-backups/`. Hostinger VPS
  snapshots (hPanel › VPS › Snapshots & Backups) are a useful second layer.
* Moving to a new server: deploy there (sections 3–4), copy a dump into `backups/`, then
  `make restore FILE=...`.

Persistent data lives in Docker volumes: `postgres_data` (the database) and `caddy_data`
(certificates; keeping it avoids Let's Encrypt rate limits). `make clean` deletes them.

## 9. AI agents (MCP) on the server

**Recommended: SSH tunnel.** Nothing extra is exposed:

```bash
# On your computer; keep it open while you work
ssh -N -L 8765:127.0.0.1:8765 qa@<vps-ip>
# Then configure the client exactly as for a local installation, with the server's token:
claude mcp add --transport http qa-playground-server http://localhost:8765/mcp \
  --header "Authorization: Bearer <MCP_READ_TOKEN from the server's .env>"
```

**Optional: public endpoint.** Set `MCP_PUBLIC=true` in `.env` and `make deploy`. Caddy then
forwards `https://<domain>/mcp` to the MCP server (otherwise that path answers 404). Requests
still need `MCP_READ_TOKEN` or `MCP_ADMIN_TOKEN`; the domain is added to the MCP host
allow-list automatically. Give students the read token only.

```bash
claude mcp add --transport http qa-playground https://<domain>/mcp \
  --header "Authorization: Bearer <MCP_READ_TOKEN>"
```

## 10. Troubleshooting

| Symptom | Check |
|---|---|
| `make deploy` lists problems | Fix each line in `.env`; it checks before building anything. |
| Browser shows a certificate error / Caddy log says `challenge failed` | DNS must point to this server (`nslookup`), ports 80 and 443 must be open in `ufw` **and** the hPanel firewall. Fix it, then `docker compose restart caddy`. After many failures Let's Encrypt pauses for an hour. |
| `port is already allocated` for 80 or 443 | Another web server came with the template: `sudo systemctl disable --now apache2 nginx`. |
| `502 Bad Gateway` | `make status`; usually the frontend or backend is still starting or unhealthy (`make logs SERVICE=backend`). |
| Image build is killed (`exit code 137`) | Not enough memory: add swap (section 3). |
| SQL Practice menu missing | `ENVIRONMENT=production`, or the feature flag is off (`make sql-on`). |
| `Refusing to reset` | `ALLOW_DESTRUCTIVE_OPERATIONS=false` or `ENVIRONMENT=production`. |
| MCP over HTTPS answers `421` | The `Host` is not allowed: `MCP_ALLOWED_HOSTS` overrides the `DOMAIN` default; include your domain. |

## 11. Rehearse locally

You can run the production overlay on your own machine before renting a server. Use a
separate copy of the project, so your local `.env` and data are untouched:

```bash
make env-prod
# in .env: DOMAIN=localhost, ACME_EMAIL=you@yourdomain.com, COMPOSE_PROJECT_NAME=qa-prodtest,
#          HTTP_PORT=18081, HTTPS_PORT=18443, FRONTEND_PORT=18080, BACKEND_PORT=18000, MCP_PORT=18765
make deploy
curl -k https://localhost:18443/api/v1/health      # Caddy uses its own local CA for localhost
docker compose down -v                              # remove the rehearsal completely
```
