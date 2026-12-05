import { expect } from "@playwright/test";

export class CheckoutPage {
  /** @param {import('@playwright/test').Page} page */
  constructor(page) {
    this.page = page;
    this.form = page.getByTestId("checkout-form");
    this.placeOrder = page.getByTestId("place-order");
    this.error = page.getByTestId("checkout-error");
  }

  async goto() {
    await this.page.goto("/checkout");
    await expect(this.form).toBeVisible();
  }

  async payByCard(number, { holder = "Auto Tester", month = "12", year = "2035", cvc = "123" } = {}) {
    await this.page.getByTestId("payment-method-card").click();
    await this.page.getByTestId("card-number-input").fill(number);
    await this.page.getByTestId("card-holder-input").fill(holder);
    await this.page.getByTestId("card-month-select").selectOption(month);
    await this.page.getByTestId("card-year-select").selectOption(year);
    await this.page.getByTestId("card-cvc-input").fill(cvc);
  }

  async submit() {
    await this.placeOrder.click();
  }
}
