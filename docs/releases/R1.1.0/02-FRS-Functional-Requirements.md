# Functional Requirements Specification (FRS)

**Release R1.1.0 "Shopper Engagement"**

| Field | Value |
|---|---|
| Document ID | QAP-R1.1-FRS |
| Version | 0.9 (Draft for review) |
| Author (role) | Business Analyst |
| Reviewers (role) | Product Owner, Tech Lead, QA Lead |
| Traces to | 01-BRD (BR-xx) and Jira MJ-64 to MJ-76 |

---

## 1. Purpose

This FRS states **what the system must do**, in testable terms. Each requirement has an ID (`FR-C-xx` for coupons, `FR-L-xx` for loyalty, `FR-W-xx` for wishlist), a priority and a trace to the BRD and to Jira. Every FR appears in the traceability matrix (05-RTM.csv).

## 2. Actors

| Actor | Existing role | New permissions in R1.1 |
|---|---|---|
| Guest | none | — |
| Customer | `customer` | `wishlist:manage` |
| Support agent | `support` | `coupons:read`, `loyalty:adjust` |
| Administrator | `admin` | `coupons:manage`, `coupons:read`, `loyalty:adjust`, `wishlist:manage` |

Persona accounts behave as today: `locked_out_user` cannot sign in, and `problem_user`, `error_user` and the others keep their training behaviours. The behaviours added in R1.1 are listed in §6.

---

## 3. F1: Coupon Codes (Epic MJ-62)

### 3.1 Coupon management: MJ-64

| ID | Requirement | Pri |
|---|---|---|
| FR-C-01 | Admins with `coupons:manage` can create a coupon with these fields: `code`, `description`, `type` (`percent` \| `fixed`), `value`, `min_subtotal` (optional), `valid_from` / `valid_to` (optional), `usage_limit_total` / `usage_limit_per_user` (optional) and `is_active` (default true). | Must |
| FR-C-02 | **Code rules:** 4–20 characters from `A–Z`, `0–9` and `-`. Input is stored upper-case. Codes are unique regardless of case; a duplicate returns **409 COUPON_CODE_EXISTS**. | Must |
| FR-C-03 | **Value rules:** `percent` must be 1–90 (integer). `fixed` must be 0.01–500.00. `valid_to` must be later than `valid_from`. A violation returns **422 VALIDATION_ERROR**, with one detail per field. | Must |
| FR-C-04 | **Deactivating, deleting and auditing:** a coupon can be deactivated or edited at any time. Delete is allowed only when the coupon has 0 redemptions; otherwise it returns **409 COUPON_IN_USE**. Every create, update, delete or deactivate writes an audit-log entry. Support agents (`coupons:read`) see the list read-only. Customers get **403**. | Must |

### 3.2 Applying a coupon: MJ-65

| ID | Requirement | Pri |
|---|---|---|
| FR-C-05 | The cart and checkout pages show a **Promo code** field. `POST /api/v1/cart/coupon {code}` validates the code and returns the cart with a `coupon` block (code, type, value, discount) and recalculated totals. `DELETE /api/v1/cart/coupon` removes it. Only **one** coupon can be applied; applying a second one replaces the first. | Must |
| FR-C-06 | Codes are matched after trimming spaces and ignoring case. | Must |
| FR-C-07 | **Discount calculation:** `percent` = round_half_up(subtotal × value / 100, 2). `fixed` = min(value, subtotal). | Must |
| FR-C-08 | **Validation order and errors.** The first failing rule wins, and the cart is unchanged: (1) `404 COUPON_NOT_FOUND`, (2) `409 COUPON_INACTIVE`, (3) `409 COUPON_NOT_STARTED`, (4) `409 COUPON_EXPIRED`, (5) `409 COUPON_USAGE_LIMIT` (total or per-user), (6) `409 COUPON_MIN_SUBTOTAL`. The message for (6) includes the minimum amount. | Must |
| FR-C-09 | **Checkout:** `CheckoutRequest.coupon_code` (optional). The coupon is re-validated inside the checkout transaction. If it is no longer valid, checkout returns the FR-C-08 error and no order, payment or stock change is made. | Must |
| FR-C-10 | **Persistence and display:** the order stores `coupon_code` and `coupon_discount`. The order detail page, the order confirmation and the admin order view show a "Coupon CODE −$X" line. | Must |

### 3.3 Redemption and limits: MJ-66

| ID | Requirement | Pri |
|---|---|---|
| FR-C-11 | **Recording use:** a placed order with a coupon inserts one `coupon_redemptions` row. Usage counts are computed from rows whose order is **not cancelled**. | Must |
| FR-C-12 | **Concurrency:** limits are enforced while holding a row lock on the coupon (`SELECT … FOR UPDATE`). When N customers race for the last use, exactly 1 succeeds and N−1 get `409 COUPON_USAGE_LIMIT`. | Must |
| FR-C-13 | **Cancellation and refunds:** cancelling an order releases its redemption. A refunded **return** does not. The admin list shows "uses / limit". | Should |

---

## 4. F2: Loyalty Rewards (Epic MJ-62)

### 4.1 Earning: MJ-67

| ID | Requirement | Pri |
|---|---|---|
| FR-L-01 | **Earn rate:** points earned = floor(subtotal − coupon_discount − points_discount). Shipping and tax are excluded. | Must |
| FR-L-02 | **When points are credited:** when the order status changes to `delivered` (`order_service.admin_update_status`). Earning happens only once per order. Orders that are cancelled or never delivered earn nothing. | Must |
| FR-L-03 | **Ledger:** every balance change writes a `loyalty_transactions` row: `type` (`earn`\|`redeem`\|`refund`\|`reverse`\|`adjust`), `points` (signed), `balance_after`, optional `order_id`, `reason` and `created_by`. The balance is the latest `balance_after`, and it is never negative. | Must |
| FR-L-04 | **Reversal on refund:** when a return reaches `refunded`, points are reversed as floor(points_earned × refunded_amount / order_net). If the balance is too low, it goes to 0 and the shortfall is stored in `reason`. | Should |
| FR-L-05 | **Notification:** an `order` notification reads "You earned N points on order ORD-…". | Should |

### 4.2 Redeeming: MJ-68

| ID | Requirement | Pri |
|---|---|---|
| FR-L-06 | **Checkout display:** when the flag is on and the balance is at least 500, checkout shows the balance, a points input (step 100) and a **Use maximum** button. | Must |
| FR-L-07 | **Amount rules:** `CheckoutRequest.points_to_redeem` (optional) must be a multiple of 100 and at least 500. Otherwise it returns **422 LOYALTY_INVALID_AMOUNT**. | Must |
| FR-L-08 | **Balance check:** more than the balance returns **422 LOYALTY_INSUFFICIENT_POINTS**. | Must |
| FR-L-09 | **Cap:** a points value above 50% of (subtotal − coupon_discount) returns **422 LOYALTY_CAP_EXCEEDED**. `details.max_points` holds the allowed maximum (rounded down to 100). | Must |
| FR-L-10 | **Transaction:** the order is placed with a `redeem` row and a balance deduction in the same DB transaction, with the user's latest ledger row locked. A failed payment rolls everything back. | Must |
| FR-L-11 | **Cancellation:** cancelling an order with redeemed points writes a `refund` row that returns them. | Must |

### 4.3 Stacking rules (agreed with the Product Owner)

| ID | Rule |
|---|---|
| BR-S-01 | The coupon discount is calculated first, on the subtotal. |
| BR-S-02 | The points discount is calculated next, on the remainder, and is capped at 50% of it. |
| BR-S-03 | `discount_total = coupon_discount + points_discount ≤ subtotal`. Free shipping (≥ $50) and 8% tax are evaluated on `subtotal − discount_total`, through the existing `calculate_totals()`. |
| BR-S-04 | The DB enforces `discount_total = coupon_discount + points_discount` and the existing `grand_total` identity. |

**Worked examples** (these are also test data in 04-Test-Plan):

| # | Subtotal | Coupon | Points | Coupon − | Points − | Taxable | Ship | Tax | Grand total |
|---|---|---|---|---|---|---|---|---|---|
| E1 | 120.00 | WELCOME10 (10%) | 1,000 | 12.00 | 10.00 | 98.00 | 0.00 | 7.84 | **105.84** |
| E2 | 45.00 | SAVE5 ($5) | — | 5.00 | 0.00 | 40.00 | 5.99 | 3.20 | **49.19** |
| E3 | 60.00 | — | 500 | 0.00 | 5.00 | 55.00 | 0.00 | 4.40 | **59.40** |
| E4 | 52.00 | SAVE5 ($5) | — | 5.00 | 0.00 | 47.00 | 5.99 | 3.76 | **56.75**: the discount drops the order below free shipping |
| E5 | 20.00 | — | 1,100 | — | — | — | — | — | **422 LOYALTY_CAP_EXCEEDED**, `max_points = 1000` |

### 4.4 Rewards page and admin adjustment: MJ-69

| ID | Requirement | Pri |
|---|---|---|
| FR-L-12 | **Account → Rewards** shows the balance, its value in $ (balance / 100) and a paginated history (20 per page, newest first). `GET /api/v1/account/loyalty` and `GET /api/v1/account/loyalty/transactions`. | Should |
| FR-L-13 | The header shows a "★ N pts" chip for signed-in customers when the flag is on. | Could |
| FR-L-14 | **Admin adjustment:** `POST /api/v1/admin/users/{id}/loyalty-adjustments {points, reason}`. `points` must be ±1 to ±10,000 and not 0, and `reason` 5–200 characters. A result below 0 returns **409 LOYALTY_NEGATIVE_BALANCE**. The adjustment writes an `adjust` row and an audit-log entry. Requires `loyalty:adjust`. | Should |

---

## 5. F3: Wishlist with alerts (Epic MJ-63)

### 5.1 Save and remove: MJ-72

| ID | Requirement | Pri |
|---|---|---|
| FR-W-01 | A heart toggle appears on the product card and the product detail page. A guest who clicks it is redirected to `/login?next=<product>`. | Must |
| FR-W-02 | **Adding:** `POST /api/v1/wishlist {product_id}`. It is idempotent: a product already saved returns 200 with the existing item, and no duplicate row is created (UNIQUE user_id, product_id). | Must |
| FR-W-03 | **Unknown or inactive products:** unknown returns **404 PRODUCT_NOT_FOUND**; inactive returns **409 PRODUCT_UNAVAILABLE**. | Must |
| FR-W-04 | **Limit:** at most 50 items. The 51st returns **409 WISHLIST_FULL**. | Must |
| FR-W-05 | **Removing:** `DELETE /api/v1/wishlist/{product_id}` returns 204; it also returns 204 when the item is not in the list. The header badge shows the item count and updates without a reload. | Must |

### 5.2 Wishlist page: MJ-73

| ID | Requirement | Pri |
|---|---|---|
| FR-W-06 | **Page:** `/account/wishlist` (and `GET /api/v1/wishlist?sort=newest\|price_asc`) lists the items with name, image, current price, `price_at_add`, a "Price dropped by $X" tag when current < price_at_add, and the stock state (`in_stock` / `low_stock` (≤ low_stock_threshold) / `out_of_stock`). | Must |
| FR-W-07 | **Move to cart:** `POST /api/v1/wishlist/{product_id}/move-to-cart` adds a quantity of 1 through the existing cart rules, then removes the wishlist item. It returns `CartOut`. Errors (**409 INSUFFICIENT_STOCK**, **409 PRODUCT_UNAVAILABLE**, or the max-quantity rule) leave the wishlist unchanged. | Must |
| FR-W-08 | **Inactive products** show "No longer available", and only Remove is enabled. | Must |
| FR-W-09 | **Empty state:** the page says "Your wishlist is empty" and shows a **Browse products** link. | Should |

### 5.3 Alerts: MJ-74

| ID | Requirement | Pri |
|---|---|---|
| FR-W-10 | **Price drop:** when an admin saves a product price **lower** than an item's `last_notified_price` (initially `price_at_add`), each such item with `notify = true` produces one notification of type `wishlist`: "Price drop: {name} is now ${new} (was ${old})". `last_notified_price` is then set to the new price. | Should |
| FR-W-11 | **Back in stock:** when `quantity_available` goes from 0 to more than 0, each item with `notify = true` produces one notification: "Back in stock: {name}". | Should |
| FR-W-12 | **No repeat alerts:** a price increase, a price equal to or above `last_notified_price`, or a stock change from more than 0 to more than 0 produces no notification. | Should |
| FR-W-13 | **Opt-out:** `PATCH /api/v1/wishlist/{product_id} {notify: bool}` and a bell toggle on each row. | Could |
| FR-W-14 | **Where alerts are created:** in the same DB transaction as the admin change, so a rolled-back change sends no alert. The Notifications page has a new **Wishlist** type filter. | Should |

---

## 6. Training behaviours (Behaviour Controller)

All of these are **off by default**. They are switched on by `make broken-on` or by the persona.

| Key | Layer | Effect | Jira |
|---|---|---|---|
| `coupon_case_sensitive` | API | `welcome10` is rejected and only `WELCOME10` works (breaks FR-C-06) | MJ-71 |
| `loyalty_cap_off_by_one` | API | The 50% cap check uses `>` instead of `≥`, so exactly 50% plus 100 points is accepted (breaks FR-L-09) | MJ-71 |
| `wishlist_badge_stale` | UI | The header badge only updates after a reload (breaks FR-W-05) | MJ-76 |
| `problem_user` persona | UI | Heart icons are drawn inverted | MJ-76 |

## 7. Non-functional requirements

| ID | Requirement |
|---|---|
| NFR-01 | New read endpoints respond in p95 < 300 ms and checkout in p95 < 800 ms on the local stack, with the Behaviour Controller in `clean`. |
| NFR-02 | All money uses `Decimal`, rounded half-up to 2 decimal places, on the **backend only**. The UI never calculates totals. |
| NFR-03 | New endpoints follow the existing error envelope (`{error: {code, message, details[]}}`) and appear in Swagger `/docs` with examples. |
| NFR-04 | The MCP read-only role can SELECT all new tables. The SQL Practice role has **read-only** access to `coupons`, `coupon_redemptions` and `loyalty_transactions` (so students cannot award themselves money). It has read-write access to `wishlist_items`, like the other shop tables. |
| NFR-05 | Every flag-off path returns `403 FEATURE_DISABLED` and hides the UI. Turning a flag off never deletes data. |
| NFR-06 | Accessibility: the heart and bell toggles have `aria-pressed` and labels; promo and points errors are announced (`role="alert"`). |
| NFR-07 | Every Alembic migration has a working `downgrade()`. |

## 8. Open questions

| # | Question | Owner | Due |
|---|---|---|---|
| Q-1 | Should points earned also be reversed when an order is cancelled after delivery? (Today, delivered orders cannot be cancelled, so this is not applicable.) | Product Owner | 2026-12-21 |
| Q-2 | Should a coupon's per-user limit count orders that were placed and later refunded? (Current answer: yes; they count.) | Product Owner | 2026-12-21 |
