import assert from 'node:assert/strict';
import { beforeEach, after, test } from 'node:test';
import { fixture } from './helpers/convexFixture.mjs';
import * as orders from '../convex/orders.ts';
import { placeCodOrder } from '../convex/codOrders.ts';
import { ORDER_ACCESS_TOKEN_PATTERN } from '../convex/lib/orderAccess.utils.ts';

const keys = ['APP_ENV', 'CONVEX_CLOUD_URL', 'CLERK_JWT_ISSUER_DOMAIN', 'SITE_URL', 'CHECKOUT_ENABLED'];
const original = Object.fromEntries(keys.map((k) => [k, process.env[k]]));
beforeEach(() => {
  Object.assign(process.env, {
    APP_ENV: 'test',
    CONVEX_CLOUD_URL: 'https://exuberant-fox-228.convex.cloud',
    CLERK_JWT_ISSUER_DOMAIN: 'https://choice-fowl-16.clerk.accounts.dev',
    SITE_URL: 'http://127.0.0.1:5173',
    CHECKOUT_ENABLED: 'true',
  });
});
after(() => { for (const k of keys) { if (original[k] === undefined) delete process.env[k]; else process.env[k] = original[k]; } });

const address = {
  street: 'Str. Florilor 1',
  city: 'Sibiu',
  county: 'SB',
  postalCode: '550001',
  country: 'RO',
};

const seedCustomer = (db, id = 'cust-1', fields = {}) => {
  db.seed('customers', id, {
    clerkUserId: 'user_cust',
    email: 'client@exemplu.ro',
    firstName: 'Prenume',
    lastName: 'Nume',
    shippingAddress: address,
    billingAddress: address,
    newsletter: false,
    createdAt: 1,
    ...fields,
  });
};

const guestToken = (id) => `${id}${'x'.repeat(Math.max(0, 43 - id.length))}`;

const seedOrder = (db, id, fields = {}) => {
  db.seed('orders', id, {
    customerId: 'cust-1',
    items: [
      { productId: 'magnet', name: 'Magnet Sibiu', price: 25, quantity: 2 },
    ],
    total: 50,
    status: 'pending',
    stripeSessionId: `sess-${id}`,
    accessToken: guestToken(id),
    inventoryStatus: 'pending',
    shipping: {
      firstName: 'Prenume',
      lastName: 'Nume',
      phone: '+40712345678',
      address,
    },
    createdAt: Date.now(),
    ...fields,
  });
};

// Card order fully paid with stock applied (stock already deducted to 98).
const seedPaidCard = (db, id = 'o-card', fields = {}) => {
  seedOrder(db, id, {
    status: 'paid',
    paymentMethod: 'card',
    paymentConfirmedAt: Date.now(),
    inventoryStatus: 'applied',
    inventoryAppliedItems: [
      { productId: 'magnet', name: 'Magnet Sibiu', quantity: 2 },
    ],
    ...fields,
  });
  return id;
};

const cancelMovements = (db) =>
  db.all('stockMovements').filter((m) => m.kind === 'online_cancel');
const noticeJobs = (db, kind) =>
  db.jobs().filter((job) => job.args?.kind === kind);

test('createPendingOrder and placeCodOrder stamp a 43-char access token', async () => {
  const db = fixture();
  seedCustomer(db);
  const orderId = await db.run(orders.createPendingOrder, {
    customerId: 'cust-1',
    items: [
      { productId: 'magnet', name: 'Magnet Sibiu', price: 25, quantity: 2 },
    ],
    total: 50,
    paymentMethod: 'card',
    stripeSessionId: 'cs_test_guest_1',
    shipping: {
      firstName: 'Prenume',
      lastName: 'Nume',
      phone: '+40712345678',
      address,
    },
  });
  const order = await db.ctx.db.get(orderId);
  assert.match(order.accessToken, ORDER_ACCESS_TOKEN_PATTERN);
  assert.equal(order.accessToken.length, 43);

  db.identity(null);
  const { orderId: codId } = await db.run(placeCodOrder, {
    requestId: 'codreq-token-00000001',
    items: [{ productId: 'magnet', quantity: 2 }],
    customer: {
      email: 'buyer@example.test',
      phone: '+40712345678',
      firstName: 'Buyer',
      lastName: 'X',
      shippingAddress: { ...address, country: 'România' },
      billingAddress: { ...address, country: 'România' },
      newsletter: false,
    },
  });
  const cod = await db.ctx.db.get(codId);
  assert.match(cod.accessToken, ORDER_ACCESS_TOKEN_PATTERN);
  assert.notEqual(cod.accessToken, order.accessToken);
});

test('getByAccessToken returns null for bad or unknown tokens and leaks nothing private', async () => {
  const db = fixture();
  seedCustomer(db);
  seedPaidCard(db);

  assert.equal(
    await db.run(orders.getByAccessToken, { token: 'not-a-token' }),
    null,
  );
  assert.equal(
    await db.run(orders.getByAccessToken, {
      token: 'A'.repeat(43),
    }),
    null,
  );

  const dto = await db.run(orders.getByAccessToken, { token: guestToken('o-card') });
  assert.equal(dto.number, 'O-CARD');
  assert.equal(dto.status, 'paid');
  assert.equal(dto.paymentConfirmed, true);
  assert.equal(dto.canCancel, true);
  assert.equal(dto.shippingName, 'Prenume Nume');
  assert.equal(dto.shippingCity, 'Sibiu');
  assert.equal(dto.items.length, 1);
  assert.equal(dto.items[0].name, 'Magnet Sibiu');
  for (const forbidden of [
    '_id',
    'customerId',
    'email',
    'accessToken',
    'stripeSessionId',
    'stripePaymentIntentId',
    'phone',
  ]) {
    assert.equal(dto[forbidden], undefined, forbidden);
    assert.equal(dto.items[0][forbidden], undefined, `items.${forbidden}`);
  }
  assert.equal(dto.items[0].productId, undefined);
});

test('cancelByAccessToken: paid card order cancels once, restocks once, flags refund, notifies', async () => {
  const db = fixture();
  seedCustomer(db);
  seedPaidCard(db);
  await db.ctx.db.patch('magnet', { stock: 98 });

  const dto = await db.run(orders.cancelByAccessToken, {
    token: guestToken('o-card'),
    requestId: 'link-cancel-00000001',
  });
  assert.equal(dto.status, 'cancelled');
  assert.equal(dto.refundStatus, 'manual_required');
  assert.equal(dto.canCancel, false);
  const order = await db.ctx.db.get('o-card');
  assert.equal(order.cancelledBy, 'order-link:o-card');
  assert.equal(order.cancelReason, 'Anulată de client');
  assert.equal(order.inventoryStatus, 'released');
  assert.equal((await db.ctx.db.get('magnet')).stock, 100);
  assert.equal(cancelMovements(db).length, 1);
  assert.equal(cancelMovements(db)[0].quantity, 2);
  assert.equal(cancelMovements(db)[0].balanceAfter, 100);
  assert.equal(noticeJobs(db, 'customer_cancelled').length, 1);

  // Replay with the same requestId: no second restock, no second notice.
  const replay = await db.run(orders.cancelByAccessToken, {
    token: guestToken('o-card'),
    requestId: 'link-cancel-00000001',
  });
  assert.equal(replay.status, 'cancelled');
  assert.equal(cancelMovements(db).length, 1);
  assert.equal(noticeJobs(db, 'customer_cancelled').length, 1);
});

test('cancelByAccessToken rejects invalid or unknown tokens without side effects', async () => {
  const db = fixture();
  seedCustomer(db);
  seedPaidCard(db);
  for (const token of ['bad', 'A'.repeat(43)]) {
    await assert.rejects(
      db.run(orders.cancelByAccessToken, {
        token,
        requestId: `link-cancel-bad-${token.length}`,
      }),
      /nu există/,
    );
  }
  assert.equal((await db.ctx.db.get('o-card')).status, 'paid');
  assert.equal(cancelMovements(db).length, 0);
});

test('cancelByAccessToken rejects packed and shipped orders with the customer messages', async () => {
  const cases = [
    ['o-packed', { fulfillmentStatus: 'packed' }, /ambalată/],
    ['o-shipped', { status: 'shipped' }, /expediată/],
  ];
  let n = 0;
  for (const [id, fields, pattern] of cases) {
    const db = fixture();
    seedCustomer(db);
    seedPaidCard(db, id, fields);
    await assert.rejects(
      db.run(orders.cancelByAccessToken, {
        token: guestToken(id),
        requestId: `link-cancel-rej-${String(++n).padStart(4, '0')}`,
      }),
      pattern,
    );
    assert.equal((await db.ctx.db.get(id)).status, fields.status ?? 'paid');
    assert.equal(cancelMovements(db).length, 0);
    assert.equal(noticeJobs(db, 'customer_cancelled').length, 0);
  }
});

test('cancelByAccessToken: COD applied order restocks but never flags a refund', async () => {
  const db = fixture();
  seedCustomer(db);
  seedOrder(db, 'o-cod', {
    paymentMethod: 'cod',
    inventoryStatus: 'applied',
    inventoryAppliedItems: [
      { productId: 'magnet', name: 'Magnet Sibiu', quantity: 2 },
    ],
  });
  await db.ctx.db.patch('magnet', { stock: 98 });

  const dto = await db.run(orders.cancelByAccessToken, {
    token: guestToken('o-cod'),
    requestId: 'link-cancel-cod-00001',
    reason: 'M-am răzgândit.',
  });
  assert.equal(dto.status, 'cancelled');
  assert.equal(dto.refundStatus, undefined);
  const order = await db.ctx.db.get('o-cod');
  assert.equal(order.refundStatus, undefined);
  assert.equal(order.cancelReason, 'M-am răzgândit.');
  assert.equal(cancelMovements(db).length, 1);
  assert.equal((await db.ctx.db.get('magnet')).stock, 100);
});

test('canCancel flag is false for packed, shipped and cancelled orders', async () => {
  const cases = [
    ['o-packed', { fulfillmentStatus: 'packed' }],
    ['o-shipped', { status: 'shipped' }],
    ['o-cancelled', { status: 'cancelled', inventoryStatus: 'released' }],
  ];
  for (const [id, fields] of cases) {
    const db = fixture();
    seedCustomer(db);
    seedPaidCard(db, id, fields);
    const dto = await db.run(orders.getByAccessToken, {
      token: guestToken(id),
    });
    assert.equal(dto.canCancel, false, id);
  }
});
