import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as cart from '../convex/cart.ts';
import { fixture } from './helpers/convexFixture.mjs';

test('a tracked product reports its physical stock', async () => {
  const db = fixture();
  await db.ctx.db.patch('magnet', { stock: 8 });
  const result = await db.run(cart.availability, { productIds: ['magnet'] });
  assert.deepEqual(result, [
    { productId: 'magnet', sellable: true, availableStock: 8 },
  ]);
});

test('needs_review claims reduce the reported availability', async () => {
  const db = fixture();
  await db.ctx.db.patch('magnet', { stock: 8 });
  db.seed('orders', 'order-1', {
    customerId: 'customer-1',
    items: [{ productId: 'magnet', name: 'Magnet Sibiu', price: 25, quantity: 5 }],
    total: 125,
    status: 'paid',
    stripeSessionId: 'session-1',
    createdAt: 1,
    inventoryStatus: 'needs_review',
  });
  const result = await db.run(cart.availability, { productIds: ['magnet'] });
  assert.deepEqual(result, [
    { productId: 'magnet', sellable: true, availableStock: 3 },
  ]);
});

test('an untracked product reports a null stock while staying sellable', async () => {
  const db = fixture();
  await db.ctx.db.patch('magnet', { trackStock: false, stock: 8 });
  const result = await db.run(cart.availability, { productIds: ['magnet'] });
  assert.deepEqual(result, [
    { productId: 'magnet', sellable: true, availableStock: null },
  ]);
});

test('inactive and archived products are not sellable', async () => {
  const db = fixture();
  await db.ctx.db.patch('magnet', { active: false });
  await db.ctx.db.patch('brad', { archivedAt: 1 });
  const result = await db.run(cart.availability, {
    productIds: ['magnet', 'brad'],
  });
  assert.deepEqual(result, [
    { productId: 'magnet', sellable: false, availableStock: 0 },
    { productId: 'brad', sellable: false, availableStock: 0 },
  ]);
});

test('malformed ids resolve to unavailable instead of throwing', async () => {
  const db = fixture();
  const result = await db.run(cart.availability, {
    productIds: ['not a real id Ș¤'],
  });
  assert.deepEqual(result, [
    { productId: 'not a real id Ș¤', sellable: false, availableStock: 0 },
  ]);
});

test('duplicate ids are deduplicated', async () => {
  const db = fixture();
  const result = await db.run(cart.availability, {
    productIds: ['magnet', 'magnet', 'brad', 'magnet'],
  });
  assert.deepEqual(
    result.map((row) => row.productId),
    ['magnet', 'brad'],
  );
});

test('more than 100 unique ids are rejected', async () => {
  const db = fixture();
  await assert.rejects(
    db.run(cart.availability, {
      productIds: Array.from({ length: 101 }, (_, i) => `product-${i}`),
    }),
  );
});
