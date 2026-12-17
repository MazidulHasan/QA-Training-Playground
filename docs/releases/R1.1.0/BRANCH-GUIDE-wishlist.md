# Branch guide: `feature/R1.1-wishlist`

| | |
|---|---|
| Release | R1.1.0 "Shopper Engagement" (target 29 Jan 2027) |
| Feature | **F3 Wishlist with Price-Drop and Back-in-Stock Alerts** |
| Jira epic | MJ-63, stories MJ-72 to MJ-74, tasks MJ-75 and MJ-76 |
| Created from | `main` @ `1a70f43` on 17 Dec 2026 |
| Merges | **First**, squash-merged into `main` (planned 15 Jan 2027) |
| Status | **In progress**: branch opened; implementation not started |

> **Illustrated user guide:** [user-guide/wishlist/index.html](user-guide/wishlist/index.html). Open it in a browser. It explains every new screen element with highlighted, numbered pictures (design preview: the feature is not built yet).

## 1. What this branch delivers

- **Saving products:** a heart on product cards and the product page, a wishlist of up to 50 items, and a live header badge.
- **Wishlist page:** `/account/wishlist`, showing the current price, a "Price dropped by $X" tag, the stock state and one-click move-to-cart.
- **Alerts:** in-app notifications (type `wishlist`) when a saved item's price drops or it comes back in stock, with a per-item opt-out.

**Why this feature has its own branch:** it adds its own table, page and notification type, and does not touch pricing or checkout. It can ship or slip independently of promotions. See [06-Release-Plan §2](06-Release-Branching-Environment-Plan.md).

Requirements: [FRS §5](02-FRS-Functional-Requirements.md). File-by-file design: [TDD §5](03-TDD-Technical-Design.md).

## 2. Run this branch

| | |
|---|---|
| Folder (git worktree) | `../QA-Training-Playground-wishlist` |
| Storefront | http://localhost:8082 |
| Swagger UI | http://localhost:8002/docs |
| MCP | http://localhost:8767/mcp (tokens: `bash ./scripts/mcp-info.sh` in this folder) |
| Compose project / database | `qa-pg-wishlist` / volume `qa-pg-wishlist_postgres_data` |

```bash
cd ../QA-Training-Playground-wishlist
./scripts/start.sh          # build and start (first time: a few minutes)
docker compose down         # stop, keep data
./scripts/reset-db.sh       # back to seed data (this environment only)
```

First-time set-up on another machine: [docs/PARALLEL_ENVIRONMENTS.md](../../PARALLEL_ENVIRONMENTS.md) §4, with `wishlist 2 feature/R1.1-wishlist`.

## 3. Build order on this branch

| # | Jira | Work | Depends on |
|---|---|---|---|
| 1 | MJ-75 | Migration `0003_wishlist`, model, `NotificationType.WISHLIST`, flag (default **off**), permission, seed | — |
| 2 | MJ-72 | Save and remove; header badge | 1 |
| 3 | MJ-73 | Wishlist page and move-to-cart | 2 |
| 4 | MJ-74 | Price-drop and back-in-stock alerts (hooks in `admin_service`) | 1 |
| 5 | MJ-76 | QA assets for this branch | 2–4 |

To try the feature once it is built, switch the flag on in this environment only:

```bash
docker compose exec -T backend python -m app.cli feature wishlist on    # alias added by MJ-75
```

## 4. Working rules

- **Commit messages** start with the Jira key: `MJ-72: add wishlist endpoints`.
- **Stay current:** rebase on `main` at least twice a week (`git fetch && git rebase origin/main`).
- **Migration chain:** `0003_wishlist` keeps `down_revision = "0002"`. This branch merges first, so promotions re-points onto it.
- **CI must be green** before the merge request.
- **Testing:** follow [04-Test-Plan](04-Test-Strategy-and-Plan.md), with the environment column **WISH** in bug reports. Bugs go in Jira MJ with labels `R1.1.0` and `branch-wishlist`.
