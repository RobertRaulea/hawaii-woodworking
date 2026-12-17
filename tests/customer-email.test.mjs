import assert from "node:assert/strict";
import { test } from "node:test";

import { generateCustomerEmailHtml } from "../convex/lib/orderEmails.utils.ts";

const order = (overrides = {}) => ({
  _id: "orderid0000confirm01",
  _creationTime: 1,
  items: [
    { productId: "magnet", name: "Magnet Sibiu", price: 25, quantity: 2 },
  ],
  total: 75,
  paymentMethod: "card",
  paymentConfirmedAt: 1,
  shippingCost: 25,
  shipping: {
    firstName: "Ion",
    lastName: "Popescu",
    phone: "0700000000",
    address: {
      street: "Str. Florilor 1",
      city: "Sibiu",
      county: "SB",
      postalCode: "550001",
      country: "RO",
    },
  },
  customer: {
    email: "client@exemplu.ro",
    firstName: "Ion",
    lastName: "Popescu",
    shippingAddress: {
      street: "Str. Florilor 1",
      city: "Sibiu",
      county: "SB",
      postalCode: "550001",
      country: "RO",
    },
    billingAddress: {
      street: "Str. Florilor 1",
      city: "Sibiu",
      county: "SB",
      postalCode: "550001",
      country: "RO",
    },
  },
  ...overrides,
});

const token = "a".repeat(43);

test("confirmation email links the guest cancel page when the order has a token", () => {
  const html = generateCustomerEmailHtml(
    order({ accessToken: token }),
    { kind: "none" },
    false,
    false,
    "https://www.hawaiiproducts.ro",
  );
  assert.ok(html.includes("Te-ai răzgândit?"));
  assert.ok(html.includes("Vezi sau anulează comanda"));
  assert.ok(
    html.includes(`href="https://www.hawaiiproducts.ro/order/${token}"`),
  );
});

test("confirmation email renders the link for the TEST localhost site url", () => {
  const html = generateCustomerEmailHtml(
    order({ accessToken: token }),
    { kind: "none" },
    false,
    true,
    "http://127.0.0.1:5173",
  );
  assert.ok(
    html.includes(`href="http://127.0.0.1:5173/order/${token}"`),
  );
});

test("confirmation email hides the cancel block without a token, site url or safe href", () => {
  const noToken = generateCustomerEmailHtml(
    order(),
    { kind: "none" },
    false,
    false,
    "https://www.hawaiiproducts.ro",
  );
  assert.ok(!noToken.includes("Vezi sau anulează comanda"));

  const noSite = generateCustomerEmailHtml(
    order({ accessToken: token }),
    { kind: "none" },
    false,
    false,
  );
  assert.ok(!noSite.includes("Vezi sau anulează comanda"));

  const badSite = generateCustomerEmailHtml(
    order({ accessToken: token }),
    { kind: "none" },
    false,
    false,
    "http://evil.example",
  );
  assert.ok(!badSite.includes("Vezi sau anulează comanda"));
});
