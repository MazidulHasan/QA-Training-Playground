// Cart operations, checkout and order cancellation through the UI.
import { expect, test } from "../support/fixtures.js";
import { CartPage } from "../pages/CartPage.js";
import { CheckoutPage } from "../pages/CheckoutPage.js";
import { OrderPage } from "../pages/OrderPage.js";
import { ProductsPage } from "../pages/ProductsPage.js";
import { cards, product, totals } from "../support/seed.js";

const money = (n) => `$${n.toFixed(2)}`;

test("add to cart from the product list updates the header badge", { tag: ["@TC-CART-001"] }, async ({ page, customer, loginAs }) => {
  await loginAs(customer);
  const products = new ProductsPage(page);
  await products.goto("?q=SPO-004");
  await products.addToCart("SPO-004");
  await expect(page.getByTestId("header-cart-count")).toHaveText("1");
});

test("change quantities and remove a line; totals follow", { tag: ["@TC-CART-003", "@TC-CART-006"] }, async ({ page, customer, loginAs }) => {
  await customer.addToCart("SPO-004", 1);
  await customer.addToCart("BOO-002", 1);
  await loginAs(customer);
  const cart = new CartPage(page);
  await cart.goto();
  await cart.increase("SPO-004");
  await expect(cart.quantity("SPO-004")).toHaveText("2");
  await cart.remove("BOO-002");
  await expect(cart.line("BOO-002")).toHaveCount(0);
  await expect(cart.grandTotal).toHaveText(money(totals(2 * product("SPO-004").price).grand_total));
});

test("checkout with a card shows the order confirmation", { tag: ["@TC-CHK-001"] }, async ({ page, customer, loginAs }) => {
  await customer.addToCart("CLO-001", 1);
  await loginAs(customer);
  const checkout = new CheckoutPage(page);
  await checkout.goto();
  await checkout.payByCard(cards.visa);
  await checkout.submit();
  const order = new OrderPage(page);
  await expect(order.confirmation).toBeVisible();
  await expect(order.number).toHaveText(/ORD-\d{6}/);
  await expect(order.status).toHaveAttribute("data-status", "confirmed");
});

test("a declined card shows an error and keeps the cart", { tag: ["@TC-CHK-004"] }, async ({ page, customer, loginAs }) => {
  await customer.addToCart("CLO-001", 1);
  await loginAs(customer);
  const checkout = new CheckoutPage(page);
  await checkout.goto();
  await checkout.payByCard(cards.declined);
  await checkout.submit();
  await expect(checkout.error).toContainText(/declined/i);
  expect((await (await customer.get("/cart")).json()).items).toHaveLength(1);
});

test("a customer cancels an order", { tag: ["@TC-ORD-003"] }, async ({ page, customer, loginAs }) => {
  await customer.addToCart("BOO-002", 1);
  const placed = await (await customer.checkout()).json();
  await loginAs(customer);
  const order = new OrderPage(page);
  await order.goto(placed.id);
  await order.cancel();
  await expect(order.status).toHaveAttribute("data-status", "cancelled");
  await expect(order.cancelButton).toHaveCount(0);
});
