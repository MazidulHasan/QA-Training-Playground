import { expect } from "@playwright/test";

export class LoginPage {
  /** @param {import('@playwright/test').Page} page */
  constructor(page) {
    this.page = page;
    this.username = page.getByTestId("login-username-input");
    this.password = page.getByTestId("login-password-input");
    this.submit = page.getByTestId("login-submit");
    this.error = page.getByTestId("login-error");
    this.demoAccounts = page.getByTestId("demo-accounts");
  }

  async goto() {
    await this.page.goto("/login");
    await expect(this.submit).toBeVisible();
  }

  async login(username, password) {
    await this.username.fill(username);
    await this.password.fill(password);
    await this.submit.click();
  }
}
