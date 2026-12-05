// Login success and failure, demo accounts, logout.
import { expect, test } from "../support/fixtures.js";
import { DEMO_PASSWORD } from "../support/env.js";
import { LoginPage } from "../pages/LoginPage.js";

test("standard_user logs in and lands on the account page", async ({ page }) => {
  const login = new LoginPage(page);
  await login.goto();
  await login.login("standard_user", DEMO_PASSWORD);
  await expect(page).toHaveURL(/\/account/);
  await expect(page.getByTestId("header-cart")).toBeVisible();
});

test("a wrong password shows an error and stays on the login page", async ({ page }) => {
  const login = new LoginPage(page);
  await login.goto();
  await login.login("standard_user", "wrong-password");
  await expect(login.error).toContainText("Invalid username or password");
  await expect(page).toHaveURL(/\/login/);
});

test("locked_out_user sees the locked-account message", async ({ page }) => {
  const login = new LoginPage(page);
  await login.goto();
  await login.login("locked_out_user", DEMO_PASSWORD);
  await expect(login.error).toContainText(/locked/i);
});

test("empty fields are validated in the browser", async ({ page }) => {
  const login = new LoginPage(page);
  await login.goto();
  await login.submit.click();
  await expect(page.getByTestId("login-username-error")).toBeVisible();
  await expect(page.getByTestId("login-password-error")).toBeVisible();
});

test("the login page lists the demo accounts", async ({ page }) => {
  const login = new LoginPage(page);
  await login.goto();
  for (const username of ["standard_user", "locked_out_user", "problem_user", "admin_user"]) {
    await expect(page.getByTestId(`demo-account-${username}`)).toBeVisible();
  }
});

test("logout ends the session", async ({ page, loginAs }) => {
  await loginAs("standard_user");
  await page.goto("/account");
  await page.getByTestId("user-menu-trigger").click();
  await page.getByTestId("user-menu-logout").click();
  await expect(page).toHaveURL(/\/login/);
  await page.goto("/orders");
  await expect(page).toHaveURL(/\/login/); // protected page redirects
});
