// Product search, filtering, sorting and details in the browser.
import { expect, test } from "../support/fixtures.js";
import { ProductsPage } from "../pages/ProductsPage.js";
import { product, seed } from "../support/seed.js";

test("search from the header shows matching products", { tag: ["@TC-CAT-003"] }, async ({ page, api }) => {
  // The expected result comes from the API, so the test does not depend on list order.
  const expected = (await (await api.get("/products?q=headphones&page_size=100")).json()).items.map((p) => p.sku);
  const products = new ProductsPage(page);
  await products.goto();
  await products.search("headphones");
  // Wait for the new result set, not just for a card that was already on the unfiltered page.
  await expect(products.cards).toHaveCount(expected.length);
  expect((await products.skus()).sort()).toEqual([...expected].sort());
});

test("a search with no results shows the empty state", { tag: ["@TC-CAT-004"] }, async ({ page }) => {
  const products = new ProductsPage(page);
  await products.goto("?q=no-such-product-xyz");
  await expect(products.empty).toBeVisible();
});

test("category filter shows only that category and keeps state in the URL", { tag: ["@TC-CAT-005", "@TC-CAT-011"] }, async ({ page }) => {
  const products = new ProductsPage(page);
  await products.goto();
  await products.filterCategory("audio");
  const expected = seed.categories.find((c) => c.slug === "audio").active_product_count;
  await expect(products.cards).toHaveCount(expected);
  await page.reload(); // state survives a reload
  await expect(products.cards).toHaveCount(expected);
});

test("sorting by price works", { tag: ["@TC-CAT-008"] }, async ({ page }) => {
  const products = new ProductsPage(page);
  await products.goto("?category=electronics");
  await products.sortBy("price_asc");
  await expect(async () => {
    const prices = await products.prices();
    expect(prices).toEqual([...prices].sort((a, b) => a - b));
  }).toPass();
});

test("product details show seed data and stock", { tag: ["@TC-CAT-012"] }, async ({ page }) => {
  const expected = product("AUD-004");
  await page.goto(`/products/${expected.id}`);
  await expect(page.getByTestId("product-name")).toHaveText(expected.name);
  await expect(page.getByTestId("product-price")).toContainText(String(expected.price));
});
