// Database checks: the API and the database must tell the same story.
// Queries run through the SQL Practice API (see support/db.js); the database is never exposed.
import { expect, test } from "../support/fixtures.js";
import { lit } from "../support/db.js";
import { product, seed } from "../support/seed.js";

test("an order, its items and its payment are consistent", { tag: ["@TC-CHK-012"] }, async ({ customer, db }) => {
  await customer.addToCart("SPO-004", 2);
  await customer.addToCart("CLO-001", 1);
  const order = await (await customer.checkout()).json();

  const row = await db.one(`
    SELECT o.status, o.subtotal, o.tax_total, o.shipping_total, o.grand_total,
           (SELECT sum(line_total) FROM order_items WHERE order_id = o.id) AS items_total,
           (SELECT count(*) FROM order_items WHERE order_id = o.id) AS lines,
           (SELECT amount FROM payments WHERE order_id = o.id AND status = 'captured') AS captured
    FROM orders o WHERE o.order_number = ${lit(order.order_number)}`);
  expect(row.status).toBe("confirmed");
  expect(Number(row.lines)).toBe(2);
  expect(Number(row.items_total)).toBe(Number(row.subtotal)); // lines add up to the subtotal
  expect(Number(row.captured)).toBe(Number(row.grand_total)); // the payment matches the total
  expect(Number(row.grand_total)).toBeCloseTo(Number(row.subtotal) + Number(row.tax_total) + Number(row.shipping_total), 2);
});

test("order lines keep the purchase-time price after a price change", { tag: ["@TC-CHK-011"] }, async ({ customer, admin, db }) => {
  const sku = `PRICE-${Date.now().toString(36).toUpperCase()}`;
  const { id } = await (
    await admin.post("/admin/products", {
      sku, name: "Price History", description: "Price change test product.", price: 10, category_ids: [1], quantity_available: 5,
    })
  ).json();
  await customer.addToCart(sku, 1);
  const order = await (await customer.checkout()).json();
  await admin.patch(`/admin/products/${id}`, { price: 99 });
  const line = await db.one(`SELECT unit_price FROM order_items oi JOIN orders o ON o.id = oi.order_id
                             WHERE o.order_number = ${lit(order.order_number)}`);
  expect(Number(line.unit_price)).toBe(10);
});

test("checkout decrements inventory by the ordered quantity", async ({ customer, db }) => {
  const id = product("CLO-001").id;
  const before = Number((await db.one(`SELECT quantity_available FROM inventory WHERE product_id = ${id}`)).quantity_available);
  await customer.addToCart("CLO-001", 3);
  expect((await customer.checkout()).status()).toBe(201);
  const after = Number((await db.one(`SELECT quantity_available FROM inventory WHERE product_id = ${id}`)).quantity_available);
  // Other tests may buy the same product in parallel, so the drop is at least 3.
  expect(before - after).toBeGreaterThanOrEqual(3);
});

test("referential integrity: no orphans and no negative stock", async ({ db }) => {
  const orphans = await db.one(`
    SELECT (SELECT count(*) FROM order_items oi LEFT JOIN orders o ON o.id = oi.order_id WHERE o.id IS NULL) AS items,
           (SELECT count(*) FROM payments p LEFT JOIN orders o ON o.id = p.order_id WHERE o.id IS NULL) AS payments,
           (SELECT count(*) FROM inventory WHERE quantity_available < 0) AS negative_stock`);
  expect(orphans).toEqual({ items: 0, payments: 0, negative_stock: 0 });
});

test("seed orders are still present with their original totals", async ({ db }) => {
  const first = seed.orders[0];
  const row = await db.one(`SELECT grand_total FROM orders WHERE order_number = ${lit(first.order_number)}`);
  expect(Number(row.grand_total)).toBe(first.grand_total);
});

test("the API's order list matches the database", { tag: ["@TC-ORD-001"] }, async ({ customer, db }) => {
  await customer.addToCart("BOO-002", 1);
  await customer.checkout();
  const apiOrders = (await (await customer.get("/orders")).json()).items.map((o) => o.order_number);
  const dbOrders = (
    await db.query(`SELECT o.order_number FROM orders o JOIN users u ON u.id = o.user_id
                    WHERE u.username = ${lit(customer.user.username)} ORDER BY o.id DESC`)
  ).map((r) => r.order_number);
  expect(apiOrders).toEqual(dbOrders);
});
