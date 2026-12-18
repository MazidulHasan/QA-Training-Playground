// Back office: product CRUD, optimistic locking, the order workflow and role-based access.
import { expect, test } from "../support/fixtures.js";

const uniqueSku = (prefix) => `${prefix}-${Date.now().toString(36).toUpperCase()}${Math.floor(Math.random() * 1000)}`;
const newProduct = (sku) => ({
  sku,
  name: "API Test Product",
  description: "Created by the API test suite.",
  price: 19.99,
  category_ids: [1],
  quantity_available: 10,
});

test("product CRUD: create, read, update, patch, delete", { tag: ["@TC-ADM-002", "@TC-API-010"] }, async ({ admin, api }) => {
  const sku = uniqueSku("CRUD");
  const created = await admin.post("/admin/products", newProduct(sku));
  expect(created.status()).toBe(201);
  const { id } = await created.json();

  expect((await (await api.get(`/products/${id}`)).json()).sku).toBe(sku); // visible in the store

  const put = await admin.put(`/admin/products/${id}`, { ...newProduct(sku), name: "Renamed", price: 25 });
  expect(put.status()).toBe(200);
  expect(await put.json()).toMatchObject({ name: "Renamed", price: 25 });

  const patch = await admin.patch(`/admin/products/${id}`, { is_active: false });
  expect((await patch.json()).is_active).toBe(false);
  expect((await api.get(`/products/${id}`)).status()).toBe(404); // hidden from the store

  expect((await admin.delete(`/admin/products/${id}`)).status()).toBe(204);
  expect((await admin.get(`/admin/products/${id}`)).status()).toBe(404);
});

test("duplicate SKU → 409, invalid fields → 422 with details", { tag: ["@TC-ADM-003", "@TC-API-006"] }, async ({ admin }) => {
  const sku = uniqueSku("DUP");
  await admin.post("/admin/products", newProduct(sku));
  const duplicate = await admin.post("/admin/products", newProduct(sku));
  expect(duplicate.status()).toBe(409);
  expect((await duplicate.json()).error.code).toBe("SKU_ALREADY_EXISTS");

  const invalid = await admin.post("/admin/products", { ...newProduct("bad sku!"), price: -1, category_ids: [] });
  expect(invalid.status()).toBe(422);
  const fields = (await invalid.json()).error.details.map((d) => d.field);
  expect(fields).toEqual(expect.arrayContaining(["sku", "price", "category_ids"]));
});

test("inventory uses optimistic locking", { tag: ["@TC-ADM-006"] }, async ({ admin }) => {
  const { id } = await (await admin.post("/admin/products", newProduct(uniqueSku("LOCK")))).json();
  const { version } = await (await admin.get(`/admin/inventory/${id}`)).json();
  const first = await admin.patch(`/admin/inventory/${id}`, { quantity_available: 50, version });
  expect(first.status()).toBe(200);
  const stale = await admin.patch(`/admin/inventory/${id}`, { quantity_available: 60, version });
  expect(stale.status()).toBe(409);
  expect((await stale.json()).error.code).toBe("VERSION_CONFLICT");
});

test("order status workflow rejects skipped steps", { tag: ["@TC-ADM-007", "@TC-ADM-008"] }, async ({ admin, customer }) => {
  await customer.addToCart("BOO-002", 1);
  const order = await (await customer.checkout()).json(); // confirmed
  const jump = await admin.patch(`/admin/orders/${order.id}/status`, { status: "delivered" });
  expect(jump.status()).toBe(409);
  expect((await jump.json()).error.code).toBe("INVALID_STATUS_TRANSITION");
  for (const status of ["processing", "shipped", "delivered"]) {
    const step = await admin.patch(`/admin/orders/${order.id}/status`, { status });
    expect(step.status(), status).toBe(200);
  }
  expect((await (await customer.get(`/orders/${order.id}`)).json()).status).toBe("delivered");
});

test.describe("role-based access control", () => {
  for (const path of ["/admin/dashboard", "/admin/users", "/admin/settings", "/admin/behaviour"]) {
    test(`a customer gets 403 on ${path}`, { tag: ["@TC-ADM-014", "@TC-API-008"] }, async ({ api }) => {
      const customer = await api.loginAs("standard_user");
      expect((await customer.get(path)).status()).toBe(403);
    });
  }

  test("support_user can read orders but not change products or settings", { tag: ["@TC-ADM-013"] }, async ({ api }) => {
    const support = await api.loginAs("support_user");
    expect((await support.get("/admin/orders")).status()).toBe(200);
    const denied = await support.post("/admin/products", {});
    expect(denied.status()).toBe(403); // the permission is checked before the body
    expect((await denied.json()).error.details[0].message).toContain("products:write");
    expect((await support.get("/admin/settings")).status()).toBe(403);
  });

  test("anonymous requests get 401", { tag: ["@TC-API-008"] }, async ({ api }) => {
    expect((await api.get("/admin/dashboard")).status()).toBe(401);
  });
});
