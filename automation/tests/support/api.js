import { API, passwordFor } from "./env.js";

/**
 * Thin wrapper around Playwright's APIRequestContext: adds the /api/v1 prefix and the bearer
 * token. Every method returns the raw APIResponse, so tests assert status codes themselves.
 */
export class ApiClient {
  /** @param {import('@playwright/test').APIRequestContext} request */
  constructor(request, token = null, user = null) {
    this.request = request;
    this.token = token;
    this.user = user;
  }

  headers(extra = {}) {
    return { ...(this.token ? { Authorization: `Bearer ${this.token}` } : {}), ...extra };
  }

  get(path, options = {}) {
    return this.request.get(API + path, { ...options, headers: this.headers(options.headers) });
  }
  post(path, data, options = {}) {
    return this.request.post(API + path, { ...options, data, headers: this.headers(options.headers) });
  }
  put(path, data, options = {}) {
    return this.request.put(API + path, { ...options, data, headers: this.headers(options.headers) });
  }
  patch(path, data, options = {}) {
    return this.request.patch(API + path, { ...options, data, headers: this.headers(options.headers) });
  }
  delete(path, options = {}) {
    return this.request.delete(API + path, { ...options, headers: this.headers(options.headers) });
  }

  /** Returns a new client signed in as `username`. */
  async loginAs(username, password = passwordFor(username)) {
    const response = await this.request.post(`${API}/auth/login`, { data: { username, password } });
    if (!response.ok()) throw new Error(`Login as ${username} failed: ${response.status()} ${await response.text()}`);
    const body = await response.json();
    const client = new ApiClient(this.request, body.access_token, body.user);
    client.tokens = body;
    return client;
  }

  /** Registers a brand-new customer (unique per call) and returns a signed-in client. */
  async newCustomer({ withAddress = true } = {}) {
    const id = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
    const username = `auto_${id}`;
    const password = "Auto-Pass-123";
    const created = await this.request.post(`${API}/auth/register`, {
      data: { username, email: `${username}@example.com`, password, first_name: "Auto", last_name: "Tester" },
    });
    if (created.status() !== 201) throw new Error(`Registration failed: ${created.status()} ${await created.text()}`);
    const client = await this.loginAs(username, password);
    client.password = password;
    if (withAddress) {
      const address = await client.post("/addresses", ADDRESS);
      client.addressId = (await address.json()).id;
    }
    return client;
  }

  async productId(sku) {
    const response = await this.get(`/products?q=${encodeURIComponent(sku)}&page_size=5`);
    const match = (await response.json()).items.find((p) => p.sku === sku);
    if (!match) throw new Error(`Product ${sku} not found in the catalogue`);
    return match.id;
  }

  async addToCart(sku, quantity = 1) {
    return this.post("/cart/items", { product_id: await this.productId(sku), quantity });
  }

  checkout(payment = { method: "card", card: VISA }, { idempotencyKey, addressId = this.addressId } = {}) {
    return this.post(
      "/checkout",
      { shipping_address_id: addressId, payment },
      idempotencyKey ? { headers: { "Idempotency-Key": idempotencyKey } } : {},
    );
  }
}

export const ADDRESS = {
  label: "Home",
  full_name: "Auto Tester",
  line1: "1 Automation Street",
  city: "Testville",
  state: "CA",
  postal_code: "90001",
  country: "US",
};

export const VISA = { number: "4242 4242 4242 4242", holder_name: "Auto Tester", expiry_month: 12, expiry_year: 2035, cvc: "123" };
