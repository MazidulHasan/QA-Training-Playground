import { readFileSync } from "node:fs";

/**
 * Deterministic seed data (automation/fixtures/seed-data.json), generated from the real seed with
 * `make fixtures`. Use it instead of hard-coding ids, prices and stock in tests.
 */
export const seed = JSON.parse(readFileSync(new URL("../../fixtures/seed-data.json", import.meta.url), "utf8"));

export function product(sku) {
  const found = seed.products.find((p) => p.sku === sku);
  if (!found) throw new Error(`No seed product ${sku}`);
  return found;
}

export function user(username) {
  const found = seed.users.find((u) => u.username === username);
  if (!found) throw new Error(`No seed user ${username}`);
  return found;
}

export function order(orderNumber) {
  const found = seed.orders.find((o) => o.order_number === orderNumber);
  if (!found) throw new Error(`No seed order ${orderNumber}`);
  return found;
}

export const cards = {
  visa: seed.test_cards.approved[0],
  declined: "4000 0000 0000 0002",
  insufficientFunds: "4000 0000 0000 9995",
  invalidLuhn: seed.test_cards.invalid_luhn,
};

/** Purchase targets with plenty of stock, so parallel tests never run them out. */
export const BUYABLE = ["SPO-004", "CLO-001", "BOO-002", "ELE-002"];

/** Backend price rules, the same as app/core/pricing.py. */
export function totals(subtotal) {
  const r = seed.store_rules;
  const round = (n) => Math.round(n * 100) / 100;
  const shipping = subtotal >= r.free_shipping_threshold || subtotal === 0 ? 0 : r.standard_shipping_fee;
  const tax = round(subtotal * r.tax_rate);
  return { subtotal: round(subtotal), shipping_total: shipping, tax_total: tax, grand_total: round(subtotal + shipping + tax) };
}
