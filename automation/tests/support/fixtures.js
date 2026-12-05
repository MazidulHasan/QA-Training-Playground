import { test as base, expect } from "@playwright/test";

import { ApiClient } from "./api.js";
import { Db } from "./db.js";

/**
 * Playwright fixtures used by every spec:
 *
 *   api        anonymous API client
 *   admin      API client signed in as admin_user
 *   customer   a brand-new customer with a saved address (isolated data per test)
 *   db         read-only SQL checks (via the SQL Practice API)
 *   loginAs    signs the browser in as a user without using the login form
 */
export const test = base.extend({
  api: async ({ request }, use) => {
    await use(new ApiClient(request));
  },
  admin: async ({ api }, use) => {
    await use(await api.loginAs("admin_user"));
  },
  customer: async ({ api }, use) => {
    await use(await api.newCustomer());
  },
  db: async ({ admin }, use) => {
    await use(new Db(admin));
  },
  loginAs: async ({ page, api }, use) => {
    await use(async (usernameOrClient, password) => {
      const client =
        typeof usernameOrClient === "string" ? await api.loginAs(usernameOrClient, password) : usernameOrClient;
      const tokens = { accessToken: client.token, refreshToken: client.tokens.refresh_token };
      // Seed the session once per tab (sessionStorage survives navigations), so a later logout sticks.
      await page.addInitScript((value) => {
        if (!sessionStorage.getItem("qa_seeded")) {
          localStorage.setItem("qa_playground.auth", value);
          sessionStorage.setItem("qa_seeded", "1");
        }
      }, JSON.stringify(tokens));
      return client;
    });
  },
});

export { expect };
