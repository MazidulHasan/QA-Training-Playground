# RAID Log: Risks, Assumptions, Issues, Dependencies

**Release R1.1.0 "Shopper Engagement"**

| Field | Value |
|---|---|
| Document ID | QAP-R1.1-RAID |
| Owner (role) | Release Manager |
| Review cadence | Weekly, and at every milestone in 06-Release-Plan §6 |
| Last updated | 2026-12-17 |

Scoring: **Probability (P)** and **Impact (I)** are 1–5. **Score = P × I**. Scores of 15 or more are escalated to the steering group.

## Risks

| ID | Risk | P | I | Score | Mitigation | Owner (role) | Status |
|---|---|---|---|---|---|---|---|
| R-01 | Discount or rounding errors give wrong order totals (money) | 3 | 5 | **15** | Backend-only calculation through the existing `calculate_totals`; worked examples E1–E5 as test oracle; DB CHECK `discount_total = coupon + points` | Tech Lead | Open |
| R-02 | A coupon is over-redeemed when customers check out concurrently | 3 | 4 | 12 | `SELECT … FOR UPDATE` on the coupon; concurrency test TS-C-08 under the `slow` profile | Tech Lead | Open |
| R-03 | Merge conflicts between the branches in shared files (permissions, settings, router, App.tsx, seed, Alembic chain) | 4 | 3 | 12 | Fixed merge order (wishlist first); rebase twice a week; conflict list in TDD §6; one-Alembic-head check in CI | Release Manager | Open |
| R-04 | Three Docker stacks exhaust laptop disk or RAM | 3 | 3 | 9 | Fresh images per project only; `docker image prune`; stop unused stacks; resource budget in Release Plan §4.5 | Release Manager | Open |
| R-05 | Points ledger and order state drift (points earned twice, or not refunded) | 2 | 5 | 10 | Unique partial index `ux_loyalty_earn_once`; ledger writes in the same transaction as the order change; state-transition tests | Tech Lead | Open |
| R-06 | Coupon codes guessed by brute force (no rate limiter in the app today) | 2 | 2 | 4 | Accepted for the training product; codes are at least 4 characters; candidate for R1.2 | Product Owner | Accepted |
| R-07 | New tables are writable by SQL Practice students, who could award themselves points | 3 | 3 | 9 | Add the promotion tables to `PRACTICE_READ_ONLY_TABLES`; test TS-X-03 | Tech Lead | Open |
| R-08 | Wishlist alerts flood users after a bulk price change | 2 | 2 | 4 | One alert per item per event; `last_notified_price` stops repeats; per-item opt-out | Business Analyst | Open |
| R-09 | Existing automation breaks because of checkout payload or UI changes | 3 | 3 | 9 | New fields are optional; flags default off; full regression on BASE before Go/No-Go | QA Lead | Open |

## Assumptions

| ID | Assumption | Validated by | Status |
|---|---|---|---|
| A-01 | `calculate_totals(subtotal, discount)` already handles a discount correctly (shipping after the discount, tax on the discounted amount) | Code review of `app/core/pricing.py`; existing unit tests | Validated 2026-12-17 |
| A-02 | In-app notifications are enough; no email in R1.1 | Product Owner | Validated (BRD §3.2) |
| A-03 | Customers cannot cancel delivered orders, so "earn at delivery" never needs an earn-reversal on cancel | `order_service._cancel` allows only pending/confirmed for customers | Validated 2026-12-17 |
| A-04 | Docker Compose project names give fully isolated volumes and networks per environment | Docker Compose docs; smoke test in MJ-78 | To validate |

## Issues

| ID | Issue | Raised | Action | Owner (role) | Status |
|---|---|---|---|---|---|
| I-01 | Jira project MJ has no "Done" status, so finished work stops at "In Review" | 2026-12-17 | Add a Done column to the board workflow, or accept "In Review" as final | Product Owner | Open |
| I-02 | The Fix Version field is not on MJ issue screens, so issues cannot be tagged with release R1.1.0 | 2026-12-17 | Label `R1.1.0` used meanwhile; add Fix versions to the screen (project settings → Features → Releases) | Release Manager | Open |
| I-03 | Docker image tags are fixed, so parallel builds overwrite each other | 2026-12-17 | Parameterise the tags with `COMPOSE_PROJECT_NAME` (MJ-78) | Tech Lead | Open |

## Dependencies

| ID | Dependency | Needed by | For | Status |
|---|---|---|---|---|
| D-01 | MJ-78 (parallel environments) merged to `main` | 22 Dec 2026 | Creating the branches and branch QA | Open |
| D-02 | MJ-70 / MJ-75 (migrations and flags) merged into their branches | 28 Dec 2026 | All feature stories | Open |
| D-03 | BRD and FRS sign-off | 21 Dec 2026 | Development start | Open |
| D-04 | Wishlist merged before the promotions rebase | 15 Jan 2027 | Single Alembic chain | Planned |
