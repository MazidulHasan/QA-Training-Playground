// Catalogue: search, filters, sorting, pagination and seed-data checks.
import { expect, test } from "../support/fixtures.js";
import { product, seed } from "../support/seed.js";

const items = async (api, query) => {
  const response = await api.get(`/products${query}`);
  expect(response.status()).toBe(200);
  return response.json();
};

test("product details match the seed data", { tag: ["@TC-CAT-012"] }, async ({ api }) => {
  const expected = product("AUD-001");
  const body = await (await api.get(`/products/${expected.id}`)).json();
  expect(body).toMatchObject({ sku: "AUD-001", name: expected.name, price: expected.price, quantity_available: expected.quantity_available });
  expect(body.max_order_quantity).toBe(Math.min(expected.quantity_available, seed.store_rules.max_quantity_per_item));
});

test("search is case-insensitive and matches name, brand and SKU", { tag: ["@TC-CAT-003", "@TC-CAT-004"] }, async ({ api }) => {
  for (const q of ["wireless", "WIRELESS", "auralis", "aud-001"]) {
    const body = await items(api, `?q=${q}`);
    expect(body.total, `search "${q}"`).toBeGreaterThan(0);
  }
  expect((await items(api, "?q=no-such-product-xyz")).total).toBe(0);
});

test("a parent category includes its sub-categories", { tag: ["@TC-CAT-005"] }, async ({ api }) => {
  const audio = seed.categories.find((c) => c.slug === "audio");
  const body = await items(api, "?category=audio&page_size=100");
  expect(body.total).toBe(audio.active_product_count);
  expect(body.items.every((p) => p.categories.some((c) => c.slug === "audio"))).toBe(true);
});

test("price filter bounds are inclusive", { tag: ["@TC-CAT-006"] }, async ({ api }) => {
  const body = await items(api, "?min_price=18.99&max_price=18.99");
  expect(body.items.map((p) => p.sku)).toContain("SPO-004");
  expect(body.items.every((p) => p.price === 18.99)).toBe(true);
});

for (const [sort, compare] of [
  ["price_asc", (a, b) => a <= b],
  ["price_desc", (a, b) => a >= b],
]) {
  test(`sort=${sort} orders by price`, { tag: ["@TC-CAT-008"] }, async ({ api }) => {
    const prices = (await items(api, `?sort=${sort}&page_size=100`)).items.map((p) => p.price);
    for (let i = 1; i < prices.length; i += 1) expect(compare(prices[i - 1], prices[i])).toBe(true);
  });
}

test("pagination covers every product exactly once", { tag: ["@TC-CAT-010", "@TC-API-009"] }, async ({ api }) => {
  const total = (await items(api, "?category=electronics&page_size=100")).total;
  const pageSize = 5;
  const seen = [];
  const first = await items(api, `?category=electronics&page_size=${pageSize}`);
  expect(first.pages).toBe(Math.ceil(total / pageSize));
  for (let page = 1; page <= first.pages; page += 1) {
    seen.push(...(await items(api, `?category=electronics&page_size=${pageSize}&page=${page}`)).items.map((p) => p.id));
  }
  expect(seen.length).toBe(total);
  expect(new Set(seen).size).toBe(total); // no duplicates between pages
});

test("a page beyond the last one is empty, not an error", { tag: ["@TC-API-009"] }, async ({ api }) => {
  const body = await items(api, "?page=999");
  expect(body.items).toEqual([]);
});

for (const [query, status, code] of [
  ["?page=0", 422, "VALIDATION_ERROR"],
  ["?page_size=101", 422, "VALIDATION_ERROR"],
  ["?sort=cheapest", 422, "VALIDATION_ERROR"],
  ["?min_price=50&max_price=10", 422, "INVALID_PRICE_RANGE"],
  ["?category=no-such-category", 404, "CATEGORY_NOT_FOUND"],
]) {
  test(`invalid query ${query} → ${status} ${code}`, { tag: ["@TC-CAT-007"] }, async ({ api }) => {
    const response = await api.get(`/products${query}`);
    expect(response.status()).toBe(status);
    expect((await response.json()).error.code).toBe(code);
  });
}

test("inactive products are hidden from the storefront", { tag: ["@TC-CAT-002"] }, async ({ api }) => {
  const inactive = seed.products.find((p) => !p.is_active);
  expect((await api.get(`/products/${inactive.id}`)).status()).toBe(404);
  expect((await items(api, `?q=${inactive.sku}`)).total).toBe(0);
});
