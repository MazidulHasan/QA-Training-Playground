// Admin product management and permission checks in the UI.
import { expect, test } from "../support/fixtures.js";
import { AdminProductsPage } from "../pages/AdminProductsPage.js";

test("an admin creates a product that then appears in the store, and deletes it", { tag: ["@TC-ADM-002"] }, async ({ page, loginAs }) => {
  const sku = `UI-${Date.now().toString(36).toUpperCase()}`;
  await loginAs("admin_user");
  const admin = new AdminProductsPage(page);
  await admin.goto();
  await admin.createButton.click();
  await admin.fillForm({
    sku, name: "UI Test Lamp", brand: "Testware", description: "Created by the Playwright suite.", price: 33.5, quantity: 7, categoryId: 1,
  });
  await admin.save();
  await admin.find(sku);
  await expect(admin.row(sku)).toContainText("UI Test Lamp");

  await page.goto(`/products?q=${sku}`);
  await expect(page.getByTestId(`product-card-${sku}`)).toContainText("$33.50");

  await admin.goto();
  await admin.find(sku);
  await admin.row(sku).getByTestId("admin-product-delete").click();
  await page.getByTestId("product-delete-dialog-confirm").click();
  await expect(admin.row(sku)).toHaveCount(0);
});

test("form validation lists every problem before anything is saved", { tag: ["@TC-ADM-003"] }, async ({ page, loginAs }) => {
  await loginAs("admin_user");
  const admin = new AdminProductsPage(page);
  await admin.goto();
  await admin.createButton.click();
  await page.getByTestId("product-save").click();
  for (const field of ["sku", "name", "description", "price"]) {
    await expect(page.getByTestId(`product-${field}-error`)).toBeVisible();
  }
  await expect(page.getByTestId("product-category_ids-error")).toBeVisible();
});

test("a customer who opens the back office sees 'Access denied'", { tag: ["@TC-ADM-014"] }, async ({ page, loginAs }) => {
  await loginAs("standard_user");
  await page.goto("/admin");
  await expect(page.getByTestId("access-denied")).toBeVisible();
});

test("support_user sees only the sections they may use", { tag: ["@TC-ADM-012"] }, async ({ page, loginAs }) => {
  await loginAs("support_user");
  await page.goto("/admin");
  await expect(page.getByTestId("admin-nav-orders")).toBeVisible();
  await expect(page.getByTestId("admin-nav-settings")).toHaveCount(0);
  await expect(page.getByTestId("admin-nav-behaviour")).toHaveCount(0);
  await page.goto("/admin/settings");
  await expect(page.getByTestId("access-denied")).toBeVisible();
});
