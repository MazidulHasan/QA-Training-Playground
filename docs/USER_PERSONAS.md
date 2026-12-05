# User personas and training behaviours

The playground ships with demo accounts whose behaviour is **deliberate and repeatable**: the
same action by the same persona gives the same result every time. Nothing here is random.
Use them to practise negative testing, performance assertions, error handling and visual checks.

Passwords come from `.env` (`DEMO_USER_PASSWORD` for customers, `ADMIN_PASSWORD` for
`admin_user`) and are shown on the login page.

## The personas

| Username | Layer | Behaviour |
|---|---|---|
| `standard_user` | — | Always normal and predictable. Never affected by persona behaviours. Your baseline. |
| `locked_out_user` | auth | Login fails with `403 ACCOUNT_LOCKED` after a correct password. An account state, so it applies in every mode. |
| `problem_user` | API | `GET /products` ignores the `sort` parameter: results always come back in "featured" order. |
| | API | `PATCH /cart/items/{id}` answers `200` but the quantity does not change. |
| | UI | Every product shows the same placeholder image. |
| | UI | Product cards link to the *next* product id: a different product opens, or a 404 for the last one. |
| `performance_glitch_user` | API | Login, product list, product details and checkout each take an extra `performance_glitch_delay_ms` (default **3000 ms**). |
| `error_user` | API | Removing a cart line fails with `500 INTERNAL_ERROR`; the line stays in the cart. |
| | API | Creating or editing an address fails with `500 INTERNAL_ERROR`. |
| | API | Checkout with a card fails with `502 PAYMENT_GATEWAY_ERROR` and nothing is recorded. PayPal and cash on delivery work. |
| `visual_user` | UI | Visual defects on the storefront: tilted logo, misplaced orange cart badge, red letter-spaced prices, product names cut to one line, every second "Add to cart" button shifted, serif italic product title. |
| `admin_user` | — | Full back-office access, including the Behaviour Controller and database reset. |
| `support_user` | — | Limited back office (orders, returns, reviews, users read-only). Cannot see Settings or Behaviour. |

The seed also contains eight ordinary customers (for example `olivia_martin`, and the
deactivated `ethan_davis`) with addresses, orders, reviews and returns.

### How a persona behaviour is implemented

* Each persona is the `users.persona` column, not a hard-coded username check, so it is
  visible in SQL (`SELECT username, persona FROM users`).
* **API behaviours** live in the backend services (`app/services/behaviour_service.py` and the
  `persona_active(...)` calls in the cart, catalogue, account, auth and order services).
  They work the same for the web app, Postman, pytest or any other client.
* **UI behaviours** are applied by the web app from the signed-in user's `persona` and the
  `behaviour.personas_enabled` flag of `GET /api/v1/config/public` (`frontend/src/hooks/useBehaviour.ts`).
  `visual_user` gets a `data-visual-defects` attribute on the storefront shell; the CSS in
  `frontend/src/index.css` targets stable `data-testid` hooks.
* Every API effect is reported in the `X-Simulated-Behaviour` response header, for example
  `persona:error_user:cart_remove_fails`, and in **Admin › Behaviour › Recent simulated effects**.

### Turning persona behaviours off

The **clean** profile (`make profile-clean`) switches persona behaviours off: every account then
behaves like `standard_user` (except `locked_out_user`, whose account stays locked). Use it when
a run must not depend on personas. `make personas-on` / `make personas-off` toggle them on their
own; the delay of `performance_glitch_user` is set in **Admin › Behaviour › Persona behaviours**
or with `PUT /api/v1/admin/behaviour/personas`.

## Behaviour modes

The Behaviour Controller (**Admin › Behaviour**, `/api/v1/admin/behaviour`, or `make`) changes
how the whole application behaves, for every user. A **profile** sets everything at once; the
individual controls change one part.

| Profile | `make` | What happens |
|---|---|---|
| `normal` | `make profile-normal` | No simulation. Persona behaviours on. The default. |
| `slow` | `make profile-slow [DELAY=1500]` | Every `/api` response is delayed by `DELAY` ms. |
| `unstable` | `make profile-unstable [FAILURE_RATE=20]` | `FAILURE_RATE`% of `/api` requests fail with `500`, 5% wait 10 s and fail with `504`. |
| `broken` | `make profile-broken` | Every intentional defect below is on. |
| `clean` | `make profile-clean` | No simulation **and** persona behaviours off. For deterministic automation runs. |

When several parts are switched on separately (for example `make slow-on` and then
`make chaos-on`), the mode shows as **custom**. The current mode is always visible in the dark
bar at the top of every page (`data-testid="behaviour-mode"`) and in `GET /api/v1/config/public`.

### Slow mode options

| Setting | Applies to |
|---|---|
| `global_delay_ms` | Every backend response, including Swagger and the OpenAPI document. |
| `api_delay_ms` | Every `/api/...` request (`make slow-on DELAY=2000`). |
| `db_delay_ms` | Once per request, before its first database query. |
| `endpoint_delays` | Extra delay for one path prefix: `make api-slow ENDPOINT=/api/v1/products DELAY=3000` slows `/api/v1/products` and `/api/v1/products/17`, but not `/api/v1/categories`. |

Delays add up. `make slow-off` removes all of them.

### Unstable mode options

| Setting | Effect |
|---|---|
| `failure_rate` | % of `/api` requests answered with `500 INTERNAL_ERROR` (`make chaos-on FAILURE_RATE=20`). |
| `timeout_rate` / `timeout_ms` | % of `/api` requests that wait `timeout_ms` and then answer `504 GATEWAY_TIMEOUT` (`TIMEOUT_RATE=5`). |
| `endpoint_failures` | Failure % for one path prefix, overriding `failure_rate` there: `make api-fail ENDPOINT=/api/v1/checkout RATE=50`. |
| `fail_after_processing` | Off: the request is rejected *before* it runs, so nothing changes. On: the request runs (an order really is created) and only then is the answer replaced by a 500. Ideal for practising retries with `Idempotency-Key`. |
| `seed` | Makes the sequence of failures repeatable: with `make chaos-on FAILURE_RATE=50 SEED=42` the same requests fail in the same order after every change. |

`make chaos-off` stops all failure injection.

### Broken mode defects

`make broken-on` turns on all defects; `make broken-on DEFECTS=cart_tax_miscalculated,ui_price_rounding`
turns on a selection; `make broken-off` turns them off. They can also be ticked one by one in
**Admin › Behaviour**.

| Key | Layer | Symptom (what a good test catches) |
|---|---|---|
| `cart_tax_miscalculated` | API | The cart charges 18% tax instead of 8%; the order is right, so cart total ≠ order total. |
| `search_case_sensitive` | API | Search matches the exact letter case only: `WIRELESS` finds nothing, although several products are wireless. |
| `pagination_overlap` | API | From page 2 on, each page starts with the last product of the previous page. |
| `price_sort_reversed` | API | "Price: low to high" returns the most expensive products first, and vice versa. |
| `cancel_keeps_stock` | API | Cancelling succeeds but the stock is not given back. The audit log still says `stock_restored: true`: only a database check finds it. |
| `cart_ignores_stock` | API | The cart accepts more units than in stock; the error only appears at checkout (`409 INSUFFICIENT_STOCK`). |
| `ui_cart_badge_stale` | UI | The header cart count keeps the value from page load. |
| `ui_checkout_double_submit` | UI | "Place order" stays enabled while submitting and each click sends a new `Idempotency-Key`: a double click creates two orders. |
| `ui_price_rounding` | UI | Product cards show prices rounded down to whole dollars. |
| `ui_login_error_hidden` | UI | A rejected login shows no error message. |

API defects affect the storefront endpoints only; the back office always shows true data, so it
can be used to verify what really happened.

## Test Lab

`/lab` (header link **Test Lab**) is a page of small dynamic-element challenges, independent of
personas and modes: generated `id` attributes, an element that appears after a delay, a list in
a new order on every load, a message that disappears after 3 seconds, a button that is enabled
later, and stock that refreshes from the API every 5 seconds. Each element keeps a stable
`data-testid`. Add `?seed=42` to make the random parts repeatable and `?delay=500` to change the
waiting times.

## Suggested exercises

1. Log in as each persona and write one test per behaviour above that **passes for
   `standard_user` and fails for the persona**.
2. Measure login time for `standard_user` and `performance_glitch_user`; assert a budget of 1 s.
3. With `error_user`, assert the cart still contains the line after a failed removal (UI and API).
4. Run `make profile-unstable FAILURE_RATE=30` and make a flaky test stable with retries; then
   prove with `fail_after_processing` and the `Idempotency-Key` header that retrying checkout
   never creates two orders.
5. Run `make profile-broken` and find all ten defects without reading this page.
6. Run your suite in `make profile-clean` and check that it is green, then `make reset-db` and
   run it again: the results must be identical.
