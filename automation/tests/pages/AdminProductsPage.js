import { expect } from "@playwright/test";

export class AdminProductsPage {
  /** @param {import('@playwright/test').Page} page */
  constructor(page) {
    this.page = page;
    this.table = page.getByTestId("admin-products-table");
    this.search = page.getByTestId("admin-search");
    this.createButton = page.getByTestId("product-create");
    this.dialog = page.getByTestId("product-dialog");
  }

  async goto() {
    await this.page.goto("/admin/products");
    await expect(this.table).toBeVisible();
  }

  row(sku) {
    return this.page.getByTestId(`admin-product-${sku}`);
  }

  async find(text) {
    await this.search.fill(text);
    await expect(this.page).toHaveURL(new RegExp(`q=${encodeURIComponent(text)}`));
  }

  async fillForm({ sku, name, brand, description, price, quantity, categoryId }) {
    const field = (key) => this.page.getByTestId(`product-${key}-input`);
    if (sku !== undefined) await field("sku").fill(sku);
    if (name !== undefined) await field("name").fill(name);
    if (brand !== undefined) await field("brand").fill(brand);
    if (description !== undefined) await this.page.getByTestId("product-description-input").fill(description);
    if (price !== undefined) await field("price").fill(String(price));
    if (quantity !== undefined) await field("quantity_available").fill(String(quantity));
    if (categoryId !== undefined) await this.page.getByTestId(`product-category-${categoryId}`).check();
  }

  async save() {
    await this.page.getByTestId("product-save").click();
    await expect(this.dialog).toBeHidden();
  }
}
