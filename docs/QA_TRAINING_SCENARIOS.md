# QA training scenarios

Every scenario below can be tested through the UI, the API and the database. "Example" points
to a working test in [`automation/`](../automation/README.md); scenarios marked **exercise** are
left for students, with a hint. Start each session from a known state:

```bash
make reset-db && make profile-normal     # or: make test-e2e, whose global setup does both
```

## 1. UI

| Scenario | Example | Things to assert |
|---|---|---|
| Login success | `tests/ui/login.spec.js` | Redirect to `/account`, header shows the cart. |
| Login failure | `tests/ui/login.spec.js` | `login-error` text; still on `/login`; locked account message for `locked_out_user`. |
| Client-side validation | `tests/ui/login.spec.js`, `tests/ui/admin.spec.js` | `<field>-error` test ids appear before any request is sent. |
| Product search | `tests/ui/catalog.spec.js` | Result set equals the API's result for the same query; empty state. |
| Product filtering | `tests/ui/catalog.spec.js` | Card count equals `active_product_count` from the seed fixtures; state survives reload (URL). |
| Sorting | `tests/ui/catalog.spec.js` | Prices in order. Retry with `toPass()` while the list re-renders. |
| Cart operations | `tests/ui/shopping.spec.js` | Header badge, quantity steppers, remove, totals recalculated by the backend. |
| Checkout | `tests/ui/shopping.spec.js` | Confirmation, order number format `ORD-######`, `data-status="confirmed"`. |
| Declined payment | `tests/ui/shopping.spec.js` | Error shown, cart kept (checked through the API). |
| Order cancellation | `tests/ui/shopping.spec.js` | Status `cancelled`, cancel button gone. |
| Admin product management | `tests/ui/admin.spec.js` | Create → visible in the store → delete. |
| Permission validation | `tests/ui/admin.spec.js` | `access-denied` for customers; support sees no Settings/Behaviour links. |
| Dynamic elements | **exercise**: the [Test Lab](../frontend/src/pages/LabPage.tsx) at `/lab` | Dynamic ids, delayed and disappearing elements, shuffled lists, late-enabled buttons, live data. Use `?seed=42` for repeatable runs. |
| Returns and reviews | **exercise** | Place an order, move it to `delivered` as admin (confirmed → processing → shipped → delivered, as in `tests/api/admin.spec.js`), then request a return and write a review. Negative case: seed orders such as `olivia_martin`'s `ORD-100003` were delivered in early 2026 (fixed seed dates), so their return answers `RETURN_WINDOW_EXPIRED`. |

## 2. API

| Scenario | Example | Notes |
|---|---|---|
| CRUD | `tests/api/admin.spec.js` | POST 201 → GET → PUT → PATCH → DELETE 204 → GET 404. |
| Authentication | `tests/api/auth.spec.js` | Login by username or e-mail, refresh rotation, logout revocation. |
| Authorization | `tests/api/admin.spec.js` | 401 anonymous, 403 wrong role, permission named in `details`. Another customer's order is 404, not 403. |
| Invalid payloads | `tests/api/cart-checkout.spec.js` | Wrong types → 422 `VALIDATION_ERROR` with `details[].field`. |
| Missing fields | `tests/api/auth.spec.js` | One detail per missing field. |
| Boundary conditions | `tests/api/cart-checkout.spec.js` | Quantity 0, -1, 1, 10, 11 (`QUANTITY_LIMIT_EXCEEDED`); stock + 1 (`INSUFFICIENT_STOCK`); inclusive price filters. |
| Duplicate requests | `tests/api/cart-checkout.spec.js` | Two simultaneous checkouts with one `Idempotency-Key` → one 201, one 200 replay, one order. |
| Pagination | `tests/api/catalog.spec.js` | Pages cover every item exactly once; `pages = ceil(total / page_size)`; page past the end is empty. |
| Error responses | everywhere (`expectError` helper) | Same body for every error; `request_id` equals the `X-Request-ID` header. |
| Optimistic locking | `tests/api/admin.spec.js` | Stale `version` → 409 `VERSION_CONFLICT`. |
| Order workflow | `tests/api/admin.spec.js` | Skipped step → 409 `INVALID_STATUS_TRANSITION`. |
| Postman | `postman/qa-playground.postman_collection.json` | The same scenarios as a chained collection; `make test-postman`. |

## 3. Database

Run SQL in **SQL Practice** (`/sql`, 17 auto-checked exercises from `SELECT` to `DELETE`), from
tests through `tests/support/db.js`, or from an AI agent through the MCP server.

| Scenario | Example | Query idea |
|---|---|---|
| Order consistency | `tests/api/database.spec.js` | Sum of `order_items.line_total` = `orders.subtotal`; captured payment = `grand_total`. |
| Inventory consistency | `tests/api/database.spec.js` | Stock drops by the ordered quantity; never negative. |
| Purchase-time prices | `tests/api/database.spec.js` | `order_items.unit_price` unchanged after a product price change. |
| Foreign keys / no orphans | `tests/api/database.spec.js` | `LEFT JOIN ... WHERE parent.id IS NULL` returns nothing. |
| API ↔ database | `tests/api/database.spec.js` | The order list from the API equals a `JOIN` on `orders` and `users`. |
| CRUD in SQL | SQL Practice exercises | `INSERT` a category, `UPDATE` a price, `DELETE` a review; then check the UI and API. Use **Dry run** to roll back. |
| Transactions | **exercise** | Pay with `4000 0000 0000 0002`: a `payment_failed` order exists but stock did not change. |
| JOIN / GROUP BY | SQL Practice exercises | Revenue per category, customers without orders, top products. |

## 4. Advanced

| Scenario | Example | How |
|---|---|---|
| Slow API responses | `tests/behaviour/behaviour.spec.js` | `make api-slow ENDPOINT=/api/v1/products DELAY=1500`; assert the duration and the `X-Simulated-Behaviour` header. |
| API timeouts | `tests/behaviour/behaviour.spec.js` | Client timeout shorter than `api_delay_ms`. Server-side: `make chaos-on FAILURE_RATE=0 TIMEOUT_RATE=100` → 504. |
| Slow UI | `tests/behaviour/behaviour.spec.js` | Web-first waits survive a 2 s delay; a fixed sleep would not. |
| Intermittent failures | `tests/behaviour/behaviour.spec.js` | `make chaos-on FAILURE_RATE=50 SEED=42`: the same requests fail in the same order every run. |
| Retry behaviour | `tests/behaviour/behaviour.spec.js` | Retry on 5xx until success. |
| Retry safety | `tests/behaviour/behaviour.spec.js` | `fail_after_processing`: the order exists although the client got a 500; the retry with the same `Idempotency-Key` is a replay. |
| Race conditions | `tests/api/cart-checkout.spec.js` | Two buyers, one unit left: exactly one 201 and one 409. |
| Concurrent inventory updates | `tests/api/admin.spec.js` | Two admins with the same `version`. |
| Intentional defects | `tests/behaviour/behaviour.spec.js` (2 of 10) | `make profile-broken`, then find all ten (list in [USER_PERSONAS.md](USER_PERSONAS.md#broken-mode-defects)). |
| Personas | `tests/ui/personas.spec.js` | `problem_user`, `error_user`, `visual_user`; `clean` profile turns them off (`behaviour.spec.js`). |
| Visual inconsistencies | `tests/ui/personas.spec.js` | Computed styles for `visual_user`. **Exercise:** screenshot comparison with `expect(page).toHaveScreenshot()` for `standard_user` vs `visual_user`. |
| Performance | **exercise** | Login time of `performance_glitch_user` vs `standard_user` against a 1 s budget. |
| Session expiration | **exercise** | Set `ACCESS_TOKEN_EXPIRE_MINUTES=1` in `.env`, `make restart`, wait a minute: the API answers 401 `TOKEN_EXPIRED`, the web app refreshes silently; revoke the refresh token (log out in another tab) to see the "session expired" message. |
| Role-based access control | `tests/api/admin.spec.js`, `tests/ui/admin.spec.js` | customer / support / admin matrix. |
| Flaky-test investigation | **exercise** | Run the UI suite under `make profile-unstable`, read the traces (`npx playwright show-report`), then fix the tests with retries or waits, not sleeps. |
| AI agents | [MCP_SETUP.md](MCP_SETUP.md#6-try-it-a-prompt-for-your-agent) | Let an agent explore the schema and propose tests from the real endpoints. |

## 5. Seed data at a glance

Generated into [`automation/fixtures/seed-data.json`](../automation/fixtures/seed-data.json):
16 users (7 personas, `support_user`, 8 customers), 39 products (38 active; stock from 0 to 500),
8 categories, 24 historical orders in every status, test cards and store rules. Useful anchors:

| Need | Use |
|---|---|
| Buy something (plenty of stock) | `SPO-004`, `CLO-001`, `BOO-002`, `ELE-002` |
| Low stock / out of stock | `AUD-004` (4 left) / `AUD-005`, `ELE-005`, `HOM-006` (0) |
| Hidden product | `BOO-004` (inactive) |
| Free shipping boundary | $50 after discounts; under it shipping is $5.99; tax 8% |
| Approved / declined card | `4242 4242 4242 4242` / `4000 0000 0000 0002` (more in the fixtures) |
