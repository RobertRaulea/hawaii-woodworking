import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fixture } from './helpers/convexFixture.mjs';
import * as orders from '../convex/orders.ts';
import { orderFollowUp } from '../convex/lib/orderFollowUp.utils.ts';

// An unconfigured environment is treated like production (invoice checks
// required); deleting APP_ENV keeps currentEnvironment() deterministic.
delete process.env.APP_ENV;

const admin = (db) => db.identity({ subject: 'admin-1', role: 'admin' });

const address = {
  street: 'Str. Florilor 1',
  city: 'Sibiu',
  county: 'SB',
  postalCode: '550001',
  country: 'RO',
};

const seedCustomer = (db, id = 'cust-1') => {
  db.seed('customers', id, {
    clerkUserId: 'user_cust',
    email: 'client@exemplu.ro',
    firstName: 'Prenume',
    lastName: 'Nume',
    shippingAddress: address,
    billingAddress: address,
    newsletter: false,
    createdAt: 1,
  });
};

const seedOrder = (db, id, fields = {}) => {
  db.seed('orders', id, {
    customerId: 'cust-1',
    items: [
      { productId: 'magnet', name: 'Magnet Sibiu', price: 25, quantity: 2 },
    ],
    total: 50,
    status: 'cancelled',
    stripeSessionId: `sess-${id}`,
    paymentMethod: 'card',
    inventoryStatus: 'released',
    createdAt: Date.now(),
    ...fields,
  });
  return id;
};

// Cancelled paid card order needing both a refund and an invoice resolution.
const seedPaidCancelled = (db, id, fields = {}) =>
  seedOrder(db, id, {
    paymentConfirmedAt: 1,
    postPaymentScheduledAt: 2,
    invoiceId: 'FCT-0012',
    invoicePdfUrl: 'https://www.oblio.eu/invoice/12',
    invoiceStatus: 'issued',
    refundStatus: 'manual_required',
    inventoryStatus: 'released',
    ...fields,
  });

const eventsOf = (db, kind) =>
  db.all('orderEvents').filter((e) => e.kind === kind);

test('orderFollowUp util: only closed orders produce work', async () => {
  const db = fixture();
  seedCustomer(db);

  // Unpaid cancelled card: nothing owed.
  const unpaid = await db.ctx.db.get(
    seedOrder(db, 'o-unpaid', { inventoryStatus: 'pending' }),
  );
  assert.deepEqual(orderFollowUp(unpaid, 'production'), {
    money: null,
    invoice: null,
    pending: false,
  });

  // Cancelled paid card with invoice: both pending, invoice issued.
  const issued = await db.ctx.db.get(seedPaidCancelled(db, 'o-issued'));
  const issuedFollowUp = orderFollowUp(issued, 'production');
  assert.equal(issuedFollowUp.money.method, 'stripe');
  assert.equal(issuedFollowUp.money.amount, 50);
  assert.equal(issuedFollowUp.money.pending, true);
  assert.equal(issuedFollowUp.invoice.state, 'issued');
  assert.equal(issuedFollowUp.invoice.invoiceId, 'FCT-0012');
  assert.equal(issuedFollowUp.pending, true);

  // Returned COD after shipment and cash collection: bank transfer + manual invoice.
  const cod = await db.ctx.db.get(
    seedOrder(db, 'o-cod', {
      status: 'returned',
      paymentMethod: 'cod',
      shippedAt: 1,
      paymentConfirmedAt: 2,
      refundStatus: 'manual_required',
    }),
  );
  const codFollowUp = orderFollowUp(cod, 'production');
  assert.equal(codFollowUp.money.method, 'bank_transfer');
  assert.equal(codFollowUp.invoice.state, 'cod_manual');
  assert.equal(codFollowUp.pending, true);

  // COD cancelled before shipment: no cash, no invoice.
  const codEarly = await db.ctx.db.get(
    seedOrder(db, 'o-cod-early', { paymentMethod: 'cod' }),
  );
  assert.deepEqual(orderFollowUp(codEarly, 'production'), {
    money: null,
    invoice: null,
    pending: false,
  });

  // Legacy paid cancelled order (no inventoryStatus): invoice state unknown.
  const legacy = await db.ctx.db.get(
    seedOrder(db, 'o-legacy', {
      inventoryStatus: undefined,
      paymentConfirmedAt: 1,
      refundStatus: 'manual_required',
    }),
  );
  const legacyFollowUp = orderFollowUp(legacy, 'production');
  assert.equal(legacyFollowUp.invoice.state, 'unknown');
  assert.equal(legacyFollowUp.pending, true);

  // TEST environment marks the same scheduled order as simulated.
  const testOrder = await db.ctx.db.get(
    seedOrder(db, 'o-test', {
      paymentConfirmedAt: 1,
      postPaymentScheduledAt: 2,
      refundStatus: 'manual_required',
    }),
  );
  assert.equal(orderFollowUp(testOrder, 'test').invoice.state, 'simulated');
  assert.equal(orderFollowUp(testOrder, 'production').invoice.state, 'unknown');

  // Paid-after-cancel (released, never scheduled): money only.
  const latePaid = await db.ctx.db.get(
    seedOrder(db, 'o-late', {
      paymentConfirmedAt: 3,
      refundStatus: 'manual_required',
    }),
  );
  const lateFollowUp = orderFollowUp(latePaid, 'production');
  assert.equal(lateFollowUp.invoice, null);
  assert.equal(lateFollowUp.money.pending, true);
  assert.equal(lateFollowUp.pending, true);

  // Open orders never produce follow-ups.
  const open = await db.ctx.db.get(
    seedOrder(db, 'o-open', { status: 'paid', paymentConfirmedAt: 1 }),
  );
  assert.deepEqual(orderFollowUp(open, 'production'), {
    money: null,
    invoice: null,
    pending: false,
  });
});

test('confirmInvoiceResolution then confirmRefund clear the follow-up in two steps', async () => {
  const db = fixture();
  admin(db);
  seedCustomer(db);
  seedPaidCancelled(db, 'o-both');

  const resolved = await db.run(orders.confirmInvoiceResolution, {
    requestId: 'fu-invoice-000000010',
    orderId: 'o-both',
    kind: 'storno',
    stornoReference: 'FCT-0013',
  });
  assert.equal(resolved.invoiceResolution.kind, 'storno');
  assert.equal(resolved.invoiceResolution.stornoReference, 'FCT-0013');
  assert.equal(resolved.invoiceResolution.confirmedBy, 'admin-1');
  // Money is untouched: still pending, refundStatus never cleared.
  assert.equal(resolved.refundStatus, 'manual_required');
  assert.equal(resolved.refundConfirmation, undefined);
  assert.equal(eventsOf(db, 'invoice_resolved').length, 1);
  assert.match(eventsOf(db, 'invoice_resolved')[0].note, /Stornată \(FCT-0013\)/);

  // Still listed: the refund remains.
  let list = await db.run(orders.getFollowUps, {});
  assert.deepEqual(
    list.map((item) => item.orderId),
    ['o-both'],
  );
  assert.equal(list[0].moneyPending, true);
  assert.equal(list[0].invoicePending, false);
  assert.equal(list[0].invoiceState, 'issued');

  const refunded = await db.run(orders.confirmRefund, {
    requestId: 'fu-refund-000000010',
    orderId: 'o-both',
    reference: 're_123',
  });
  assert.equal(refunded.refundConfirmation.reference, 're_123');
  assert.equal(refunded.refundStatus, 'manual_required');
  assert.equal(refunded.invoiceResolution.kind, 'storno');
  assert.equal(eventsOf(db, 'refund_confirmed').length, 1);

  list = await db.run(orders.getFollowUps, {});
  assert.equal(list.length, 0);
});

test('confirmations work in the reverse order as well', async () => {
  const db = fixture();
  admin(db);
  seedCustomer(db);
  seedPaidCancelled(db, 'o-rev');

  const refunded = await db.run(orders.confirmRefund, {
    requestId: 'fu-refund-000000020',
    orderId: 'o-rev',
  });
  assert.equal(refunded.refundConfirmation.reference, undefined);
  let list = await db.run(orders.getFollowUps, {});
  assert.equal(list.length, 1);
  assert.equal(list[0].invoicePending, true);
  assert.equal(list[0].moneyPending, false);

  await db.run(orders.confirmInvoiceResolution, {
    requestId: 'fu-invoice-000000020',
    orderId: 'o-rev',
    kind: 'cancelled',
  });
  list = await db.run(orders.getFollowUps, {});
  assert.equal(list.length, 0);
});

test('requestId replays return the order without a second event; new ids are rejected', async () => {
  const db = fixture();
  admin(db);
  seedCustomer(db);
  seedPaidCancelled(db, 'o-idem');

  await db.run(orders.confirmInvoiceResolution, {
    requestId: 'fu-replay-000000010',
    orderId: 'o-idem',
    kind: 'none_found',
  });
  const replay = await db.run(orders.confirmInvoiceResolution, {
    requestId: 'fu-replay-000000010',
    orderId: 'o-idem',
    kind: 'none_found',
  });
  assert.equal(replay.invoiceResolution.kind, 'none_found');
  assert.equal(eventsOf(db, 'invoice_resolved').length, 1);
  await assert.rejects(
    db.run(orders.confirmInvoiceResolution, {
      requestId: 'fu-replay-000000020',
      orderId: 'o-idem',
      kind: 'cancelled',
    }),
    /deja confirmată/,
  );

  await db.run(orders.confirmRefund, {
    requestId: 'fu-replay-000000030',
    orderId: 'o-idem',
  });
  await db.run(orders.confirmRefund, {
    requestId: 'fu-replay-000000030',
    orderId: 'o-idem',
  });
  assert.equal(eventsOf(db, 'refund_confirmed').length, 1);
  await assert.rejects(
    db.run(orders.confirmRefund, {
      requestId: 'fu-replay-000000040',
      orderId: 'o-idem',
    }),
    /deja confirmată/,
  );
});

test('validation: storno needs a reference; orders without invoice work are rejected', async () => {
  const db = fixture();
  admin(db);
  seedCustomer(db);
  seedPaidCancelled(db, 'o-val');
  seedOrder(db, 'o-none', { paymentMethod: 'cod' });

  await assert.rejects(
    db.run(orders.confirmInvoiceResolution, {
      requestId: 'fu-val-000000010',
      orderId: 'o-val',
      kind: 'storno',
    }),
    /referința facturii storno/i,
  );
  await assert.rejects(
    db.run(orders.confirmInvoiceResolution, {
      requestId: 'fu-val-000000020',
      orderId: 'o-none',
      kind: 'none_found',
    }),
    /nu are o factură de rezolvat/,
  );
  await assert.rejects(
    db.run(orders.confirmRefund, {
      requestId: 'fu-val-000000030',
      orderId: 'o-none',
    }),
    /nu are o rambursare de confirmat/,
  );
});

test('confirmRefund validates the Stripe refund id for card, free text for COD', async () => {
  const db = fixture();
  admin(db);
  seedCustomer(db);
  seedPaidCancelled(db, 'o-card-ref');

  await assert.rejects(
    db.run(orders.confirmRefund, {
      requestId: 'fu-ref-000000010',
      orderId: 'o-card-ref',
      reference: 'abc',
    }),
    /începe cu re_/,
  );
  const ok = await db.run(orders.confirmRefund, {
    requestId: 'fu-ref-000000020',
    orderId: 'o-card-ref',
    reference: 're_123',
  });
  assert.equal(ok.refundConfirmation.reference, 're_123');

  const db2 = fixture();
  admin(db2);
  seedCustomer(db2);
  seedOrder(db2, 'o-cod-ref', {
    status: 'returned',
    paymentMethod: 'cod',
    shippedAt: 1,
    paymentConfirmedAt: 2,
    refundStatus: 'manual_required',
  });
  const cod = await db2.run(orders.confirmRefund, {
    requestId: 'fu-ref-000000030',
    orderId: 'o-cod-ref',
    reference: 'virament 15.06',
  });
  assert.equal(cod.refundConfirmation.reference, 'virament 15.06');
});

test('confirmations and getFollowUps require orders.manage', async () => {
  for (const role of ['seller', 'atelier']) {
    const db = fixture();
    seedCustomer(db);
    seedPaidCancelled(db, 'o-perm');
    db.identity({ subject: `u-${role}`, role });
    await assert.rejects(
      db.run(orders.confirmInvoiceResolution, {
        requestId: 'fu-perm-000000010',
        orderId: 'o-perm',
        kind: 'cancelled',
      }),
      /Forbidden|Unauthorized/,
    );
    await assert.rejects(
      db.run(orders.confirmRefund, {
        requestId: 'fu-perm-000000020',
        orderId: 'o-perm',
      }),
      /Forbidden|Unauthorized/,
    );
    await assert.rejects(
      db.run(orders.getFollowUps, {}),
      /Forbidden|Unauthorized/,
    );
  }
});

test('cancel during invoice issuance still records the invoice outcome', async () => {
  const db = fixture();
  admin(db);
  seedCustomer(db);
  // Paid card order whose post-payment automation is scheduled but not run.
  seedOrder(db, 'o-race', {
    status: 'paid',
    paymentConfirmedAt: 1,
    inventoryStatus: 'applied',
    postPaymentScheduledAt: 2,
    inventoryAppliedItems: [
      { productId: 'magnet', name: 'Magnet Sibiu', quantity: 2 },
    ],
  });
  await db.ctx.db.patch('magnet', { stock: 98 });

  const cancelled = await db.run(orders.cancel, {
    requestId: 'fu-cancel-000000010',
    orderId: 'o-race',
    reason: 'Anulată telefonic.',
  });
  assert.equal(cancelled.status, 'cancelled');
  let list = await db.run(orders.getFollowUps, {});
  assert.equal(list.length, 1);
  assert.equal(list[0].invoiceState, 'unknown');

  // Issuance started before the cancel; the result is still recorded.
  await db.run(orders.markInvoiceIssuing, { orderId: 'o-race' });
  await db.run(orders.setInvoiceData, {
    orderId: 'o-race',
    invoiceId: 'FCT-0099',
    invoicePdfUrl: 'https://www.oblio.eu/invoice/99',
  });
  const issued = await db.ctx.db.get('o-race');
  assert.equal(issued.invoiceStatus, 'issued');
  assert.equal(orderFollowUp(issued, 'production').invoice.state, 'issued');

  const db2 = fixture();
  admin(db2);
  seedCustomer(db2);
  seedOrder(db2, 'o-fail', {
    status: 'paid',
    paymentConfirmedAt: 1,
    inventoryStatus: 'applied',
    postPaymentScheduledAt: 2,
    inventoryAppliedItems: [
      { productId: 'magnet', name: 'Magnet Sibiu', quantity: 2 },
    ],
  });
  await db2.ctx.db.patch('magnet', { stock: 98 });
  await db2.run(orders.markInvoiceIssuing, { orderId: 'o-fail' });
  await db2.run(orders.cancel, {
    requestId: 'fu-cancel-000000020',
    orderId: 'o-fail',
    reason: 'Anulată telefonic.',
  });
  await db2.run(orders.markInvoiceFailed, { orderId: 'o-fail' });
  const failed = await db2.ctx.db.get('o-fail');
  assert.equal(failed.invoiceStatus, 'failed');
  assert.equal(orderFollowUp(failed, 'production').invoice.state, 'failed');

  // markInvoiceFailed is a no-op once the invoice is issued.
  await db.run(orders.markInvoiceFailed, { orderId: 'o-race' });
  assert.equal((await db.ctx.db.get('o-race')).invoiceStatus, 'issued');
});

test('none_found is rejected while issuance is fresh, accepted once stale', async () => {
  const db = fixture();
  admin(db);
  seedCustomer(db);
  seedOrder(db, 'o-issuing', {
    paymentConfirmedAt: 1,
    postPaymentScheduledAt: 2,
    refundStatus: 'manual_required',
    invoiceStatus: 'issuing',
    invoiceAttemptAt: Date.now(),
  });

  await assert.rejects(
    db.run(orders.confirmInvoiceResolution, {
      requestId: 'fu-issuing-0000010',
      orderId: 'o-issuing',
      kind: 'none_found',
    }),
    /Emiterea facturii este în curs/,
  );

  // Same order, attempt older than 15 minutes: none_found is allowed.
  await db.ctx.db.patch('o-issuing', {
    invoiceAttemptAt: Date.now() - 16 * 60 * 1000,
  });
  const resolved = await db.run(orders.confirmInvoiceResolution, {
    requestId: 'fu-issuing-0000020',
    orderId: 'o-issuing',
    kind: 'none_found',
  });
  assert.equal(resolved.invoiceResolution.kind, 'none_found');
});

test('an invoice issued after „none_found" reopens the follow-up with a note', async () => {
  const db = fixture();
  admin(db);
  seedCustomer(db);
  seedOrder(db, 'o-reopen', {
    paymentConfirmedAt: 1,
    postPaymentScheduledAt: 2,
    refundStatus: 'manual_required',
    invoiceStatus: 'failed',
    invoiceAttemptAt: Date.now(),
  });

  const resolved = await db.run(orders.confirmInvoiceResolution, {
    requestId: 'fu-reopen-00000010',
    orderId: 'o-reopen',
    kind: 'none_found',
  });
  assert.equal(resolved.invoiceResolution.kind, 'none_found');
  // Only the refund remains pending.
  let list = await db.run(orders.getFollowUps, {});
  assert.equal(list.length, 1);
  assert.equal(list[0].invoicePending, false);

  // Oblio actually emitted the invoice: resolution reopens, audit note once.
  await db.run(orders.setInvoiceData, {
    orderId: 'o-reopen',
    invoiceId: 'FCT-0042',
    invoicePdfUrl: 'https://www.oblio.eu/invoice/42',
  });
  const order = await db.ctx.db.get('o-reopen');
  assert.equal(order.invoiceResolution, undefined);
  assert.equal(order.invoiceStatus, 'issued');
  list = await db.run(orders.getFollowUps, {});
  assert.equal(list.length, 1);
  assert.equal(list[0].invoiceState, 'issued');
  assert.equal(list[0].invoicePending, true);
  const notes = eventsOf(db, 'note').filter(
    (e) => e.requestId === 'system:invoice-issued:o-reopen',
  );
  assert.equal(notes.length, 1);
  assert.equal(notes[0].actorId, 'system:oblio');
  assert.match(notes[0].note, /rezolvarea facturii a fost redeschisă/);

  // A repeated setInvoiceData does not add a second note.
  await db.run(orders.setInvoiceData, {
    orderId: 'o-reopen',
    invoiceId: 'FCT-0042',
    invoicePdfUrl: 'https://www.oblio.eu/invoice/42',
  });
  assert.equal(eventsOf(db, 'note').length, 1);
});

test('setInvoiceData does not clear a storno resolution', async () => {
  const db = fixture();
  admin(db);
  seedCustomer(db);
  seedPaidCancelled(db, 'o-storno');

  await db.run(orders.confirmInvoiceResolution, {
    requestId: 'fu-storno-00000010',
    orderId: 'o-storno',
    kind: 'storno',
    stornoReference: 'FCT-0013',
  });
  await db.run(orders.setInvoiceData, {
    orderId: 'o-storno',
    invoiceId: 'FCT-0012',
    invoicePdfUrl: 'https://www.oblio.eu/invoice/12',
  });
  const order = await db.ctx.db.get('o-storno');
  assert.equal(order.invoiceResolution.kind, 'storno');
  assert.equal(eventsOf(db, 'note').length, 0);
});
