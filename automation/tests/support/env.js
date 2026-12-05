/** Test configuration. Values match the defaults in the project's .env.example. */
export const BASE_URL = process.env.BASE_URL ?? "http://localhost:8080";
export const API = "/api/v1";
export const DEMO_PASSWORD = process.env.DEMO_USER_PASSWORD ?? "Playground@123";
export const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD ?? "Admin@123";
export const RESET_DB = (process.env.RESET_DB ?? "true") !== "false";

/** Password for a persona account. */
export const passwordFor = (username) => (username === "admin_user" ? ADMIN_PASSWORD : DEMO_PASSWORD);
