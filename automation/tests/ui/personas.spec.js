// Persona behaviours (normal profile: personas on). Each test compares with standard_user.
import { expect, test } from "../support/fixtures.js";
import { ProductsPage } from "../pages/ProductsPage.js";

test("visual_user gets the visual-defect styles, standard_user does not", { tag: ["@TC-PER-009"] }, async ({ page, loginAs }) => {
  await loginAs("visual_user");
  await page.goto("/products");
  await expect(page.locator("[data-visual-defects]")).toHaveCount(1);
  const price = page.getByTestId("product-card-price").first();
  await expect(price).toHaveCSS("color", "rgb(220, 38, 38)"); // the deliberate red price
});

test("standard_user has no visual defects", { tag: ["@TC-PER-001"] }, async ({ page, loginAs }) => {
  await loginAs("standard_user");
  await page.goto("/products");
  await expect(page.getByTestId("product-card-price").first()).toBeVisible();
  await expect(page.locator("[data-visual-defects]")).toHaveCount(0);
});

test("problem_user: product cards link to the wrong product", { tag: ["@TC-PER-004"] }, async ({ page, loginAs }) => {
  await loginAs("problem_user");
  const products = new ProductsPage(page);
  await products.goto();
  const card = products.cards.first();
  const id = Number(await card.getAttribute("data-product-id"));
  await expect(card.getByTestId("product-card-name")).toHaveAttribute("href", `/products/${id + 1}`);
});

test("problem_user: sorting by price is ignored", { tag: ["@TC-PER-002"] }, async ({ page, loginAs }) => {
  await loginAs("problem_user");
  const products = new ProductsPage(page);
  await products.goto("?sort=price_asc");
  const prices = await products.prices();
  expect(prices).not.toEqual([...prices].sort((a, b) => a - b));
});

test("error_user: removing a cart line fails and the line stays", { tag: ["@TC-PER-006"] }, async ({ page, api, loginAs }) => {
  const client = await loginAs("error_user");
  await client.delete("/cart");
  await client.addToCart("BOO-002", 1);
  await page.goto("/cart");
  const [response] = await Promise.all([
    page.waitForResponse((r) => r.url().includes("/api/v1/cart/items/") && r.request().method() === "DELETE"),
    page.getByTestId("cart-item-BOO-002").getByTestId("cart-item-remove").click(),
  ]);
  expect(response.status()).toBe(500);
  expect(response.headers()["x-simulated-behaviour"]).toContain("persona:error_user");
  await expect(page.getByTestId("cart-item-BOO-002")).toBeVisible();
  await client.delete("/cart");
});
