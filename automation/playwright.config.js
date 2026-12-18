// @ts-check
import { defineConfig, devices } from "@playwright/test";

/**
 * Example suite for the QA Automation Training Playground.
 *
 *   BASE_URL            web app (default http://localhost:8080; the API is proxied under /api)
 *   ADMIN_PASSWORD      admin_user password (default Admin@123, see the project .env)
 *   DEMO_USER_PASSWORD  persona password (default Playground@123)
 *   RESET_DB=false      skip the database reset in global setup
 *
 * Projects:
 *   api        API + database checks, no browser, fully parallel
 *   ui         browser tests (Chromium), fully parallel
 *   behaviour  tests that switch the Behaviour Controller (global state): run last, one at a time
 */
const baseURL = process.env.BASE_URL ?? "http://localhost:8080";

export default defineConfig({
  testDir: "./tests",
  globalSetup: "./tests/support/global-setup.js",
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  workers: process.env.CI ? 2 : undefined,
  timeout: 30_000,
  expect: { timeout: 7_000 },
  // results.json feeds the "last run" column of the coverage dashboard (npm run coverage:dashboard).
  reporter: process.env.CI
    ? [["list"], ["html", { open: "never" }], ["junit", { outputFile: "test-results/junit.xml" }], ["json", { outputFile: "test-results/results.json" }]]
    : [["list"], ["html", { open: "never" }], ["json", { outputFile: "test-results/results.json" }]],
  use: {
    baseURL,
    testIdAttribute: "data-testid",
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    video: "retain-on-failure",
  },
  projects: [
    { name: "api", testDir: "./tests/api" },
    { name: "ui", testDir: "./tests/ui", use: { ...devices["Desktop Chrome"] } },
    {
      name: "behaviour",
      testDir: "./tests/behaviour",
      dependencies: ["api", "ui"],
      fullyParallel: false,
      use: { ...devices["Desktop Chrome"] },
    },
  ],
});
