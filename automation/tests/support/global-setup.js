import { request } from "@playwright/test";

import { ADMIN_PASSWORD, API, BASE_URL, RESET_DB } from "./env.js";

/**
 * Runs once before all tests: waits for the stack, resets the database to the seed (unless
 * RESET_DB=false) and applies the "normal" behaviour profile, so every run starts from the
 * same, predictable state.
 */
export default async function globalSetup() {
  const api = await request.newContext({ baseURL: BASE_URL });
  const deadline = Date.now() + 60_000;
  for (;;) {
    const ready = await api.get(`${API}/health/ready`).catch(() => null);
    if (ready?.ok()) break;
    if (Date.now() > deadline) throw new Error(`The application is not ready at ${BASE_URL}. Run 'make start'.`);
    await new Promise((resolve) => setTimeout(resolve, 2000));
  }

  const login = await api.post(`${API}/auth/login`, { data: { username: "admin_user", password: ADMIN_PASSWORD } });
  if (!login.ok()) throw new Error(`admin_user login failed (${login.status()}). Set ADMIN_PASSWORD to the value in .env.`);
  const headers = { Authorization: `Bearer ${(await login.json()).access_token}` };

  if (RESET_DB) {
    const reset = await api.post(`${API}/admin/behaviour/reset-database`, { headers, data: { confirm: "RESET" } });
    if (!reset.ok()) throw new Error(`Database reset failed (${reset.status()}): ${await reset.text()}`);
  }
  // A reset revokes sessions but the access token stays valid; sign in again to be safe.
  const again = await api.post(`${API}/auth/login`, { data: { username: "admin_user", password: ADMIN_PASSWORD } });
  const fresh = { Authorization: `Bearer ${(await again.json()).access_token}` };
  const profile = await api.post(`${API}/admin/behaviour/profiles/normal`, { headers: fresh, data: {} });
  if (!profile.ok()) throw new Error(`Could not apply the normal profile: ${profile.status()}`);
  await api.dispose();
}
