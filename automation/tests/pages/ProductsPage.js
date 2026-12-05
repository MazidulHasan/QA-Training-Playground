import { expect } from "@playwright/test";

export class ProductsPage {
  /** @param {import('@playwright/test').Page} page */
  constructor(page) {
    this.page = page;
    this.grid = page.getByTestId("product-grid");
    this.cards = page.locator('[data-testid^="product-card-"][data-product-id]');
    this.heading = page.getByTestId("products-heading");
    this.searchInput = page.getByTestId("header-search-input");
    this.sort = page.getByTestId("sort-select");
    this.empty = page.getByTestId("products-empty");
    this.pagination = page.getByTestId("pagination");
  }

  async goto(query = "") {
    await this.page.goto(`/products${query}`);
    await expect(this.grid.or(this.empty)).toBeVisible();
  }

  card(sku) {
    return this.page.getByTestId(`product-card-${sku}`);
  }

  async search(text) {
    await this.searchInput.fill(text);
    await this.searchInput.press("Enter");
    await expect(this.page).toHaveURL(/q=/);
  }

  async filterCategory(slug) {
    await this.page.getByTestId(`filter-category-${slug}`).click();
    await expect(this.page).toHaveURL(new RegExp(`category=${slug}`));
  }

  async sortBy(value) {
    await this.sort.selectOption(value);
    await expect(this.page).toHaveURL(new RegExp(`sort=${value}`));
  }

  /** Prices of the visible cards, in display order. */
  async prices() {
    await expect(this.cards.first()).toBeVisible();
    const texts = await this.cards.getByTestId("product-card-price").allInnerTexts();
    return texts.map((t) => Number(t.replace(/[^0-9.]/g, "")));
  }

  async skus() {
    await expect(this.cards.first()).toBeVisible();
    const ids = await this.cards.evaluateAll((els) => els.map((el) => el.getAttribute("data-testid")));
    return ids.map((id) => id.replace("product-card-", ""));
  }

  async addToCart(sku) {
    await this.card(sku).getByTestId("add-to-cart").click();
  }
}
