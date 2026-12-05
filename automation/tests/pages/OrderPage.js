import { expect } from "@playwright/test";

export class OrderPage {
  /** @param {import('@playwright/test').Page} page */
  constructor(page) {
    this.page = page;
    this.detail = page.getByTestId("order-detail");
    this.number = page.getByTestId("order-number");
    this.status = page.getByTestId("order-status");
    this.confirmation = page.getByTestId("order-confirmation");
    this.cancelButton = page.getByTestId("order-cancel");
  }

  async goto(orderId) {
    await this.page.goto(`/orders/${orderId}`);
    await expect(this.detail).toBeVisible();
  }

  async cancel(reason = "Changed my mind") {
    await this.cancelButton.click();
    await this.page.getByTestId("cancel-reason-input").fill(reason);
    await this.page.getByTestId("cancel-dialog-confirm").click();
  }
}
