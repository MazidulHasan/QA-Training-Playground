# Test Strategy and Test Plan

**Release R1.1.0 "Shopper Engagement"**

| Field | Value |
|---|---|
| Document ID | QAP-R1.1-TP |
| Version | 0.9 (Draft for review) |
| Author (role) | QA Lead |
| Approvers (role) | Product Owner, Tech Lead |
| Based on | 02-FRS, 03-TDD |
| Standard | Structure follows IEEE 829 / ISO/IEC/IEEE 29119-3 |

---

## 1. Objective

The test plan has three aims:

1. Show that each feature meets its FRS requirements on its **own branch environment**.
2. Show that the **integrated** build on `main` works with both feature sets together.
3. Show that nothing that existed before has regressed.

## 2. Test items

| Item | Build | Environment |
|---|---|---|
| F1 Coupon Codes, F2 Loyalty Rewards | `feature/R1.1-promotions` | PROMO: http://localhost:8081 (API :8001) |
| F3 Wishlist with alerts | `feature/R1.1-wishlist` | WISH: http://localhost:8082 (API :8002) |
| Integrated release candidate | `main` after both merges | BASE: http://localhost:8080 (API :8000) |
| Baseline for comparison | `main` before merges (v1.0) | BASE: http://localhost:8080 |

## 3. Scope

**In scope:**

- Functional testing of FR-C, FR-L and FR-W.
- Business rules BR-S.
- NFR-01 to NFR-07.
- Feature-flag on and off.
- RBAC for the new permissions.
- Migration upgrade and downgrade.
- Regression of the 173 existing manual cases and of the automated suites.

**Out of scope:**

- Email and push delivery, which are not built.
- Load testing beyond the NFR-01 smoke check.
- Browsers other than Chromium, which is not required for a training product.

## 4. Test levels and approach

| Level | Owner | Tool | Where it runs | Entry | Exit |
|---|---|---|---|---|---|
| Unit / service | Developer | pytest (`backend/tests`) | CI on every push | Code written | 100% of new tests pass; coverage of the new services ≥ 85% |
| API / contract | QA | Playwright API specs, Postman/Newman | Branch environment, then CI | Unit green | All FR API cases pass; responses match Swagger |
| UI / E2E | QA | Playwright UI specs | Branch environment | API green | Happy paths and key negatives pass |
| Manual exploratory | QA | Manual test cases 15–17 (CSV and Google Sheet) | Branch environment | Feature deployed | All Highest/High cases executed |
| Integration regression | QA | All of the above + 173 existing cases | BASE after merges | Both branches merged | Exit criteria §10 |
| UAT | Product Owner | Business scenarios §7 | BASE | Regression ≥ 95% pass | PO sign-off |

### 4.1 Test design techniques

Each technique is applied to specific requirements:

- **Equivalence partitioning and boundary values:**
  - Coupon `value` boundaries: 0, 1, 90, 91 for percent; 0.00, 0.01, 500.00, 500.01 for fixed.
  - Code length: 3, 4, 20, 21.
  - Points: 400, 500, 550, 600.
  - The cap at exactly 50%.
  - The wishlist limit: 49, 50, 51.
- **Decision table:** the six coupon validation outcomes of FR-C-08, including the precedence order.
- **State transitions:** the order lifecycle × loyalty ledger.

  | Transition | Ledger effect |
  |---|---|
  | placed | redeem |
  | cancelled | refund |
  | delivered | earn |
  | returned → refunded | reverse |

- **Worked-example oracle:** the stacking examples E1–E5 in FRS §4.3 are the expected results for the money calculations.
- **Concurrency:** N = 5 parallel checkouts on `ONEUSE`; exactly one succeeds. The `slow` profile is used to widen the race window.
- **Error guessing:** lower-case codes, spaces, Unicode lookalikes, negative points, and re-applying after expiry mid-session.

## 5. Test environments

The setup is described in 06-Release-Plan §4. Three Docker Compose stacks run side by side, each with its **own database volume**, so test data on one branch never affects another.

| Env | Frontend | API / Swagger | MCP | Behaviour profile for automation |
|---|---|---|---|---|
| BASE | :8080 | :8000/docs | :8765 | `clean` |
| PROMO | :8081 | :8001/docs | :8766 | `clean` |
| WISH | :8082 | :8002/docs | :8767 | `clean` |

Run the automation against an environment with:

```
BASE_URL=http://localhost:8081 API_URL=http://localhost:8001 npx playwright test
```

## 6. Test deliverables and new test assets

| Asset | Location | Jira |
|---|---|---|
| Manual cases, coupons (~16 cases) | `docs/manual-test-cases/15-coupons.csv` + Drive sheet | MJ-71 |
| Manual cases, loyalty (~16 cases) | `docs/manual-test-cases/16-loyalty-rewards.csv` + Drive sheet | MJ-71 |
| Manual cases, wishlist (~15 cases) | `docs/manual-test-cases/17-wishlist.csv` + Drive sheet | MJ-76 |
| pytest | `backend/tests/test_coupons.py`, `test_loyalty.py`, `test_wishlist.py` | MJ-70, MJ-75 |
| Playwright | `automation/tests/{api,ui}/promotions.spec.js`, `wishlist.spec.js` | MJ-71, MJ-76 |
| Postman | "Promotions" and "Wishlist" folders in `qa-playground.postman_collection.json` | MJ-71, MJ-76 |
| Traceability | `05-RTM.csv` | MJ-77 |
| Test summary report | `10-Test-Summary-Report.md` (created at the end of the cycle) | MJ-79 |

### 6.1 Planned high-level scenarios

These scenarios become the detailed manual cases.

| Scenario | Requirement | Priority |
|---|---|---|
| TS-C-01 Create a percent coupon and a fixed coupon; reject a duplicate code in different case | FR-C-01, 02 | High |
| TS-C-02 Boundary values for value, code length and date window | FR-C-02, 03 | High |
| TS-C-03 Delete a used coupon → 409; deactivate it instead | FR-C-04 | Medium |
| TS-C-04 Support can view but not edit coupons; a customer gets 403 | FR-C-04 | High |
| TS-C-05 Apply `welcome10 ` (lower case, trailing space) → discount applied | FR-C-05, 06 | Highest |
| TS-C-06 Decision table: NOT_FOUND / INACTIVE / NOT_STARTED / EXPIRED / USAGE_LIMIT / MIN_SUBTOTAL | FR-C-08 | Highest |
| TS-C-07 Coupon deactivated between apply and checkout → 409, no order created | FR-C-09 | High |
| TS-C-08 5 parallel checkouts with ONEUSE → exactly 1 order | FR-C-12 | Highest |
| TS-C-09 Cancel an order → the use count goes down; re-use is allowed | FR-C-13 | Medium |
| TS-L-01 Deliver an order → points = floor(net); notification received | FR-L-01, 02, 05 | Highest |
| TS-L-02 Cancel before delivery → no points earned | FR-L-02 | High |
| TS-L-03 Redeem 400 / 550 → LOYALTY_INVALID_AMOUNT | FR-L-07 | High |
| TS-L-04 Redeem more than the balance → LOYALTY_INSUFFICIENT_POINTS | FR-L-08 | High |
| TS-L-05 Exactly 50% accepted; 50% + 100 → LOYALTY_CAP_EXCEEDED with max_points | FR-L-09 | Highest |
| TS-L-06 Stacking examples E1–E4 give the exact totals | BR-S-01..04 | Highest |
| TS-L-07 Payment fails (error_user) → balance unchanged | FR-L-10 | High |
| TS-L-08 Cancel an order with redeemed points → refund row, balance restored | FR-L-11 | High |
| TS-L-09 Refund a return → points reversed; balance never negative | FR-L-04 | Medium |
| TS-L-10 Rewards page history and pagination; admin adjustment with reason; negative result → 409 | FR-L-12..14 | Medium |
| TS-W-01 Heart on card and detail page; guest redirected to login and back | FR-W-01 | Highest |
| TS-W-02 Add twice → one row (idempotent); 51st → WISHLIST_FULL | FR-W-02, 04 | High |
| TS-W-03 Inactive product → PRODUCT_UNAVAILABLE | FR-W-03 | Medium |
| TS-W-04 Badge count updates without reload | FR-W-05 | Medium |
| TS-W-05 Wishlist page shows "Price dropped by $X" and stock state | FR-W-06 | High |
| TS-W-06 Move to cart: success removes the item; out of stock → 409 and the item stays | FR-W-07 | Highest |
| TS-W-07 Price drop → 1 notification; second smaller drop → another; increase → none | FR-W-10, 12 | High |
| TS-W-08 Restock 0 → 5 → notification; 5 → 8 → none | FR-W-11, 12 | High |
| TS-W-09 notify=false → no alerts | FR-W-13 | Medium |
| TS-X-01 Each flag off → UI hidden, API 403 FEATURE_DISABLED, data kept | NFR-05 | Highest |
| TS-X-02 Migration downgrade/upgrade on a seeded DB | NFR-07 | High |
| TS-X-03 SQL Practice cannot UPDATE loyalty_transactions; MCP can SELECT the new tables | NFR-04 | High |
| TS-X-04 Integrated: wishlist → cart → coupon + points → deliver → earn | All | Highest |
| TS-X-05 Training defects: each new defect is detectable by at least one automated test | §6 FRS | Medium |

## 7. UAT business scenarios (Product Owner)

1. **Welcome campaign:** Marketing creates `NEWYEAR15` (15%, min $40, valid 1–31 Jan, 1 use per customer). A new customer uses it on their first order.
2. **Loyal customer:** `standard_user` (1,250 points) buys $120 of goods with `WELCOME10` and 1,000 points, and pays $105.84.
3. **Wishlist win-back:** the customer saves a $79 item; the admin drops it to $59; the customer gets an alert and buys it.

## 8. Entry criteria (per environment)

- The build is deployed and `make status` shows it healthy.
- The seed data has loaded.
- Smoke check: login, catalogue and checkout work.
- Unit tests are green in CI for the commit under test.
- The new endpoints appear in Swagger.

## 9. Suspension and resumption

QA suspends a branch environment when either of these happens:

- A Highest-priority bug blocks more than 30% of that feature's planned cases.
- The environment is unavailable for more than 4 hours.

Testing resumes when a fix build passes the smoke check.

## 10. Exit criteria (release)

| Criterion | Target |
|---|---|
| Planned Highest/High cases executed | 100% |
| Overall pass rate | ≥ 95% |
| Open bugs | 0 Highest, 0 High; Medium only with a PO-approved waiver |
| FR coverage (RTM) | Every FR has at least 1 passed test |
| Regression | All 173 existing manual cases re-run on BASE (integrated), with no new failures |
| Automation | Playwright and Postman green on BASE with the `clean` profile; CI green |

## 11. Defect management

- **Where:** defects are raised in Jira project **MJ** as **Bug**, linked to the story, with label `R1.1.0` and a branch label (`branch-promotions` / `branch-wishlist`).
- **What to include:** environment (BASE/PROMO/WISH plus port), steps, expected and actual results, and the persona and Behaviour Controller profile in use.
- **Not a product bug:** a failure caused by an **intentional training defect** is closed as "Working as designed (training)".

| Severity | Meaning | Fix-by |
|---|---|---|
| Highest | Wrong money, data loss, security | Same day |
| High | Feature unusable, no workaround | Before merge |
| Medium | Has a workaround | Before release, or waived |
| Low | Cosmetic | Backlog |

## 12. Schedule

| Activity | Dates |
|---|---|
| Test case design (15–17) | 21 Dec – 30 Dec 2026 |
| Branch QA: WISH | 04 Jan – 12 Jan 2027 |
| Branch QA: PROMO | 04 Jan – 19 Jan 2027 |
| Integration regression on BASE | 22 Jan – 26 Jan 2027 |
| UAT and Go/No-Go | 26 Jan – 27 Jan 2027 |

## 13. Risks to testing

See 07-RAID-Log: R-01, R-02, R-04 and R-05.
