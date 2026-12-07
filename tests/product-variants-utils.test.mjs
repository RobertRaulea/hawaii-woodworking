import assert from "node:assert/strict";
import { test } from "node:test";

import {
  groupStorefrontProducts,
  guessSizeLabel,
  replaceVariantSuffix,
  stripVariantSuffix,
  variantSizeLabel,
  withVariantSuffix,
} from "../shared/productVariants.utils.ts";

const sizeOptions = (value) => [{ key: "size", value }];

const stockAccess = {
  getStock: (product) => product.stock,
  setStock: (entry, value) => {
    entry.stock = value;
  },
};

test("variantSizeLabel returns the size option value", () => {
  assert.equal(
    variantSizeLabel({ variantOptions: sizeOptions("15x20 cm") }),
    "15x20 cm",
  );
  assert.equal(variantSizeLabel({}), undefined);
  assert.equal(variantSizeLabel({ variantOptions: [] }), undefined);
});

test("withVariantSuffix appends the label unless already present", () => {
  assert.equal(withVariantSuffix("Icoană", "15x20 cm"), "Icoană 15x20 cm");
  assert.equal(withVariantSuffix("  Icoană  ", "15x20 cm"), "Icoană 15x20 cm");
  assert.equal(
    withVariantSuffix("Icoană 15X20 CM", "15x20 cm"),
    "Icoană 15X20 CM",
  );
});

test("stripVariantSuffix removes the size label and trailing separators", () => {
  for (const separator of [" ", "-", "–", "—", ",", " - "]) {
    assert.equal(
      stripVariantSuffix(`Icoană${separator}15x20 cm`, sizeOptions("15x20 cm")),
      "Icoană",
      separator,
    );
  }
  assert.equal(
    stripVariantSuffix("Icoană 15X20 CM", sizeOptions("15x20 cm")),
    "Icoană",
  );
  assert.equal(
    stripVariantSuffix("Icoană mică", sizeOptions("15x20 cm")),
    "Icoană mică",
  );
  assert.equal(stripVariantSuffix("Icoană", undefined), "Icoană");
  assert.equal(
    stripVariantSuffix("Icoană 15x20 cm", sizeOptions("   ")),
    "Icoană 15x20 cm",
  );
});

test("replaceVariantSuffix swaps or appends the label", () => {
  assert.equal(
    replaceVariantSuffix("Icoană 15x20 cm", "15x20 cm", "36x38 cm"),
    "Icoană 36x38 cm",
  );
  assert.equal(
    replaceVariantSuffix("Icoană - 15x20 cm", "15x20 cm", "36x38 cm"),
    "Icoană 36x38 cm",
  );
  assert.equal(
    replaceVariantSuffix("Icoană", "15x20 cm", "36x38 cm"),
    "Icoană 36x38 cm",
  );
});

const variant = (id, overrides = {}) => ({
  id,
  name: "Icoană",
  price: 100,
  stock: 3,
  trackStock: true,
  variantGroupId: "group-1",
  variantOptions: sizeOptions("15x20 cm"),
  variantPosition: 0,
  imageUrls: [],
  ...overrides,
});

test("guessSizeLabel detects a trailing dimension", () => {
  assert.equal(guessSizeLabel("Icoană 15x20 cm"), "15x20 cm");
  assert.equal(guessSizeLabel("Icoană - 37 x 27 cm"), "37 x 27 cm");
  assert.equal(guessSizeLabel("Icoană 10X15cm"), "10X15cm");
  assert.equal(guessSizeLabel("Platou 30×40 cm"), "30×40 cm");
  assert.equal(guessSizeLabel("Rama 21x29,7 mm"), "21x29,7 mm");
});

test("guessSizeLabel returns undefined without a trailing dimension", () => {
  assert.equal(guessSizeLabel("Icoană"), undefined);
  assert.equal(guessSizeLabel("Icoană 15x20 cm ediție"), undefined);
  assert.equal(guessSizeLabel("Set 2 icoane"), undefined);
  assert.equal(guessSizeLabel("  "), undefined);
});

test("groupStorefrontProducts keeps ungrouped products and order", () => {
  const a = { id: "a", name: "A", price: 10, stock: 1 };
  const b = { id: "b", name: "B", price: 20, stock: 2 };
  assert.deepEqual(groupStorefrontProducts([a, b], stockAccess), [a, b]);
});

test("groupStorefrontProducts collapses a group to its primary member", () => {
  const small = variant("v1", {
    name: "Icoană 15x20 cm",
    price: 100,
    stock: 2,
  });
  const large = variant("v2", {
    name: "Icoană 36x38 cm",
    price: 180,
    stock: 5,
    variantOptions: sizeOptions("36x38 cm"),
    variantPosition: 1,
    imageUrls: ["/large.png"],
  });
  const other = { id: "x", name: "Alt produs", price: 50, stock: 1 };
  const grouped = groupStorefrontProducts([other, large, small], stockAccess);
  assert.equal(grouped.length, 2);
  assert.equal(grouped[0], other);
  const entry = grouped[1];
  assert.equal(entry.id, "v1");
  assert.equal(entry.name, "Icoană");
  assert.equal(entry.price, 100);
  assert.deepEqual(entry.imageUrls, ["/large.png"]);
  assert.equal(entry.stock, 7);
  assert.equal(entry.trackStock, true);
  assert.equal(entry.variantCount, 2);
});

test("groupStorefrontProducts strips translated names too", () => {
  const small = variant("v1", {
    name: "Icoană 15x20 cm",
    name_en: "Icon 15x20 cm",
    variantOptions: sizeOptions("15x20 cm"),
  });
  const [entry] = groupStorefrontProducts([small, variant("v2")], stockAccess);
  assert.equal(entry.name, "Icoană");
  assert.equal(entry.name_en, "Icon");
});

test("groupStorefrontProducts is out of stock only when every member is", () => {
  const empty = variant("v1", { stock: 0 });
  const stocked = variant("v2", { stock: 4, variantPosition: 1 });
  const [entry] = groupStorefrontProducts([empty, stocked], stockAccess);
  assert.equal(entry.trackStock, true);
  assert.equal(entry.stock, 4);

  const [allEmpty] = groupStorefrontProducts(
    [variant("a", { stock: 0 }), variant("b", { stock: 0, variantPosition: 1 })],
    stockAccess,
  );
  assert.equal(allEmpty.stock, 0);

  const untracked = variant("v3", { trackStock: false, stock: undefined });
  const [untrackedEntry] = groupStorefrontProducts(
    [variant("v4", { stock: 0 }), untracked],
    stockAccess,
  );
  assert.equal(untrackedEntry.trackStock, false);
  assert.equal(untrackedEntry.stock, undefined);
});

test("groupStorefrontProducts works for the convex getAll shape", () => {
  const convexAccess = {
    getStock: (product) => product.availableStock,
    setStock: (entry, value) => {
      entry.availableStock = value;
    },
  };
  const a = {
    _id: "p1",
    name: "Icoană 15x20 cm",
    price: 90,
    availableStock: 0,
    trackStock: true,
    variantGroupId: "g",
    variantOptions: sizeOptions("15x20 cm"),
    variantPosition: 0,
  };
  const b = { ...a, _id: "p2", price: 70, availableStock: 2, variantPosition: 1 };
  const [entry] = groupStorefrontProducts([a, b], convexAccess);
  assert.equal(entry._id, "p1");
  assert.equal(entry.price, 70);
  assert.equal(entry.availableStock, 2);
});
