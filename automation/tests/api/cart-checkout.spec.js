// Cart rules, checkout, payments, idempotency and race conditions.
import { expect, test } from "../support/fixtures.js";
import { VISA } from "../support/api.js";
import { cards, product, seed, totals } from "../support/seed.js";

const code = async (response) => (await response.json()).error?.code;

test("totals are calculated by the backend from current prices", { tag: ["@TC-CART-002", "@TC-CART-009"] }, async ({ customer }) => {
  await customer.addToCart("SPO-004", 1);
  const cart = await (await customer.addToCart("SPO-004", 2)).json(); // merges into one line
  expect(cart.items).toHaveLength(1);
  expect(cart.items[0].quantity).toBe(3);
  expect(cart.totals).toMatchObject(totals(3 * product("SPO-004").price));
});

test("orders under the free-shipping threshold pay shipping", { tag: ["@TC-CART-007"] }, async ({ customer }) => {
  const cart = await (await customer.addToCart("BOO-002", 1)).json();
  expect(cart.totals.shipping_total).toBe(seed.store_rules.standard_shipping_fee);
});

test.describe("quantity boundaries", () => {
  const max = seed.store_rules.max_quantity_per_item;
  for (const [quantity, status, errorCode] of [
    [0, 422, "VALIDATION_ERROR"],
    [-1, 422, "VALIDATION_ERROR"],
    [1, 201, undefined],
    [max, 201, undefined],
    [max + 1, 422, "QUANTITY_LIMIT_EXCEEDED"],
  ]) {
    test(`quantity ${quantity} → ${status}`, { tag: ["@TC-CART-004"] }, async ({ customer }) => {
      const response = await customer.addToCart("SPO-004", quantity);
      expect(response.status()).toBe(status);
      if (errorCode) expect(await code(response)).toBe(errorCode);
    });
  }
});

test("cannot add more than the stock", { tag: ["@TC-CART-005"] }, async ({ customer }) => {
  const scarce = product("AUD-004");
  const response = await customer.addToCart("AUD-004", scarce.quantity_available + 1);
  expect(response.status()).toBe(409);
  expect(await code(response)).toBe("INSUFFICIENT_STOCK");
});

test("an out-of-stock product cannot be added", { tag: ["@TC-CAT-013"] }, async ({ customer }) => {
  const response = await customer.addToCart("AUD-005", 1);
  expect(response.status()).toBe(409);
});

test("invalid payloads and missing fields", { tag: ["@TC-API-007"] }, async ({ customer }) => {
  for (const body of [{}, { product_id: "abc", quantity: 1 }, { quantity: 1 }, { product_id: 1, quantity: 1.5 }]) {
    const response = await customer.post("/cart/items", body);
    expect(response.status(), JSON.stringify(body)).toBe(422);
    expect(await code(response)).toBe("VALIDATION_ERROR");
  }
  expect((await customer.post("/cart/items", { product_id: 999999, quantity: 1 })).status()).toBe(404);
});

test("successful card checkout creates a confirmed order and empties the cart", { tag: ["@TC-CHK-001"] }, async ({ customer }) => {
  await customer.addToCart("CLO-001", 2);
  const response = await customer.checkout();
  expect(response.status()).toBe(201);
  const order = await response.json();
  expect(order.status).toBe("confirmed");
  expect(order.order_number).toMatch(/^ORD-\d{6}$/);
  expect(order.grand_total).toBe(totals(2 * product("CLO-001").price).grand_total);
  expect(order.payments[0]).toMatchObject({ method: "card", status: "captured", card_last4: "4242" });
  expect((await (await customer.get("/cart")).json()).items).toEqual([]);
});

test("a declined card returns 402, records a failed order and keeps the cart", { tag: ["@TC-CHK-004"] }, async ({ customer }) => {
  await customer.addToCart("CLO-001", 1);
  const response = await customer.checkout({ method: "card", card: { ...VISA, number: cards.declined } });
  expect(response.status()).toBe(402);
  expect(await code(response)).toBe("PAYMENT_DECLINED");
  expect((await (await customer.get("/cart")).json()).items).toHaveLength(1);
  const history = await (await customer.get("/orders")).json();
  expect(history.items[0].status).toBe("payment_failed");
});

test("a card number failing the Luhn check creates nothing", { tag: ["@TC-CHK-006"] }, async ({ customer }) => {
  await customer.addToCart("CLO-001", 1);
  const response = await customer.checkout({ method: "card", card: { ...VISA, number: cards.invalidLuhn } });
  expect(response.status()).toBe(422);
  expect(await code(response)).toBe("INVALID_CARD_NUMBER");
  expect((await (await customer.get("/orders")).json()).total).toBe(0);
});

test("checkout with an empty cart is rejected", { tag: ["@TC-CHK-008"] }, async ({ customer }) => {
  const response = await customer.checkout();
  expect(response.status()).toBe(409);
  expect(await code(response)).toBe("CART_EMPTY");
});

test("duplicate checkout requests with the same Idempotency-Key create one order", { tag: ["@TC-CHK-009"] }, async ({ customer }) => {
  await customer.addToCart("BOO-002", 1);
  const key = `idem-${Date.now()}`;
  const [first, second] = await Promise.all([
    customer.checkout(undefined, { idempotencyKey: key }),
    customer.checkout(undefined, { idempotencyKey: key }),
  ]);
  const statuses = [first.status(), second.status()].sort();
  expect(statuses).toEqual([200, 201]);
  const ids = new Set([(await first.json()).id, (await second.json()).id]);
  expect(ids.size).toBe(1);
  const replay = first.status() === 200 ? first : second;
  expect(replay.headers()["idempotent-replayed"]).toBe("true");
  expect((await (await customer.get("/orders")).json()).total).toBe(1);
});

test("two buyers racing for the last unit: one order, one 409", { tag: ["@TC-CHK-010"] }, async ({ api, admin }) => {
  const sku = `RACE-${Date.now().toString(36).toUpperCase()}`;
  const created = await admin.post("/admin/products", {
    sku, name: "Last Unit", description: "Race-condition test product.", price: 10, category_ids: [1], quantity_available: 1,
  });
  expect(created.status()).toBe(201);
  const [a, b] = await Promise.all([api.newCustomer(), api.newCustomer()]);
  await Promise.all([a.addToCart(sku, 1), b.addToCart(sku, 1)]);
  const results = await Promise.all([a.checkout(), b.checkout()]);
  expect(results.map((r) => r.status()).sort()).toEqual([201, 409]);
  const stock = await (await admin.get(`/admin/inventory?q=${sku}`)).json();
  expect(stock.items[0].quantity_available).toBe(0); // never negative
});

test("cancelling an order restores stock", { tag: ["@TC-ORD-003"] }, async ({ customer, admin }) => {
  const id = product("ELE-002").id;
  const stockOf = async () => (await (await admin.get(`/admin/inventory/${id}`)).json()).quantity_available;
  await customer.addToCart("ELE-002", 2);
  const order = await (await customer.checkout()).json();
  const afterPurchase = await stockOf();
  const cancelled = await customer.post(`/orders/${order.id}/cancel`, { reason: "Ordered by mistake" });
  expect(cancelled.status()).toBe(200);
  expect((await cancelled.json()).status).toBe("cancelled");
  expect(await stockOf()).toBe(afterPurchase + 2);
});

test("customers cannot see each other's orders (404, not 403)", { tag: ["@TC-ORD-007"] }, async ({ api, customer }) => {
  await customer.addToCart("BOO-002", 1);
  const order = await (await customer.checkout()).json();
  const other = await api.newCustomer();
  const response = await other.get(`/orders/${order.id}`);
  expect(response.status()).toBe(404);
  expect(await code(response)).toBe("ORDER_NOT_FOUND");
});
