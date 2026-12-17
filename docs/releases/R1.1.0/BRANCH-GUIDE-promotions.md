# Branch guide: `feature/R1.1-promotions`

| | |
|---|---|
| Release | R1.1.0 "Shopper Engagement" (target 29 Jan 2027) |
| Features | **F1 Coupon Codes** + **F2 Loyalty Rewards** |
| Jira epic | MJ-62, stories MJ-64 to MJ-69, tasks MJ-70 and MJ-71 |
| Created from | `main` @ `1a70f43` on 17 Dec 2026 |
| Merges | **Second**, after `feature/R1.1-wishlist`, by rebase onto `main` (planned 22 Jan 2027) |
| Status | **In progress**: branch opened; implementation not started |

> **Illustrated user guide:** [user-guide/promotions/index.html](user-guide/promotions/index.html). Open it in a browser. It explains every new screen element with highlighted, numbered pictures (design preview: the feature is not built yet).

## 1. What this branch delivers

**F1 Coupon Codes:**

- Admins create percent or fixed coupons with validity dates, a minimum spend and usage limits.
- Customers apply one code in the cart or at checkout.

**F2 Loyalty Rewards:**

- 1 point per $1 of goods, credited at delivery.
- 100 points = $1, redeemed in multiples of 100, from 500 points, up to 50% of the order after any coupon.
- Rewards page with balance and history; admin adjustment with a reason.

**Why both features are on one branch:** both produce a checkout discount through `calculate_totals(discount=...)`. Both also change `order_service.checkout()`, the `orders` table and `CheckoutPage.tsx`, and they share one stacking rule. See [06-Release-Plan §2](06-Release-Branching-Environment-Plan.md).

Requirements: [FRS §3–4](02-FRS-Functional-Requirements.md). File-by-file design: [TDD §4](03-TDD-Technical-Design.md).

## 2. Run this branch

| | |
|---|---|
| Folder (git worktree) | `../QA-Training-Playground-promotions` |
| Storefront | http://localhost:8081 |
| Swagger UI | http://localhost:8001/docs |
| MCP | http://localhost:8766/mcp (tokens: `bash ./scripts/mcp-info.sh` in this folder) |
| Compose project / database | `qa-pg-promotions` / volume `qa-pg-promotions_postgres_data` |

```bash
cd ../QA-Training-Playground-promotions
./scripts/start.sh          # build and start (first time: a few minutes)
docker compose down         # stop, keep data
./scripts/reset-db.sh       # back to seed data (this environment only)
```

First-time set-up on another machine: [docs/PARALLEL_ENVIRONMENTS.md](../../PARALLEL_ENVIRONMENTS.md) §4, with `promotions 1 feature/R1.1-promotions`.

## 3. Build order on this branch

| # | Jira | Work | Depends on |
|---|---|---|---|
| 1 | MJ-70 | Migration `0004_promotions`, models, flags (default **off**), permissions, seed, read-only privileges | — |
| 2 | MJ-64 | Admin coupon management | 1 |
| 3 | MJ-65 | Apply a coupon at the cart and checkout | 1, 2 |
| 4 | MJ-66 | Redemptions and concurrent usage limits | 3 |
| 5 | MJ-67 | Earn points at delivery; reverse them on refund | 1 |
| 6 | MJ-68 | Redeem points at checkout; stacking with coupons | 3, 5 |
| 7 | MJ-69 | Rewards page and admin adjustment | 5 |
| 8 | MJ-71 | QA assets for this branch | 2–7 |

To try the features once they are built, switch the flags on in this environment only:

```bash
docker compose exec -T backend python -m app.cli feature coupons on    # aliases added by MJ-70
docker compose exec -T backend python -m app.cli feature loyalty on
```

## 4. Working rules

- **Commit messages** start with the Jira key: `MJ-65: validate coupon at checkout`.
- **Stay current:** rebase on `main` at least twice a week (`git fetch && git rebase origin/main`). Push with `--force-with-lease` only on this branch.
- **Migration chain:** on this branch `0004_promotions` has `down_revision = "0002"`. When rebasing after the wishlist merge, re-point it to `0003_wishlist`; `alembic heads` must show one head.
- **Expected merge conflicts** are listed in [TDD §6](03-TDD-Technical-Design.md). Keep both sides.
- **CI must be green** before the merge request.
- **Testing:** follow [04-Test-Plan](04-Test-Strategy-and-Plan.md), with the environment column **PROMO** in bug reports. Bugs go in Jira MJ with labels `R1.1.0` and `branch-promotions`.
