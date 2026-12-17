# Running several branches side by side

This guide shows how to run `main` and one or more feature branches **at the same time**, each on its own localhost ports and with its own database. Use it to:

- compare the current product with a feature build;
- test a feature without disturbing the main environment;
- point automation or an AI agent at one specific build.

## 1. How it works

```
D:/.../GitProjects/
├── QA-Training-Playground/              ← main                    → http://localhost:8080
├── QA-Training-Playground-promotions/   ← feature/R1.1-promotions → http://localhost:8081
└── QA-Training-Playground-wishlist/     ← feature/R1.1-wishlist   → http://localhost:8082
```

- **Git worktrees.** Each extra folder is a *worktree*: a second checkout of the **same** repository. It has its own branch, but commits, branches and remotes are shared. Nothing is cloned twice.
- **One Docker Compose project per folder.** Each folder's `.env` sets its own `COMPOSE_PROJECT_NAME`. Docker therefore gives each folder separate containers, images, networks and a separate **database volume**, so test data created on one branch never appears in another.
- **Ports.** Each environment gets a port offset. Postgres is not published to the host, so it never clashes.

## 2. Environments for Release R1.1.0

| Environment | Branch | Folder | Storefront | Swagger | MCP | Compose project |
|---|---|---|---|---|---|---|
| **BASE** | `main` | `QA-Training-Playground` | http://localhost:8080 | http://localhost:8000/docs | http://localhost:8765/mcp | `qa-playground` |
| **PROMO** | `feature/R1.1-promotions` | `QA-Training-Playground-promotions` | http://localhost:8081 | http://localhost:8001/docs | http://localhost:8766/mcp | `qa-pg-promotions` |
| **WISH** | `feature/R1.1-wishlist` | `QA-Training-Playground-wishlist` | http://localhost:8082 | http://localhost:8002/docs | http://localhost:8767/mcp | `qa-pg-wishlist` |

The logins are the same everywhere: `standard_user` / `Playground@123` and `admin_user` / `Admin@123`, unless you changed them in `.env`. Each environment has its **own MCP tokens**; get them with `bash ./scripts/mcp-info.sh` **inside that folder**.

## 3. Before you start

- **Tools:** Docker Desktop running, plus Git Bash on Windows.
- **Disk space:** about **4–5 GB free** for each extra environment (images plus database), on the drive that holds Docker Desktop's data. Check it with `docker system df`.
- **Memory:** about **0.7 GB RAM** for each running environment. Stop the ones you are not using.

## 4. Set up an environment (once)

Run these commands in Git Bash, from the **main** folder (`QA-Training-Playground`).

```bash
git pull                                   # make sure main is current
git fetch origin                           # get the feature branches

# 1. Have a local branch (skip if it already exists locally)
git branch --track feature/R1.1-promotions origin/feature/R1.1-promotions

# 2. Create the worktree and its .env (name, port offset, branch)
./scripts/worktree-env.sh promotions 1 feature/R1.1-promotions

# 3. Build and start it
cd ../QA-Training-Playground-promotions
./scripts/start.sh
```

The first start builds the images, which takes a few minutes. Then open http://localhost:8081.

Repeat with `wishlist 2 feature/R1.1-wishlist` for the wishlist environment. With `make` installed, step 2 is `make worktree NAME=promotions OFFSET=1 BRANCH=feature/R1.1-promotions`.

**What the script does:**

1. Creates the folder `../QA-Training-Playground-<name>` on the branch.
2. Creates its `.env` with **freshly generated secrets**.
3. Sets `COMPOSE_PROJECT_NAME=qa-pg-<name>`, the three ports and `CORS_ORIGINS`.

It refuses a port offset that another worktree already uses. Running it again for the same worktree only re-applies those settings.

## 5. Everyday use

| I want to… | Do this |
|---|---|
| Start or stop one environment | `cd <folder>` then `./scripts/start.sh` / `docker compose down` (the data is kept) |
| See what is running | `docker ps --format "table {{.Names}}\t{{.Status}}\t{{.Ports}}"`; container names start with the project name |
| Get the latest code for a branch | `cd <folder>`, `git pull`, then `./scripts/start.sh` (rebuilds when the code changed) |
| Work on the branch | Edit and commit inside its folder as usual. `git push` publishes the branch |
| Reset that environment's data | `cd <folder>` then `./scripts/reset-db.sh` (affects only that environment) |
| Change a setting or behaviour | `cd <folder>` then `docker compose exec -T backend python -m app.cli <command>` (see [CLI_COMMANDS.md](CLI_COMMANDS.md)) |

> **Every command applies to the environment of the folder you are in.** That includes `start.sh`, `docker compose …`, `make …` and the app CLI. Check with `pwd` before resetting anything.

## 6. Point tests and tools at an environment

The existing automation reads `BASE_URL`; the default is http://localhost:8080.

```bash
cd automation
BASE_URL=http://localhost:8081 npx playwright test    # Playwright against PROMO
BASE_URL=http://localhost:8082 npm run postman        # Postman/Newman against WISH
```

- **Postman app:** duplicate the `local` environment and change `baseUrl` to `http://localhost:8081/api/v1`.
- **MCP client:** register each environment under its own name, e.g. `qa-playground-promo` → `http://localhost:8766/mcp`, using the tokens from that folder's `mcp-info.sh`.

## 7. Remove an environment

Run these from the **main** folder:

```bash
(cd ../QA-Training-Playground-promotions && docker compose down -v)   # -v also deletes its database volume
git worktree remove ../QA-Training-Playground-promotions
docker image prune -f                                                  # free the unused images
```

The branch itself is not deleted. Delete it only after it has been merged (Release Plan §7).

## 8. Troubleshooting

| Symptom | Cause | Fix |
|---|---|---|
| `fatal: '<branch>' is already checked out at …` | A branch can be checked out in only one folder | Use the existing folder, or `git worktree list` to see where it is |
| `Bind for 127.0.0.1:8081 failed: port is already allocated` | Another program or environment is using the port | Pick another offset: `./scripts/worktree-env.sh <name> <n> <branch>`, then restart |
| The page loads but API calls fail with a CORS error | `CORS_ORIGINS` does not include this port | Re-run `worktree-env.sh` for that environment, then `./scripts/start.sh` |
| Starting one environment restarts or rebuilds another | The two folders share a `COMPOSE_PROJECT_NAME` | Check `.env` in both folders; every folder needs its own name |
| `/bin/bash^M: bad interpreter` | Windows line endings in the scripts | See [DOCKER_SETUP.md → Windows](DOCKER_SETUP.md#windows) |
| Docker reports "no space left on device" | Images and volumes of several environments | `docker system df`, stop or remove unused environments, then `docker image prune -f` |

## 9. Related documents

- [Release R1.1.0 document pack](releases/R1.1.0/00-README.md): what each branch contains
- [Release, Branching & Environment Plan](releases/R1.1.0/06-Release-Branching-Environment-Plan.md): merge order and timeline
- [DOCKER_SETUP.md](DOCKER_SETUP.md): single-environment setup
