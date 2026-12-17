# Technical Design Document (TDD)

**Release R1.1.0 "Shopper Engagement"**

| Field | Value |
|---|---|
| Document ID | QAP-R1.1-TDD |
| Version | 0.9 (Draft for review) |
| Author (role) | Tech Lead |
| Reviewer (role) | Architect |
| Implements | 02-FRS; Jira MJ-62, MJ-63, MJ-78 |

---

## 1. Overview

R1.1 reuses the existing architecture: FastAPI and SQLAlchemy, React and Vite, PostgreSQL 16, Docker Compose, and the separate MCP server. It adds **no new services and no new third-party dependencies**. The changes are new tables, new endpoints, new pages, and small, well-defined hooks into the existing services.

```
            ┌──────────────── feature/R1.1-promotions ────────────────┐
 Cart/Checkout UI ──► /cart/coupon, /checkout ──► promotion_service ──► calculate_totals(discount)
 Account → Rewards ─► /account/loyalty        ──► loyalty_service  ──► loyalty_transactions
 Admin → Coupons ───► /admin/coupons          ──► coupon tables
 order_service.admin_update_status(delivered) ──► loyalty_service.earn()
            └─────────────────────────────────────────────────────────┘
            ┌──────────────── feature/R1.1-wishlist ──────────────────┐
 Heart / Wishlist ──► /wishlist                ──► wishlist_service ──► wishlist_items
 admin_service.patch_product / update_inventory ──► wishlist_service.on_price_change / on_restock
                                                ──► notification_service (type "wishlist")
            └─────────────────────────────────────────────────────────┘
```

## 2. Design principles

1. **The backend owns every number.** All discounts go through the existing `app/core/pricing.calculate_totals(subtotal, discount)`, which already accepts a discount that nothing passes today. Its shipping and tax logic does not change.
2. **Thin hooks into existing services.** Each existing service gains a single call to a new service. There are no rewrites, which keeps the diff on shared files small and the merge conflicts predictable.
3. **Feature flags at the edge.** Each new router dependency checks the flag (`require_feature("features.coupons_enabled")`). When the flag is off, the hooks are no-ops.
4. **The database enforces the invariants:** CHECK constraints, unique keys, and row locks for limits.

## 3. Changes on `main` before branching (MJ-78)

| File | Change |
|---|---|
| `docker-compose.yml` | Change the `image:` tags of backend, frontend and mcp-server from `qa-playground/<svc>:local` to `${COMPOSE_PROJECT_NAME:-qa-playground}/<svc>:local`. Without this, building one branch overwrites another branch's image. |
| `scripts/worktree-env.sh` (new) | `worktree-env.sh <name> <offset> <branch>` creates the git worktree `../QA-Training-Playground-<name>` for `<branch>`. It writes `.env` with `COMPOSE_PROJECT_NAME=qa-pg-<name>` and ports +offset, adds the new frontend origin to `CORS_ORIGINS`, and generates fresh secrets. |
| `Makefile` | New target `make worktree NAME=<name> OFFSET=<n> BRANCH=<branch>`. |
| `automation/` | **No change.** `playwright.config.js` and `postman/run.js` already read `BASE_URL`, so the existing suites can target any environment. |
| `docs/PARALLEL_ENVIRONMENTS.md` (new), `docs/DOCKER_SETUP.md`, `docs/USER_GUIDE.html`, `README.md` | User guide: "Running several branches side by side". |

## 4. Branch `feature/R1.1-promotions` (F1 + F2)

### 4.1 Data model: migration `0004_promotions` (MJ-70)

```sql
CREATE TABLE coupons (
  id                   SERIAL PRIMARY KEY,
  code                 VARCHAR(20)  NOT NULL,
  description          VARCHAR(200),
  type                 VARCHAR(10)  NOT NULL CHECK (type IN ('percent','fixed')),
  value                NUMERIC(10,2) NOT NULL CHECK (value > 0),
  min_subtotal         NUMERIC(10,2) CHECK (min_subtotal >= 0),
  valid_from           TIMESTAMPTZ,
  valid_to             TIMESTAMPTZ,
  usage_limit_total    INTEGER CHECK (usage_limit_total > 0),
  usage_limit_per_user INTEGER CHECK (usage_limit_per_user > 0),
  is_active            BOOLEAN NOT NULL DEFAULT true,
  created_at, updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT ck_coupons_percent CHECK (type <> 'percent' OR value <= 90),
  CONSTRAINT ck_coupons_window  CHECK (valid_to IS NULL OR valid_from IS NULL OR valid_to > valid_from)
);
CREATE UNIQUE INDEX ux_coupons_code ON coupons (upper(code));

CREATE TABLE coupon_redemptions (
  id SERIAL PRIMARY KEY,
  coupon_id INTEGER NOT NULL REFERENCES coupons(id) ON DELETE RESTRICT,
  user_id   INTEGER NOT NULL REFERENCES users(id)   ON DELETE CASCADE,
  order_id  INTEGER NOT NULL REFERENCES orders(id)  ON DELETE CASCADE,
  amount    NUMERIC(10,2) NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (coupon_id, order_id)
);

CREATE TABLE loyalty_transactions (
  id SERIAL PRIMARY KEY,
  user_id  INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  order_id INTEGER REFERENCES orders(id) ON DELETE SET NULL,
  type     VARCHAR(10) NOT NULL CHECK (type IN ('earn','redeem','refund','reverse','adjust')),
  points   INTEGER NOT NULL CHECK (points <> 0),
  balance_after INTEGER NOT NULL CHECK (balance_after >= 0),
  reason   VARCHAR(200),
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX ix_loyalty_user_created ON loyalty_transactions (user_id, created_at DESC, id DESC);
CREATE UNIQUE INDEX ux_loyalty_earn_once ON loyalty_transactions (order_id) WHERE type = 'earn';

ALTER TABLE orders
  ADD COLUMN coupon_code     VARCHAR(20),
  ADD COLUMN coupon_discount NUMERIC(10,2) NOT NULL DEFAULT 0,
  ADD COLUMN points_redeemed INTEGER       NOT NULL DEFAULT 0 CHECK (points_redeemed >= 0),
  ADD COLUMN points_discount NUMERIC(10,2) NOT NULL DEFAULT 0;
-- replaces the existing totals CHECK on orders
ALTER TABLE orders ADD CONSTRAINT ck_orders_discount_split
  CHECK (discount_total = coupon_discount + points_discount);
```

- **Existing orders:** they all have `discount_total = 0`, so the new CHECK holds after the defaults are applied.
- **Downgrade:** drops the constraint, the columns, then the three tables.
- **`ux_loyalty_earn_once`:** makes "earn at most once per order" a database guarantee.

### 4.2 Backend file changes

| File | Type | Change |
|---|---|---|
| `alembic/versions/0004_promotions.py` | new | §4.1 |
| `app/models/promotion.py` | new | `Coupon`, `CouponRedemption`, `LoyaltyTransaction` |
| `app/models/enums.py` | edit | `CouponType`, `LoyaltyTxnType` |
| `app/models/order.py` | edit | 4 new `Order` columns, and the CHECK constraint updated |
| `app/models/__init__.py` | edit | Export the new models |
| `app/services/promotion_service.py` | new | `validate_coupon(db, code, user, subtotal, *, lock)`, `coupon_discount()`, `record_redemption()`, `release_redemption()`, plus the admin CRUD |
| `app/services/loyalty_service.py` | new | `balance(user, *, lock)`, `validate_redeem()`, `redeem()`, `refund_for_cancel()`, `earn_for_delivery()`, `reverse_for_refund()`, `adjust()` |
| `app/services/order_service.py` | edit | **`checkout()`:** after the subtotal is computed, call `promotion_service.validate_coupon(lock=True)` and then `loyalty_service.validate_redeem()`, and pass `discount=coupon+points` to `calculate_totals`. After the order is inserted, call `record_redemption()` and `redeem()`. **`_cancel()`:** call `release_redemption()` and `refund_for_cancel()`. **`admin_update_status()`:** on `delivered`, call `earn_for_delivery()`. **`_refund_order_if_fully_returned()` / `admin_update_return()`:** on `refunded`, call `reverse_for_refund()`. Also `to_detail()` exposes the new fields. |
| `app/services/cart_service.py` | edit | Hold the applied coupon code on the cart (new nullable column `carts.coupon_code`, in the same migration). The cart view returns a `coupon` block and totals calculated with the discount. |
| `app/schemas/order.py` | edit | `CheckoutRequest.coupon_code`, `CheckoutRequest.points_to_redeem`; `OrderDetail.coupon_code / coupon_discount / points_redeemed / points_discount`; `CartOut.coupon` |
| `app/schemas/promotion.py` | new | `CouponIn/Out/Patch`, `CouponApply`, `LoyaltySummary`, `LoyaltyTxnOut`, `LoyaltyAdjustIn` |
| `app/api/v1/shopping.py` | edit | `POST/DELETE /cart/coupon` |
| `app/api/v1/account.py` | edit | `GET /account/loyalty`, `GET /account/loyalty/transactions` |
| `app/api/v1/admin.py` | edit | `/admin/coupons` CRUD; `POST /admin/users/{id}/loyalty-adjustments` |
| `app/core/permissions.py` | edit | `COUPONS_MANAGE`, `COUPONS_READ`, `LOYALTY_ADJUST`, with their role mapping |
| `app/services/settings_service.py` | edit | `features.coupons_enabled`, `features.loyalty_enabled` (default **false**); `FEATURE_ALIASES` gets `coupons`, `loyalty` |
| `app/services/behaviour_service.py` | edit | `DEFECTS`: `coupon_case_sensitive`, `loyalty_cap_off_by_one` |
| `app/db/privileges.py` | edit | Add `coupons`, `coupon_redemptions`, `loyalty_transactions` to `PRACTICE_READ_ONLY_TABLES`, so a SQL Practice student cannot award themselves points or coupons. The read-only MCP role is covered automatically. |
| `app/seed/data.py`, `app/seed/seeder.py` | edit | Coupons WELCOME10, SAVE5, EXPIRED20, ONEUSE; `standard_user` gets a 1,250-point `adjust` row with reason "Opening balance" |
| `tests/test_coupons.py`, `tests/test_loyalty.py` | new | Decision tables, the stacking examples E1–E5, and the concurrency test |

### 4.3 Key algorithm: checkout with discounts

```python
# order_service.checkout(), inside the existing transaction, after _lock_inventory()
subtotal = sum(line_totals)
coupon = promotion_service.validate_coupon(db, data.coupon_code, user, subtotal, lock=True) if data.coupon_code else None
coupon_disc = promotion_service.coupon_discount(coupon, subtotal) if coupon else Decimal("0")
points = data.points_to_redeem or 0
points_disc = loyalty_service.validate_redeem(db, user, points, subtotal - coupon_disc)  # locks the balance; raises LOYALTY_*
totals = calculate_totals(subtotal, coupon_disc + points_disc)     # existing function, unchanged
order = Order(..., discount_total=totals.discount_total,
              coupon_code=coupon and coupon.code, coupon_discount=coupon_disc,
              points_redeemed=points, points_discount=points_disc)
...
if coupon: promotion_service.record_redemption(db, coupon, user, order, coupon_disc)
if points: loyalty_service.redeem(db, user, order, points)
```

### 4.4 API summary (promotions)

| Method | Path | Permission | Success | Errors |
|---|---|---|---|---|
| POST | `/api/v1/cart/coupon` | `cart:manage` | 200 `CartOut` | 404 COUPON_NOT_FOUND, 409 COUPON_* , 403 FEATURE_DISABLED |
| DELETE | `/api/v1/cart/coupon` | `cart:manage` | 200 `CartOut` | — |
| POST | `/api/v1/checkout` | `orders:place` | 201 `OrderDetail` | existing errors + COUPON_*, LOYALTY_* |
| GET | `/api/v1/account/loyalty` | signed in | 200 `{balance, value}` | 403 FEATURE_DISABLED |
| GET | `/api/v1/account/loyalty/transactions` | signed in | 200 paginated | — |
| GET/POST | `/api/v1/admin/coupons` | `coupons:read` / `coupons:manage` | 200 / 201 | 409 COUPON_CODE_EXISTS, 422 |
| PATCH/DELETE | `/api/v1/admin/coupons/{id}` | `coupons:manage` | 200 / 204 | 404, 409 COUPON_IN_USE |
| POST | `/api/v1/admin/users/{id}/loyalty-adjustments` | `loyalty:adjust` | 201 | 409 LOYALTY_NEGATIVE_BALANCE, 422 |

### 4.5 Frontend file changes

| File | Type | Change |
|---|---|---|
| `src/components/shop/PromoCodeField.tsx` | new | Input, Apply and Remove controls; inline error with `role="alert"` |
| `src/components/shop/PointsRedeemField.tsx` | new | Balance, step-100 input and a "Use maximum" button |
| `src/pages/CartPage.tsx`, `src/pages/CheckoutPage.tsx` | edit | Mount the two components; show the coupon and points lines in the summary |
| `src/pages/OrderDetailPage.tsx` | edit | Separate "Coupon" and "Points" discount lines |
| `src/pages/RewardsPage.tsx` | new | Route `/account/rewards`: balance and paginated history |
| `src/pages/admin/CouponsAdminPage.tsx` | new | Route `/admin/coupons`: list, filters and create/edit dialog |
| `src/pages/admin/UsersAdminPage.tsx` | edit | "Adjust points" dialog |
| `src/components/layout/SiteHeader.tsx` | edit | Points chip |
| `src/components/admin/AdminLayout.tsx` | edit | "Coupons" nav item (`coupons:read`) |
| `src/App.tsx` | edit | 2 new routes |
| `src/api/endpoints.ts`, `src/api/types.ts` | edit | New calls and types |

## 5. Branch `feature/R1.1-wishlist` (F3)

### 5.1 Data model: migration `0003_wishlist` (MJ-75)

```sql
CREATE TABLE wishlist_items (
  id SERIAL PRIMARY KEY,
  user_id    INTEGER NOT NULL REFERENCES users(id)    ON DELETE CASCADE,
  product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  price_at_add        NUMERIC(10,2) NOT NULL,
  last_notified_price NUMERIC(10,2) NOT NULL,
  notify     BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (user_id, product_id)
);
CREATE INDEX ix_wishlist_product ON wishlist_items (product_id) WHERE notify;
-- notifications.type CHECK recreated with 'wishlist' added (built from NotificationType via check_in())
```

### 5.2 Backend file changes

| File | Type | Change |
|---|---|---|
| `alembic/versions/0003_wishlist.py` | new | §5.1 |
| `app/models/wishlist.py` | new | `WishlistItem` |
| `app/models/enums.py` | edit | `NotificationType.WISHLIST = "wishlist"` |
| `app/services/wishlist_service.py` | new | `list_items()`, `add()`, `remove()`, `set_notify()`, `move_to_cart()` (calls `cart_service.add_item`, then deletes the item), `on_price_change(product, old, new)`, `on_restock(product, old_qty, new_qty)` |
| `app/services/admin_service.py` | edit | `_apply_product_changes()`: when `price` decreases, call `wishlist_service.on_price_change`. `update_inventory()` / `adjust_inventory()`: when the quantity goes from 0 to more than 0, call `wishlist_service.on_restock`. |
| `app/services/notification_service.py` | edit | Helper `notify_wishlist(user_id, title, body, link)` |
| `app/schemas/wishlist.py` | new | `WishlistAdd`, `WishlistItemOut` (product summary, price_at_add, price_dropped_by, stock_state, notify), `WishlistNotifyPatch` |
| `app/api/v1/wishlist.py` | new | 5 endpoints (§5.3) |
| `app/api/v1/router.py` | edit | Include the wishlist router |
| `app/core/permissions.py` | edit | `WISHLIST_MANAGE`, added to the customer role |
| `app/services/settings_service.py` | edit | `features.wishlist_enabled` (default **false**); alias `wishlist` |
| `app/services/behaviour_service.py` | edit | `DEFECTS`: `wishlist_badge_stale` (UI layer); `problem_user` gets the "inverted heart" behaviour |
| `app/seed/data.py`, `app/seed/seeder.py` | edit | 3 wishlist items for `standard_user` (one out of stock) |
| `tests/test_wishlist.py` | new | Idempotency, limit, move-to-cart and alert triggers |

### 5.3 API summary (wishlist)

| Method | Path | Success | Errors |
|---|---|---|---|
| GET | `/api/v1/wishlist?sort=newest\|price_asc` | 200 `{items, count}` | 403 FEATURE_DISABLED |
| POST | `/api/v1/wishlist` `{product_id}` | 201 new / 200 existing | 404 PRODUCT_NOT_FOUND, 409 PRODUCT_UNAVAILABLE, 409 WISHLIST_FULL |
| DELETE | `/api/v1/wishlist/{product_id}` | 204 | — |
| PATCH | `/api/v1/wishlist/{product_id}` `{notify}` | 200 | 404 NOT_FOUND |
| POST | `/api/v1/wishlist/{product_id}/move-to-cart` | 200 `CartOut` | 409 INSUFFICIENT_STOCK, 409 PRODUCT_UNAVAILABLE |

All five endpoints require `wishlist:manage`.

### 5.4 Frontend file changes

| File | Type | Change |
|---|---|---|
| `src/components/shop/WishlistButton.tsx` | new | Heart toggle with `aria-pressed`; redirects guests to login |
| `src/components/shop/ProductCard.tsx`, `src/pages/ProductDetailPage.tsx` | edit | Mount `WishlistButton` |
| `src/pages/WishlistPage.tsx` | new | Route `/account/wishlist`: list, sort, move-to-cart, bell toggle and empty state |
| `src/components/layout/SiteHeader.tsx` | edit | Heart icon with count badge |
| `src/pages/NotificationsPage.tsx` | edit | "Wishlist" type filter |
| `src/App.tsx`, `src/api/endpoints.ts`, `src/api/types.ts` | edit | Route, calls and types |

## 6. Shared files: expected merge conflicts

Both branches change the files below. Each change is additive (new list entries, routes or imports), so conflicts are textual and resolved by keeping both sides.

| File | Promotions adds | Wishlist adds |
|---|---|---|
| `app/core/permissions.py` | 3 permissions | 1 permission |
| `app/services/settings_service.py` | 2 flags + 2 aliases | 1 flag + 1 alias |
| `app/services/behaviour_service.py` | 2 defects | 1 defect + persona behaviour |
| `app/models/enums.py` | 2 enums | 1 enum member |
| `app/seed/data.py`, `seeder.py` | coupons, points | wishlist items |
| `alembic/versions/` | `0004_promotions` | `0003_wishlist` (re-point `0004`'s `down_revision` at rebase) |
| `src/App.tsx`, `SiteHeader.tsx`, `endpoints.ts`, `types.ts` | routes, chip, calls | route, badge, calls |

## 7. Security

- **Server-side authority:** prices and discounts are calculated only on the server. The client sends a code and a point count, never an amount.
- **Authorisation:** every new endpoint is behind `require_permissions(...)` (`app/api/deps.py`). Customer endpoints act only on the caller's own data; there is no user id in the path.
- **Brute force:** the app has no rate limiter today, so coupon codes could be guessed. Codes are at least 4 characters and the risk is accepted for a training product (RAID R-06). A per-user attempt limit is a candidate for R1.2.
- **Audit:** admin coupon changes and points adjustments are audited (`audit_service`).
- **SQL Practice:** promotion tables are read-only for students (see §4.2, `privileges.py`).

## 8. Observability

The existing structured logging records `coupon_code`, `points_redeemed` and `order_number` on checkout. Earn, reverse and adjust events are logged at INFO. No new metrics backend is added.

## 9. Rollback

- **Runtime:** turn the feature flags off (`make setting KEY=features.coupons_enabled VALUE=false`). Data is kept, the UI is hidden and the API returns 403.
- **Schema:** `alembic downgrade -1`, once per feature. A `make backup` is taken before the release migration.
