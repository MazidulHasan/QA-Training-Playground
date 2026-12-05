import { expect } from "@playwright/test";

export class CartPage {
  /** @param {import('@playwright/test').Page} page */
  constructor(page) {
    this.page = page;
    this.items = page.getByTestId("cart-items");
    this.empty = page.getByTestId("cart-empty");
    this.grandTotal = page.getByTestId("cart-totals-grand-total");
    this.subtotal = page.getByTestId("cart-totals-subtotal");
    this.checkoutButton = page.getByTestId("cart-checkout");
  }

  async goto() {
    await this.page.goto("/cart");
    await expect(this.items.or(this.empty)).toBeVisible();
  }

  line(sku) {
    return this.page.getByTestId(`cart-item-${sku}`);
  }

  quantity(sku) {
    return this.line(sku).getByTestId("cart-item-quantity-value");
  }

  async increase(sku) {
    await this.line(sku).getByTestId("cart-item-increase").click();
  }

  async decrease(sku) {
    await this.line(sku).getByTestId("cart-item-decrease").click();
  }

  async remove(sku) {
    await this.line(sku).getByTestId("cart-item-remove").click();
  }
}
