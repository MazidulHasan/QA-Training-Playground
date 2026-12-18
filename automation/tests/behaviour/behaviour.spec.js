// Advanced scenarios that switch the Behaviour Controller. They change global state, so this
// project runs after "api" and "ui", one test at a time, and always restores the normal profile.
import { expect, test } from "../support/fixtures.js";
import { ProductsPage } from "../pages/ProductsPage.js";
import { product } from "../support/seed.js";

test.describe.configure({ mode: "serial" });

test.afterEach(async ({ admin }) => {
  await admin.post("/admin/behaviour/profiles/normal", {});
});

/** Retries an API call on 5xx, like a resilient client would. Returns the final response and attempts. */
async function withRetry(call, { attempts = 5 } = {}) {
  for (let attempt = 1; ; attempt += 1) {
    const response = await call();
    if (response.status() < 500 || attempt === attempts) return { response, attempt };
  }
}

test("slow API: one endpoint is delayed and the response says so", { tag: ["@TC-BEH-003"] }, async ({ admin, api }) => {
  await admin.put("/admin/behaviour/slow", {
    global_delay_ms: 0, api_delay_ms: 0, db_delay_ms: 0, endpoint_delays: { "/api/v1/products": 1500 },
  });
  const started = Date.now();
  const slow = await api.get("/products");
  expect(Date.now() - started).toBeGreaterThanOrEqual(1500);
  expect(slow.headers()["x-simulated-behaviour"]).toBe("slow:1500ms");
  const fast = Date.now();
  await api.get("/categories");
  expect(Date.now() - fast).toBeLessThan(1000);
});

test("API timeouts: a client-side timeout fires before the slow response", { tag: ["@TC-BEH-007"] }, async ({ admin, api }) => {
  await admin.put("/admin/behaviour/slow", {
    global_delay_ms: 0, api_delay_ms: 3000, db_delay_ms: 0, endpoint_delays: {},
  });
  await expect(api.get("/categories", { timeout: 1000 })).rejects.toThrow(/Timeout/i);
});

test("UI under slow mode: the loading state appears, then the products", { tag: ["@TC-BEH-001"] }, async ({ admin, page }) => {
  await admin.put("/admin/behaviour/slow", {
    global_delay_ms: 0, api_delay_ms: 0, db_delay_ms: 0, endpoint_delays: { "/api/v1/products": 2000 },
  });
  const products = new ProductsPage(page);
  await page.goto("/products");
  await expect(page.getByTestId("behaviour-mode")).toHaveText("slow");
  await expect(products.cards.first()).toBeVisible({ timeout: 10_000 }); // a fixed 2 s sleep would be flaky
});

test("intermittent failures: seeded chaos is repeatable and retries recover", { tag: ["@TC-BEH-005", "@TC-BEH-006"] }, async ({ admin, api }) => {
  const chaos = { failure_rate: 50, timeout_rate: 0, timeout_ms: 10000, endpoint_failures: {}, fail_after_processing: false, seed: 42 };
  await admin.put("/admin/behaviour/chaos", chaos);
  const run1 = [];
  for (let i = 0; i < 10; i += 1) run1.push((await api.get("/categories")).status());
  await admin.put("/admin/behaviour/chaos", chaos); // re-applying restarts the seeded sequence
  const run2 = [];
  for (let i = 0; i < 10; i += 1) run2.push((await api.get("/categories")).status());
  expect(run2).toEqual(run1); // same seed → same failures: a "flaky" test you can reproduce
  expect(run1).toContain(500);

  const { response, attempt } = await withRetry(() => api.get("/categories"), { attempts: 10 });
  expect(response.status()).toBe(200);
  console.log(`recovered after ${attempt} attempt(s)`);
});

test("retrying a checkout that failed after processing never creates a second order", { tag: ["@TC-BEH-008"] }, async ({ admin, customer }) => {
  await customer.addToCart("BOO-002", 1);
  await admin.put("/admin/behaviour/chaos", {
    failure_rate: 0, timeout_rate: 0, timeout_ms: 10000, endpoint_failures: { "/api/v1/checkout": 100 },
    fail_after_processing: true, seed: null,
  });
  const key = `retry-${Date.now()}`;
  const first = await customer.checkout(undefined, { idempotencyKey: key });
  expect(first.status()).toBe(500); // the client thinks it failed...
  await admin.post("/admin/behaviour/profiles/normal", {});
  const retry = await customer.checkout(undefined, { idempotencyKey: key });
  expect(retry.status()).toBe(200); // ...but the order exists: the retry is a replay
  expect(retry.headers()["idempotent-replayed"]).toBe("true");
  expect((await (await customer.get("/orders")).json()).total).toBe(1);
});

test("broken mode: the cart total and the order total disagree", { tag: ["@TC-BEH-009"] }, async ({ admin, customer }) => {
  await admin.put("/admin/behaviour/broken", { defects: ["cart_tax_miscalculated"] });
  await customer.addToCart("SPO-004", 3);
  const cart = await (await customer.get("/cart")).json();
  const order = await (await customer.checkout()).json();
  expect(cart.totals.grand_total).not.toBe(order.grand_total); // this is the bug a good test catches
});

test("broken mode UI defect: prices lose their cents", { tag: ["@TC-BEH-013"] }, async ({ admin, page }) => {
  await admin.put("/admin/behaviour/broken", { defects: ["ui_price_rounding"] });
  const expected = product("AUD-001"); // 89.99 in the seed
  await page.goto(`/products?q=${expected.sku}`);
  await expect(page.getByTestId(`product-card-${expected.sku}`).getByTestId("product-card-price")).toHaveText("$89.00");
});

test("clean profile: personas behave like standard_user", { tag: ["@TC-PER-011"] }, async ({ admin, api }) => {
  await admin.post("/admin/behaviour/profiles/clean", {});
  const problem = await api.loginAs("problem_user");
  const response = await problem.get("/products?sort=price_asc&page_size=100");
  expect(response.headers()["x-simulated-behaviour"]).toBeUndefined();
  const prices = (await response.json()).items.map((p) => p.price);
  expect(prices).toEqual([...prices].sort((a, b) => a - b));
});
