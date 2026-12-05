// Runs the Postman collection with Newman on any OS (npm scripts use cmd.exe on Windows, so
// shell-style ${VAR:-default} expansion is not available there).
//   BASE_URL, ADMIN_PASSWORD and DEMO_USER_PASSWORD override the environment file's defaults.
import { fileURLToPath } from "node:url";

import newman from "newman";

const here = (name) => fileURLToPath(new URL(name, import.meta.url));

const envVar = [];
if (process.env.BASE_URL) envVar.push({ key: "baseUrl", value: `${process.env.BASE_URL.replace(/\/$/, "")}/api/v1` });
if (process.env.ADMIN_PASSWORD) envVar.push({ key: "adminPassword", value: process.env.ADMIN_PASSWORD });
if (process.env.DEMO_USER_PASSWORD) envVar.push({ key: "demoPassword", value: process.env.DEMO_USER_PASSWORD });

newman.run(
  {
    collection: here("./qa-playground.postman_collection.json"),
    environment: here("./local.postman_environment.json"),
    envVar,
    reporters: process.env.CI ? ["cli", "junit"] : ["cli"],
    reporter: { junit: { export: "test-results/newman-junit.xml" } },
  },
  (error, summary) => {
    if (error) throw error;
    const failures = summary.run.failures.length;
    process.exitCode = failures ? 1 : 0;
  },
);
