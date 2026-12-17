# Release, Branching and Environment Plan

**Release R1.1.0 "Shopper Engagement"**

| Field | Value |
|---|---|
| Document ID | QAP-R1.1-RP |
| Version | 0.9 (Draft for review) |
| Author (role) | Release Manager |
| Reviewer (role) | Tech Lead |
| Jira | MJ-61 (epic), MJ-78 (environments), MJ-80 (cut-over) |
| Target version | `v1.1.0`, 29 Jan 2027 |

---

## 1. Release content

| Feature | Epic | Branch | Flag(s) |
|---|---|---|---|
| F1 Coupon Codes | MJ-62 | `feature/R1.1-promotions` | `features.coupons_enabled` |
| F2 Loyalty Rewards | MJ-62 | `feature/R1.1-promotions` | `features.loyalty_enabled` |
| F3 Wishlist with alerts | MJ-63 | `feature/R1.1-wishlist` | `features.wishlist_enabled` |

## 2. Branching strategy

```
main ──●────────────────────────────●─────────────────●──────────● v1.1.0
       │  (MJ-78 compose change)    ▲ squash-merge    ▲ merge    ▲ tag
       │                            │ 15 Jan          │ 22 Jan
       ├── feature/R1.1-wishlist ───┘                 │
       │                                              │
       └── feature/R1.1-promotions ───────── rebase onto main (after wishlist) ──┘
```

- **Short-lived feature branches** from `main`, one per *independently shippable* unit of work.
- **F1 and F2 share one branch** because they change the same code path:
  - `calculate_totals` discount
  - `order_service.checkout`
  - `CheckoutPage`
  - the `orders` table

  They also share one business rule (stacking). Splitting them would give guaranteed conflicts and would leave the stacking rule untestable on either branch alone.
- **F3 has its own branch** because it is independent: it can ship or slip without affecting promotions.
- **Branch naming:** `feature/R<release>-<scope>`. **Commit messages** start with the Jira key, e.g. `MJ-65: apply coupon at checkout`, so Jira's Development panel links the commits.
- **Integration rhythm:** each feature branch is rebased on `main` at least twice a week to surface conflicts early.
- **Branch protection on `main`:** CI must be green, and one review is required.

## 3. Merge order and rationale

| Order | Branch | Date | Why this order |
|---|---|---|---|
| 1 | `feature/R1.1-wishlist` | 15 Jan 2027 | Smaller, lower-risk change. Merging it first gives `main` a stable base for the larger rebase. |
| 2 | `feature/R1.1-promotions` | 22 Jan 2027 | Riskier (money). Rebased onto `main` with the wishlist already in, then the full regression runs on the combination. |

## 4. Parallel local environments (MJ-78)

The goal is to run `main` and both feature branches **at the same time** on one machine, each on its own localhost port with its own database.

### 4.1 Port and resource map

| Env | Branch | Folder (git worktree) | `COMPOSE_PROJECT_NAME` | Frontend | API / Swagger | MCP | Postgres volume |
|---|---|---|---|---|---|---|---|
| **BASE** | `main` | `QA-Training-Playground` | `qa-playground` | http://localhost:8080 | http://localhost:8000/docs | :8765 | `qa-playground_postgres_data` |
| **PROMO** | `feature/R1.1-promotions` | `QA-Training-Playground-promotions` | `qa-pg-promotions` | http://localhost:8081 | http://localhost:8001/docs | :8766 | `qa-pg-promotions_postgres_data` |
| **WISH** | `feature/R1.1-wishlist` | `QA-Training-Playground-wishlist` | `qa-pg-wishlist` | http://localhost:8082 | http://localhost:8002/docs | :8767 | `qa-pg-wishlist_postgres_data` |

Postgres is not published to the host (it lives on the internal `db_net`), so the three databases never clash on port 5432.

### 4.2 Why git worktrees

A worktree is a second checkout of the **same repository** in another folder. Each folder holds a different branch at the same time, so all three stacks can run together. Switching branches in one folder would stop the previous build. Commits made in any worktree go into the same repository.

### 4.3 Required change on `main` first

`docker-compose.yml` currently uses fixed image tags (`qa-playground/backend:local`), so a build on one branch overwrites another's image. The change is one line per service:

```yaml
# before
image: qa-playground/backend:local
# after
image: ${COMPOSE_PROJECT_NAME:-qa-playground}/backend:local
```

The same applies to `frontend` and `mcp-server`. For BASE nothing changes, because the default project name is unchanged.

### 4.4 Set-up procedure (after MJ-78 is merged)

The commands below are for Git Bash on the Windows laptop, which has no `make`. Where `make` is available, `make worktree NAME=promotions OFFSET=1 BRANCH=feature/R1.1-promotions` does the same. The step-by-step guide for everyone is [docs/PARALLEL_ENVIRONMENTS.md](../../PARALLEL_ENVIRONMENTS.md).

```bash
# from the main folder
git branch feature/R1.1-promotions main
git branch feature/R1.1-wishlist  main
./scripts/worktree-env.sh promotions 1 feature/R1.1-promotions   # → ../QA-Training-Playground-promotions, ports 8081/8001/8766
./scripts/worktree-env.sh wishlist   2 feature/R1.1-wishlist      # → ../QA-Training-Playground-wishlist,   ports 8082/8002/8767

./scripts/start.sh                                                # BASE
(cd ../QA-Training-Playground-promotions && ./scripts/start.sh)   # PROMO
(cd ../QA-Training-Playground-wishlist   && ./scripts/start.sh)   # WISH
```

`scripts/worktree-env.sh`:

1. Runs `git worktree add`.
2. Reuses `scripts/ensure-env.sh` to create the worktree's `.env` with fresh secrets.
3. Writes these values into that `.env`:

```dotenv
COMPOSE_PROJECT_NAME=qa-pg-promotions
FRONTEND_PORT=8081
BACKEND_PORT=8001
MCP_PORT=8766
CORS_ORIGINS=http://localhost:8081,http://127.0.0.1:8081
# + freshly generated secrets (never copied between environments)
```

### 4.5 Resource budget

| Item | Per stack | 3 stacks |
|---|---|---|
| Images (backend, frontend, mcp) | ≈ 1.2 GB | ≈ 3.6 GB |
| Postgres volume (seeded) | ≈ 60 MB | ≈ 180 MB |
| RAM (idle) | ≈ 700 MB | ≈ 2.1 GB |

Disk space is limited on the development laptop; see RAID R-04. Before setting up, check free space on the drive that holds Docker Desktop's disk image. Run `docker image prune -f` after rebuilds, and stop stacks that are not in use (`docker compose stop` in that folder).

## 5. Database migration chain

| Revision | Branch | `down_revision` on branch | `down_revision` on `main` after merge |
|---|---|---|---|
| `0003_wishlist` | wishlist | `0002` | `0002` (unchanged; merges first) |
| `0004_promotions` | promotions | `0002` | **`0003_wishlist`** (re-pointed during the rebase) |

After the rebase, `alembic heads` must show exactly **one** head. CI runs `alembic upgrade head` on a clean database and on a seeded one.

## 6. Timeline

| Date | Milestone | Gate |
|---|---|---|
| 17 Dec 2026 | Document pack drafted; Jira backlog created | — |
| 21 Dec 2026 | BRD and FRS baselined | PO sign-off |
| 22 Dec 2026 | MJ-78 merged; branches and worktrees created | 3 stacks healthy |
| 08 Jan 2027 | Code complete on both branches | Unit tests green |
| 12 Jan 2027 | WISH branch QA complete | Branch exit |
| 15 Jan 2027 | Wishlist merged to `main` | CI green |
| 19 Jan 2027 | PROMO branch QA complete | Branch exit |
| 22 Jan 2027 | Promotions rebased and merged | CI green, one Alembic head |
| 22–26 Jan 2027 | Integration regression + UAT on BASE | Test Plan §10 |
| 27 Jan 2027 | Go/No-Go | 09-Go-No-Go checklist |
| 29 Jan 2027 | Tag `v1.1.0`, flags on, release notes published | — |

## 7. Deployment and rollback

1. **Back up:** `make backup`.
2. **Deploy:** `git pull`, then `./scripts/start.sh` (or `make start`). The backend's `entrypoint.sh` runs `app.cli migrate` (Alembic upgrade + grants) on start.
3. **Smoke test** with the flags still **off**: the existing behaviour must be unchanged.
4. **Switch on** the flags one at a time:
   - `make setting KEY=features.wishlist_enabled VALUE=true`
   - then coupons
   - then loyalty
5. **Rollback:**
   - **Level 1:** switch the flag off (seconds, no data loss).
   - **Level 2:** `git checkout v1.0` and `alembic downgrade 0002`.
   - **Level 3:** `make restore FILE=<pre-release backup>`.

## 8. Communication

| When | What | To |
|---|---|---|
| Each milestone | Jira epic comment + status change | Team |
| Go/No-Go | Checklist result | Steering (PO, Tech Lead, QA Lead) |
| Release | `08-Release-Notes.md` as the GitHub release text | All users and trainees |
