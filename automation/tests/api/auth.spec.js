// Authentication and sessions: login, personas, tokens, refresh rotation, logout.
import { expect, test } from "../support/fixtures.js";
import { DEMO_PASSWORD } from "../support/env.js";
import { user } from "../support/seed.js";

const expectError = async (response, status, code) => {
  expect(response.status()).toBe(status);
  const body = await response.json();
  expect(body.error.code).toBe(code);
  expect(body.error.request_id).toBe(response.headers()["x-request-id"]); // one error contract everywhere
  return body.error;
};

test("standard_user logs in and gets tokens and a profile", { tag: ["@TC-AUTH-001"] }, async ({ api }) => {
  const response = await api.post("/auth/login", { username: "standard_user", password: DEMO_PASSWORD });
  expect(response.status()).toBe(200);
  const body = await response.json();
  expect(body.token_type).toBe("bearer");
  expect(body.access_token).toBeTruthy();
  expect(body.user).toMatchObject({ username: "standard_user", email: user("standard_user").email, roles: ["customer"] });
});

test("login also accepts the e-mail address", { tag: ["@TC-AUTH-002"] }, async ({ api }) => {
  const response = await api.post("/auth/login", { username: user("standard_user").email, password: DEMO_PASSWORD });
  expect(response.status()).toBe(200);
});

test("wrong password is rejected without revealing which field was wrong", { tag: ["@TC-AUTH-003", "@TC-AUTH-004"] }, async ({ api }) => {
  const error = await expectError(
    await api.post("/auth/login", { username: "standard_user", password: "wrong-password" }),
    401,
    "INVALID_CREDENTIALS",
  );
  const unknownUser = await (await api.post("/auth/login", { username: "nobody_here", password: "x".repeat(10) })).json();
  expect(unknownUser.error.message).toBe(error.message); // no username enumeration
});

test("locked_out_user is blocked after a correct password", { tag: ["@TC-AUTH-005"] }, async ({ api }) => {
  await expectError(
    await api.post("/auth/login", { username: "locked_out_user", password: DEMO_PASSWORD }),
    403,
    "ACCOUNT_LOCKED",
  );
});

test("missing fields return a validation error per field", { tag: ["@TC-API-006"] }, async ({ api }) => {
  const error = await expectError(await api.post("/auth/login", {}), 422, "VALIDATION_ERROR");
  expect(error.details.map((d) => d.field).sort()).toEqual(["password", "username"]);
});

for (const [label, headers] of [
  ["no token", {}],
  ["a malformed token", { Authorization: "Bearer not-a-jwt" }],
]) {
  test(`protected endpoints answer 401 with ${label}`, { tag: ["@TC-API-008"] }, async ({ api }) => {
    const response = await api.get("/auth/me", { headers });
    expect(response.status()).toBe(401);
    expect(response.headers()["www-authenticate"]).toBe("Bearer");
  });
}

test("refresh tokens rotate and cannot be reused", async ({ customer, api }) => {
  const first = await api.post("/auth/refresh", { refresh_token: customer.tokens.refresh_token });
  expect(first.status()).toBe(200);
  const rotated = await first.json();
  expect(rotated.refresh_token).not.toBe(customer.tokens.refresh_token);
  await expectError(await api.post("/auth/refresh", { refresh_token: customer.tokens.refresh_token }), 401, "TOKEN_REVOKED");
});

test("logout revokes the refresh token and is idempotent", { tag: ["@TC-AUTH-012"] }, async ({ customer, api }) => {
  const body = { refresh_token: customer.tokens.refresh_token };
  expect((await api.post("/auth/logout", body)).status()).toBe(204);
  expect((await api.post("/auth/logout", body)).status()).toBe(204);
  await expectError(await api.post("/auth/refresh", body), 401, "TOKEN_REVOKED");
});

test("registration rejects a duplicate username", { tag: ["@TC-AUTH-010"] }, async ({ customer, api }) => {
  const response = await api.post("/auth/register", {
    username: customer.user.username,
    email: `other_${customer.user.username}@example.com`,
    password: "Auto-Pass-123",
    first_name: "A",
    last_name: "B",
  });
  await expectError(response, 409, "USER_ALREADY_EXISTS");
});
