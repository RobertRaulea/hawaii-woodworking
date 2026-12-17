import assert from "node:assert/strict";
import { test } from "node:test";
import { getFunctionName } from "convex/server";
import { fixture } from "./helpers/convexFixture.mjs";
import * as orders from "../convex/orders.ts";
import * as fulfillment from "../convex/fulfillment.ts";
import * as pos from "../convex/pos.ts";

const admin = (db) => db.identity({ subject: "admin-1", role: "admin" });
const atelier = (db, id = "user_at") =>
  db.identity({ subject: id, role: "atelier" });
const seller = (db) => db.identity({ subject: "user_sel", role: "seller" });
const customer = (db) =>
  db.identity({ subject: "user_cust", role: "customer" });

const seedCustomer = (db, id = "cust-1", fields = {}) => {
  db.seed("customers", id, {
    clerkUserId: "user_cust",
    email: "client@exemplu.ro",
    firstName: "Prenume",
    lastName: "Nume",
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
    newsletter: false,
    createdAt: 1,
    ...fields,
  });
};

const seedOrder = (db, id, fields = {}) => {
  db.seed("orders", id, {
    customerId: "cust-1",
    items: [
      { productId: "magnet", name: "Magnet Sibiu", price: 25, quantity: 2 },
    ],
    total: 50,
    status: "pending",
    stripeSessionId: `sess-${id}`,
    inventoryStatus: "pending",
    createdAt: Date.now(),
    ...fields,
  });
};

const markPaid = (db, id) =>
  db.run(orders.markOrderPaid, { stripeSessionId: `sess-${id}` });

const claimArgs = (orderId, n) => ({
  requestId: `req-claim-0000${n}`,
  orderId,
});

test("cancel pending order: no stock change; later Stripe payment flags needs_review; second cancel releases claims", async () => {
  const db = fixture();
  admin(db);
  seedCustomer(db);
  seedOrder(db, "o-1");
  const cancelled = await db.run(orders.cancel, {
    requestId: "cancel-00000000001",
    orderId: "o-1",
    reason: "Clientul a renunțat.",
  });
  assert.equal(cancelled.status, "cancelled");
  assert.equal(db.all("stockMovements").length, 0);
  assert.equal((await db.ctx.db.get("o-1")).inventoryStatus, "pending");

  // Late Stripe payment still lands as needs_review (existing path).
  const paid = await markPaid(db, "o-1");
  assert.equal(paid.inventoryStatus, "needs_review");
  let order = await db.ctx.db.get("o-1");
  assert.equal(order.status, "cancelled");
  assert.equal(order.inventoryReviewReason, "cancelled");
  // Claims are held.
  const overview = await db.run(pos.getStockOverview, {});
  assert.equal(
    overview.products.find((p) => p.id === "magnet").onlineHeldOrders,
    2,
  );

  // Cancelling again releases the held claims.
  await db.run(orders.cancel, {
    requestId: "cancel-00000000002",
    orderId: "o-1",
    reason: "Nu se onorează.",
  });
  order = await db.ctx.db.get("o-1");
  assert.equal(order.inventoryStatus, "released");
  assert.equal(order.refundStatus, "manual_required");
  const overview2 = await db.run(pos.getStockOverview, {});
  assert.equal(
    overview2.products.find((p) => p.id === "magnet").onlineHeldOrders,
    0,
  );
});

test("cancel paid applied order restocks once with online_cancel movement", async () => {
  const db = fixture();
  admin(db);
  seedCustomer(db);
  seedOrder(db, "o-2");
  await markPaid(db, "o-2");
  assert.equal(db.all("products")[0].stock, 98);

  const cancelled = await db.run(orders.cancel, {
    requestId: "cancel-00000000010",
    orderId: "o-2",
    reason: "Clientul a cerut anularea.",
  });
  assert.equal(cancelled.status, "cancelled");
  assert.equal(cancelled.inventoryStatus, "released");
  assert.equal(cancelled.refundStatus, "manual_required");
  assert.ok(cancelled.inventoryRestockedAt);
  assert.equal(db.all("products")[0].stock, 100);
  const movements = db
    .all("stockMovements")
    .filter((m) => m.kind === "online_cancel");
  assert.equal(movements.length, 1);
  assert.equal(movements[0].quantity, 2);
  assert.equal(movements[0].location, "workshop");
  assert.equal(movements[0].orderId, "o-2");

  // Replay: same requestId returns without double restock.
  const again = await db.run(orders.cancel, {
    requestId: "cancel-00000000010",
    orderId: "o-2",
    reason: "Clientul a cerut anularea.",
  });
  assert.equal(again.status, "cancelled");
  assert.equal(db.all("products")[0].stock, 100);
  assert.equal(
    db.all("stockMovements").filter((m) => m.kind === "online_cancel").length,
    1,
  );

  // New requestId on already released order is rejected.
  await assert.rejects(
    db.run(orders.cancel, {
      requestId: "cancel-00000000011",
      orderId: "o-2",
      reason: "Din nou.",
    }),
    /deja anulată/,
  );
});

test("cancel shipped order rejected; legacy paid order cancels without restock", async () => {
  const db = fixture();
  admin(db);
  seedCustomer(db);
  seedOrder(db, "o-ship", { status: "shipped" });
  await assert.rejects(
    db.run(orders.cancel, {
      requestId: "cancel-00000000020",
      orderId: "o-ship",
      reason: "Prea târziu.",
    }),
    /nu mai poate fi anulată/,
  );

  seedOrder(db, "o-legacy", {
    status: "paid",
    inventoryStatus: undefined,
    inventoryAppliedItems: undefined,
  });
  const cancelled = await db.run(orders.cancel, {
    requestId: "cancel-00000000021",
    orderId: "o-legacy",
    reason: "Cerere client.",
  });
  assert.equal(cancelled.status, "cancelled");
  assert.equal(db.all("stockMovements").length, 0);
  const events = db.all("orderEvents").filter((e) => e.orderId === "o-legacy");
  assert.match(events[0].note, /Stoc neverificat/);
});

test("needs_review order is not eligible until reconciled", async () => {
  const db = fixture();
  admin(db);
  seedCustomer(db);
  seedOrder(db, "o-3", {
    items: [
      { productId: "magnet", name: "Magnet Sibiu", price: 25, quantity: 99 },
      { productId: "brad", name: "Ornament Brad", price: 30, quantity: 50 },
    ],
  });
  await db.ctx.db.patch("brad", { stock: 0 });
  const paid = await markPaid(db, "o-3");
  assert.equal(paid.inventoryStatus, "needs_review");

  atelier(db);
  await assert.rejects(
    db.run(fulfillment.claim, claimArgs("o-3", "001")),
    /nu este eligibilă/,
  );

  admin(db);
  await db.ctx.db.patch("brad", { stock: 50 });
  await db.run(orders.reconcileStock, { orderId: "o-3" });
  atelier(db);
  const claimed = await db.run(fulfillment.claim, claimArgs("o-3", "002"));
  assert.equal(claimed.fulfillmentStatus, "preparing");
  assert.equal(claimed.assignedTo, "user_at");
});

test("concurrent claim rejected; release frees it; admin reassign records event", async () => {
  const db = fixture();
  admin(db);
  seedCustomer(db);
  seedOrder(db, "o-4");
  await markPaid(db, "o-4");

  atelier(db, "user_a");
  await db.run(fulfillment.claim, claimArgs("o-4", "a01"));
  atelier(db, "user_b");
  await assert.rejects(
    db.run(fulfillment.claim, claimArgs("o-4", "b01")),
    /alt operator/,
  );

  atelier(db, "user_a");
  await db.run(fulfillment.release, {
    requestId: "req-rel-0000000001",
    orderId: "o-4",
  });
  atelier(db, "user_b");
  const reclaimed = await db.run(fulfillment.claim, claimArgs("o-4", "b02"));
  assert.equal(reclaimed.assignedTo, "user_b");

  admin(db);
  await db.run(fulfillment.reassign, {
    requestId: "req-rea-0000000001",
    orderId: "o-4",
    userId: "user_c",
  });
  const order = await db.ctx.db.get("o-4");
  assert.equal(order.assignedTo, "user_c");
  const event = db.all("orderEvents").find((e) => e.kind === "reassigned");
  assert.equal(event.data.fromUser, "user_b");
  assert.equal(event.data.toUser, "user_c");
});

test("pending order is never eligible or queued; updateStatus cannot set payment status", async () => {
  const db = fixture();
  admin(db);
  seedCustomer(db);
  seedOrder(db, "o-5");
  atelier(db);
  await assert.rejects(
    db.run(fulfillment.claim, claimArgs("o-5", "001")),
    /nu este eligibilă/,
  );
  const queue = await db.run(fulfillment.queue, {});
  assert.equal(
    queue.some((row) => row._id === "o-5"),
    false,
  );
  await assert.rejects(
    db.run(orders.updateStatus, { orderId: "o-5", status: "paid" }),
    /acțiunile dedicate/,
  );
  await assert.rejects(
    db.run(orders.updateStatus, { orderId: "o-5", status: "pending" }),
    /acțiunile dedicate/,
  );
});

test("full fulfillment flow: claim, checklist, pack, ship, delivered", async () => {
  const db = fixture();
  admin(db);
  seedCustomer(db);
  seedOrder(db, "o-6");
  await markPaid(db, "o-6");

  atelier(db, "user_a");
  // Pack before claim → rejected.
  await assert.rejects(
    db.run(fulfillment.markPacked, {
      requestId: "req-pack-00000001",
      orderId: "o-6",
    }),
  );
  const claimed = await db.run(fulfillment.claim, claimArgs("o-6", "a01"));
  assert.equal(claimed.fulfillmentStatus, "preparing");
  assert.equal(claimed.checklist.length, 1);
  assert.equal(claimed.checklist[0].checked, false);

  // Not all checked → pack rejected.
  await assert.rejects(
    db.run(fulfillment.markPacked, {
      requestId: "req-pack-00000002",
      orderId: "o-6",
    }),
    /Bifează toate produsele/,
  );

  // Non-assignee atelier cannot check.
  atelier(db, "user_b");
  await assert.rejects(
    db.run(fulfillment.setChecked, {
      requestId: "req-check-0000001",
      orderId: "o-6",
      productId: "magnet",
      checked: true,
    }),
    /Doar operatorul/,
  );

  atelier(db, "user_a");
  const checked = await db.run(fulfillment.setChecked, {
    requestId: "req-check-0000002",
    orderId: "o-6",
    productId: "magnet",
    checked: true,
  });
  assert.equal(checked.checklist[0].checked, true);

  const packed = await db.run(fulfillment.markPacked, {
    requestId: "req-pack-00000003",
    orderId: "o-6",
  });
  assert.equal(packed.fulfillmentStatus, "packed");
  assert.ok(packed.packedAt);

  // Invalid AWB rejected.
  await assert.rejects(
    db.run(fulfillment.ship, {
      requestId: "req-ship-00000001",
      orderId: "o-6",
      awb: "x!",
    }),
    /AWB/,
  );
  const shipped = await db.run(fulfillment.ship, {
    requestId: "req-ship-00000002",
    orderId: "o-6",
    awb: "AWB-12345",
    carrier: "FAN Courier",
  });
  assert.equal(shipped.status, "shipped");
  assert.equal(shipped.awb, "AWB-12345");
  assert.equal(shipped.shippedBy, "user_a");

  const delivered = await db.run(fulfillment.markDelivered, {
    requestId: "req-dlv-0000000001",
    orderId: "o-6",
  });
  assert.equal(delivered.status, "delivered");
  assert.ok(delivered.deliveredAt);
});

const shippedNoticeJobs = (db) =>
  db
    .jobs()
    .filter(
      (job) => getFunctionName(job.fn) === "postPayment:sendShippedNotice",
    );

const packedOrder = async (db, orderId, userId = "user_a") => {
  atelier(db, userId);
  await db.run(fulfillment.claim, {
    requestId: `req-claim-${orderId}`,
    orderId,
  });
  await db.run(fulfillment.setChecked, {
    requestId: `req-check-${orderId}`,
    orderId,
    productId: "magnet",
    checked: true,
  });
  await db.run(fulfillment.markPacked, {
    requestId: `req-pack-${orderId}`,
    orderId,
  });
};

test("ship requires AWB and carrier; valid ship schedules one email, replay none", async () => {
  const db = fixture();
  admin(db);
  seedCustomer(db);
  seedOrder(db, "o-shipmail");
  await markPaid(db, "o-shipmail");
  await packedOrder(db, "o-shipmail");

  // Missing AWB.
  await assert.rejects(
    db.run(fulfillment.ship, {
      requestId: "req-ship-mail-001",
      orderId: "o-shipmail",
      carrier: "FAN Courier",
    }),
    /Introdu numărul AWB/,
  );
  // Blank AWB.
  await assert.rejects(
    db.run(fulfillment.ship, {
      requestId: "req-ship-mail-002",
      orderId: "o-shipmail",
      awb: "   ",
      carrier: "FAN Courier",
    }),
    /Introdu numărul AWB/,
  );
  // Missing carrier.
  await assert.rejects(
    db.run(fulfillment.ship, {
      requestId: "req-ship-mail-003",
      orderId: "o-shipmail",
      awb: "AWB-12345",
    }),
    /Alege curierul/,
  );
  // Invalid AWB format.
  await assert.rejects(
    db.run(fulfillment.ship, {
      requestId: "req-ship-mail-004",
      orderId: "o-shipmail",
      awb: "x!",
      carrier: "FAN Courier",
    }),
    /Număr AWB invalid/,
  );
  assert.equal(shippedNoticeJobs(db).length, 0);

  const shipped = await db.run(fulfillment.ship, {
    requestId: "req-ship-mail-005",
    orderId: "o-shipmail",
    awb: "AWB-12345",
    carrier: "FAN Courier",
  });
  assert.equal(shipped.status, "shipped");
  assert.equal(shipped.awb, "AWB-12345");
  assert.equal(shipped.carrier, "FAN Courier");
  const notices = shippedNoticeJobs(db);
  assert.equal(notices.length, 1);
  assert.equal(notices[0].args.orderId, "o-shipmail");

  // Replaying the same requestId must not schedule a second email.
  const replayed = await db.run(fulfillment.ship, {
    requestId: "req-ship-mail-005",
    orderId: "o-shipmail",
    awb: "AWB-12345",
    carrier: "FAN Courier",
  });
  assert.equal(replayed.status, "shipped");
  assert.equal(shippedNoticeJobs(db).length, 1);
});

test("ship from preparing is rejected", async () => {
  const db = fixture();
  admin(db);
  seedCustomer(db);
  seedOrder(db, "o-7");
  await markPaid(db, "o-7");
  atelier(db);
  await db.run(fulfillment.claim, claimArgs("o-7", "001"));
  await assert.rejects(
    db.run(fulfillment.ship, {
      requestId: "req-ship-00000003",
      orderId: "o-7",
    }),
    /nu este ambalată/,
  );
});

test("access control: roles denied/allowed correctly", async () => {
  const db = fixture();
  seedCustomer(db);
  seedOrder(db, "o-8");
  admin(db);
  await markPaid(db, "o-8");

  for (const make of [seller, customer]) {
    const db2 = fixture();
    seedCustomer(db2);
    seedOrder(db2, "o-9");
    make(db2);
    await assert.rejects(db2.run(fulfillment.queue, {}));
    await assert.rejects(db2.run(fulfillment.get, { orderId: "o-9" }));
    await assert.rejects(db2.run(fulfillment.claim, claimArgs("o-9", "x")));
    await assert.rejects(db2.run(orders.listAdmin, {}));
    await assert.rejects(db2.run(orders.getAdmin, { orderId: "o-9" }));
    await assert.rejects(
      db2.run(orders.cancel, {
        requestId: "cancel-00000000030",
        orderId: "o-9",
        reason: "Nu.",
      }),
    );
  }

  // Atelier: fulfillment allowed, admin queries denied.
  atelier(db, "user_at");
  const queue = await db.run(fulfillment.queue, {});
  assert.equal(queue.length, 1);
  assert.equal(queue[0].state, "ready");
  assert.equal(queue[0].assignedToMe, false);
  await assert.rejects(db.run(orders.listAdmin, {}));
  await assert.rejects(db.run(orders.getAdmin, { orderId: "o-8" }));
  await assert.rejects(
    db.run(orders.cancel, {
      requestId: "cancel-00000000040",
      orderId: "o-8",
      reason: "Nu.",
    }),
  );
  await assert.rejects(
    db.run(fulfillment.reassign, {
      requestId: "req-rea-0000000002",
      orderId: "o-8",
      userId: "user_c",
    }),
  );

  // Atelier get view keeps customer PII and money redacted (email, Stripe
  // session, prices, total); order managers still see prices because the
  // packing slip printed for the parcel needs them.
  await db.run(fulfillment.claim, claimArgs("o-8", "x1"));
  const detail = await db.run(fulfillment.get, { orderId: "o-8" });
  assert.equal(detail.recipient.firstName, "Prenume");
  assert.equal(detail.recipient.address.city, "Sibiu");
  const serialized = JSON.stringify(detail);
  assert.equal(serialized.includes("client@exemplu.ro"), false);
  assert.equal(serialized.includes("sess-o-8"), false);
  assert.equal(serialized.includes('"price"'), false);
  assert.equal("total" in detail, false);
  admin(db);
  const adminDetail = await db.run(fulfillment.get, { orderId: "o-8" });
  assert.equal(adminDetail.items[0].price, 25);
  assert.equal(adminDetail.total, 50);
});

test("requestId replay: same request returns order, different action rejected", async () => {
  const db = fixture();
  admin(db);
  seedCustomer(db);
  seedOrder(db, "o-10");
  await markPaid(db, "o-10");
  atelier(db, "user_a");
  const first = await db.run(fulfillment.claim, claimArgs("o-10", "r1"));
  const replayed = await db.run(fulfillment.claim, claimArgs("o-10", "r1"));
  assert.equal(replayed.assignedTo, first.assignedTo);
  assert.equal(
    db.all("orderEvents").filter((e) => e.kind === "claimed").length,
    1,
  );
  // Same requestId, different kind.
  await assert.rejects(
    db.run(fulfillment.markPacked, {
      requestId: "req-claim-0000r1",
      orderId: "o-10",
    }),
    /alta operațiune/,
  );
  // Same requestId, different order.
  seedOrder(db, "o-11");
  await markPaid(db, "o-11");
  await assert.rejects(
    db.run(fulfillment.claim, {
      requestId: "req-claim-0000r1",
      orderId: "o-11",
    }),
    /alta operațiune/,
  );
});

test("createPendingOrder stores shipping snapshot and markOrderPaid stays idempotent", async () => {
  const db = fixture();
  admin(db);
  seedCustomer(db);
  const orderId = await db.run(orders.createPendingOrder, {
    customerId: "cust-1",
    items: [
      { productId: "magnet", name: "Magnet Sibiu", price: 25, quantity: 1 },
    ],
    total: 25,
    stripeSessionId: "sess-new",
    shipping: {
      firstName: "Ion",
      lastName: "Pop",
      address: {
        street: "Aleea 1",
        city: "Cluj",
        county: "CJ",
        postalCode: "400001",
        country: "RO",
      },
    },
  });
  const order = await db.ctx.db.get(orderId);
  assert.equal(order.shipping.firstName, "Ion");
  assert.equal(order.shipping.address.city, "Cluj");
  const detailAdmin = await db.run(orders.getAdmin, { orderId });
  assert.equal(detailAdmin.shipping.address.city, "Cluj");

  // Snapshot-less order falls back to the customer record.
  seedOrder(db, "o-legacy-ship", {
    status: "paid",
    inventoryStatus: undefined,
  });
  const legacyDetail = await db.run(orders.getAdmin, {
    orderId: "o-legacy-ship",
  });
  assert.equal(legacyDetail.shipping.address.city, "Sibiu");
  assert.equal(legacyDetail.shippingSource, "customer");

  // markOrderPaid still deducts once and is idempotent.
  const paid = await db.run(orders.markOrderPaid, {
    stripeSessionId: "sess-new",
  });
  assert.equal(paid.inventoryStatus, "applied");
  assert.equal(db.all("products")[0].stock, 99);
  await db.run(orders.markOrderPaid, { stripeSessionId: "sess-new" });
  assert.equal(db.all("products")[0].stock, 99);

  // POS sale (prepare + complete) creates no order and nothing in the queue.
  const orderCount = db.all("orders").length;
  const posArgs = {
    requestId: "request-pos-check-0001",
    fairId: "fair-1",
    paymentMethod: "cash",
    discountCents: 0,
    discountReason: "",
    items: [{ productId: "stea", quantity: 1, expectedUnitPriceCents: 2000 }],
  };
  await db.run(pos.prepare, posArgs);
  await db.run(pos.complete, {
    requestId: posArgs.requestId,
    receivedCents: 2000,
  });
  assert.equal(db.all("orders").length, orderCount);
  const queue = await db.run(fulfillment.queue, {});
  assert.equal(queue.length, 2); // only the two seeded orders, not the POS sale

  // getMyOrders unchanged for the owner.
  db.identity({ subject: "user_cust", role: "customer" });
  const mine = await db.run(orders.getMyOrders, {});
  assert.equal(mine.length, 2);
});

const seedCodOrder = (db, id, fields = {}) =>
  seedOrder(db, id, {
    paymentMethod: "cod",
    status: "pending",
    inventoryStatus: "applied",
    shipping: {
      firstName: "Prenume",
      lastName: "Nume",
      phone: " 0740 123 456 ",
      address: {
        street: "Str. Florilor 1",
        city: "Sibiu",
        county: "SB",
        postalCode: "550001",
        country: "RO",
      },
    },
    ...fields,
  });

const phoneCall = (orderId, requestId, outcome) => ({
  requestId,
  orderId,
  outcome,
});

test("phone confirmation: get exposes phone to admin/atelier, queue flags COD, seller rejected", async () => {
  const db = fixture();
  admin(db);
  seedCustomer(db, "cust-1", { phone: "0755 999 000" });
  seedCodOrder(db, "o-cod-1");
  seedOrder(db, "o-card-1");
  await markPaid(db, "o-card-1");

  atelier(db, "user_at");
  const detail = await db.run(fulfillment.get, { orderId: "o-cod-1" });
  assert.equal(detail.recipientPhone, "0740 123 456");
  assert.equal(detail.phoneConfirmationRequired, true);
  assert.equal(detail.phoneConfirmedAt, undefined);
  assert.equal(detail.phoneNoAnswerCount, 0);

  admin(db);
  const adminDetail = await db.run(fulfillment.get, { orderId: "o-cod-1" });
  assert.equal(adminDetail.recipientPhone, "0740 123 456");

  // Queue rows flag the COD order but never leak the phone itself.
  const queue = await db.run(fulfillment.queue, {});
  const codRow = queue.find((row) => row._id === "o-cod-1");
  const cardRow = queue.find((row) => row._id === "o-card-1");
  assert.equal(codRow.needsPhoneConfirmation, true);
  assert.equal(cardRow.needsPhoneConfirmation, false);
  assert.equal(JSON.stringify(queue).includes("0740"), false);
  assert.equal("recipientPhone" in codRow, false);

  const db2 = fixture();
  seedCustomer(db2);
  seedCodOrder(db2, "o-cod-2");
  seller(db2);
  await assert.rejects(db2.run(fulfillment.get, { orderId: "o-cod-2" }));
  await assert.rejects(
    db2.run(
      fulfillment.recordPhoneCall,
      phoneCall("o-cod-2", "req-phone-00000001", "confirmed"),
    ),
  );
});

test("old COD order without shipping snapshot falls back to the customer phone", async () => {
  const db = fixture();
  admin(db);
  seedCustomer(db, "cust-1", { phone: " 0722 111 222 " });
  seedCodOrder(db, "o-cod-old", { shipping: undefined });
  atelier(db);
  const detail = await db.run(fulfillment.get, { orderId: "o-cod-old" });
  assert.equal(detail.recipientPhone, "0722 111 222");
});

test("confirm stores fields, blocks packing until done, replays and conflicting requestIds", async () => {
  const db = fixture();
  admin(db);
  seedCustomer(db);
  seedCodOrder(db, "o-cod-3");
  atelier(db, "user_a");

  // Cannot confirm before claiming.
  await assert.rejects(
    db.run(
      fulfillment.recordPhoneCall,
      phoneCall("o-cod-3", "req-phone-00000010", "confirmed"),
    ),
    /nu este în pregătire/,
  );

  await db.run(fulfillment.claim, claimArgs("o-cod-3", "c01"));
  await db.run(fulfillment.setChecked, {
    requestId: "req-check-cod-00001",
    orderId: "o-cod-3",
    productId: "magnet",
    checked: true,
  });

  // Packing a COD order before the phone confirmation is rejected.
  await assert.rejects(
    db.run(fulfillment.markPacked, {
      requestId: "req-pack-cod-000001",
      orderId: "o-cod-3",
    }),
    /Confirmă telefonic/,
  );

  // A different operator cannot record the call.
  atelier(db, "user_b");
  await assert.rejects(
    db.run(
      fulfillment.recordPhoneCall,
      phoneCall("o-cod-3", "req-phone-00000011", "confirmed"),
    ),
    /Doar operatorul/,
  );

  atelier(db, "user_a");
  const confirmed = await db.run(
    fulfillment.recordPhoneCall,
    phoneCall("o-cod-3", "req-phone-00000012", "confirmed"),
  );
  assert.ok(confirmed.phoneConfirmedAt);
  assert.equal(confirmed.phoneConfirmedBy, "user_a");
  let events = db
    .all("orderEvents")
    .filter((e) => e.kind === "phone_confirmed");
  assert.equal(events.length, 1);
  assert.equal(events[0].actorId, "user_a");

  // Same requestId replayed: no second event.
  const replayed = await db.run(
    fulfillment.recordPhoneCall,
    phoneCall("o-cod-3", "req-phone-00000012", "confirmed"),
  );
  assert.equal(replayed.phoneConfirmedAt, confirmed.phoneConfirmedAt);
  assert.equal(
    db.all("orderEvents").filter((e) => e.kind === "phone_confirmed").length,
    1,
  );

  // Same requestId with another outcome conflicts.
  await assert.rejects(
    db.run(
      fulfillment.recordPhoneCall,
      phoneCall("o-cod-3", "req-phone-00000012", "no_answer"),
    ),
    /alta operațiune/,
  );

  // Already confirmed: a new confirm or no_answer is rejected.
  await assert.rejects(
    db.run(
      fulfillment.recordPhoneCall,
      phoneCall("o-cod-3", "req-phone-00000013", "confirmed"),
    ),
    /deja confirmată telefonic/,
  );
  await assert.rejects(
    db.run(
      fulfillment.recordPhoneCall,
      phoneCall("o-cod-3", "req-phone-00000014", "no_answer"),
    ),
    /deja confirmată telefonic/,
  );

  const packed = await db.run(fulfillment.markPacked, {
    requestId: "req-pack-cod-000002",
    orderId: "o-cod-3",
  });
  assert.equal(packed.fulfillmentStatus, "packed");
});

test("card orders pack without confirmation and reject recordPhoneCall", async () => {
  const db = fixture();
  admin(db);
  seedCustomer(db);
  seedOrder(db, "o-card-2");
  await markPaid(db, "o-card-2");
  atelier(db);
  await db.run(fulfillment.claim, claimArgs("o-card-2", "001"));
  await db.run(fulfillment.setChecked, {
    requestId: "req-check-card-0001",
    orderId: "o-card-2",
    productId: "magnet",
    checked: true,
  });
  const packed = await db.run(fulfillment.markPacked, {
    requestId: "req-pack-card-00001",
    orderId: "o-card-2",
  });
  assert.equal(packed.fulfillmentStatus, "packed");
  await assert.rejects(
    db.run(
      fulfillment.recordPhoneCall,
      phoneCall("o-card-2", "req-phone-00000020", "confirmed"),
    ),
    /doar comenzilor ramburs/,
  );
});

test("withdraw clears confirmation and blocks packing again; no_answer counts", async () => {
  const db = fixture();
  admin(db);
  seedCustomer(db);
  seedCodOrder(db, "o-cod-4");
  atelier(db);
  await db.run(fulfillment.claim, claimArgs("o-cod-4", "001"));

  // Two missed calls each record an event.
  await db.run(
    fulfillment.recordPhoneCall,
    phoneCall("o-cod-4", "req-phone-00000030", "no_answer"),
  );
  await db.run(
    fulfillment.recordPhoneCall,
    phoneCall("o-cod-4", "req-phone-00000031", "no_answer"),
  );
  const detail = await db.run(fulfillment.get, { orderId: "o-cod-4" });
  assert.equal(detail.phoneNoAnswerCount, 2);
  assert.equal(
    db.all("orderEvents").filter((e) => e.kind === "phone_no_answer").length,
    2,
  );

  // Cannot withdraw what was never confirmed.
  await assert.rejects(
    db.run(
      fulfillment.recordPhoneCall,
      phoneCall("o-cod-4", "req-phone-00000032", "withdrawn"),
    ),
    /nu este confirmată telefonic/,
  );

  await db.run(
    fulfillment.recordPhoneCall,
    phoneCall("o-cod-4", "req-phone-00000033", "confirmed"),
  );
  const withdrawn = await db.run(
    fulfillment.recordPhoneCall,
    phoneCall("o-cod-4", "req-phone-00000034", "withdrawn"),
  );
  assert.equal(withdrawn.phoneConfirmedAt, undefined);
  assert.equal(withdrawn.phoneConfirmedBy, undefined);
  const unconfirmed = db
    .all("orderEvents")
    .filter((e) => e.kind === "phone_unconfirmed");
  assert.equal(unconfirmed.length, 1);
  assert.equal(unconfirmed[0].actorId, "user_at");

  await db.run(fulfillment.setChecked, {
    requestId: "req-check-cod-00002",
    orderId: "o-cod-4",
    productId: "magnet",
    checked: true,
  });
  await assert.rejects(
    db.run(fulfillment.markPacked, {
      requestId: "req-pack-cod-000003",
      orderId: "o-cod-4",
    }),
    /Confirmă telefonic/,
  );
});

const invoiceJobs = (db) =>
  db
    .jobs()
    .filter((job) => getFunctionName(job.fn) === "postPayment:issueCodInvoice");

test("requestInvoice: COD only, after phone confirmation, schedules one Oblio job", async () => {
  const db = fixture();
  admin(db);
  seedCustomer(db);
  seedCodOrder(db, "o-inv-1");
  seedOrder(db, "o-inv-card");
  await markPaid(db, "o-inv-card");

  // Seller and customer roles cannot request an invoice.
  for (const make of [seller, customer]) {
    const db2 = fixture();
    seedCustomer(db2);
    seedCodOrder(db2, "o-inv-x");
    make(db2);
    await assert.rejects(
      db2.run(
        fulfillment.requestInvoice,
        { requestId: "req-inv-denied-001", orderId: "o-inv-x" },
      ),
    );
  }

  // Card orders are invoiced automatically; manual request rejected.
  await assert.rejects(
    db.run(fulfillment.requestInvoice, {
      requestId: "req-inv-card-0001",
      orderId: "o-inv-card",
    }),
    /doar pentru comenzile ramburs/,
  );

  // No phone confirmation yet → rejected.
  atelier(db, "user_a");
  await db.run(fulfillment.claim, claimArgs("o-inv-1", "i01"));
  await assert.rejects(
    db.run(fulfillment.requestInvoice, {
      requestId: "req-inv-nophone-01",
      orderId: "o-inv-1",
    }),
    /Confirmă telefonic/,
  );

  // Phone confirmation recorded, then a different operator cannot request.
  atelier(db, "user_a");
  await db.run(
    fulfillment.recordPhoneCall,
    phoneCall("o-inv-1", "req-phone-inv-0001", "confirmed"),
  );
  atelier(db, "user_b");
  await assert.rejects(
    db.run(fulfillment.requestInvoice, {
      requestId: "req-inv-other-0001",
      orderId: "o-inv-1",
    }),
    /Doar operatorul/,
  );

  atelier(db, "user_a");
  const requested = await db.run(fulfillment.requestInvoice, {
    requestId: "req-inv-ok-0000001",
    orderId: "o-inv-1",
  });
  assert.equal(requested.invoiceStatus, "issuing");
  assert.ok(requested.invoiceAttemptAt);
  assert.equal(
    db.all("orderEvents").filter((e) => e.kind === "invoice_requested").length,
    1,
  );
  const jobs = invoiceJobs(db);
  assert.equal(jobs.length, 1);
  assert.equal(jobs[0].args.orderId, "o-inv-1");

  // Replay with the same requestId: no second event or job.
  await db.run(fulfillment.requestInvoice, {
    requestId: "req-inv-ok-0000001",
    orderId: "o-inv-1",
  });
  assert.equal(
    db.all("orderEvents").filter((e) => e.kind === "invoice_requested").length,
    1,
  );
  assert.equal(invoiceJobs(db).length, 1);

  // A fresh issuance in flight blocks a second request.
  await assert.rejects(
    db.run(fulfillment.requestInvoice, {
      requestId: "req-inv-again-0001",
      orderId: "o-inv-1",
    }),
    /deja în curs/,
  );

  // Admin can request on a stale "issuing" state and on an unassigned order.
  const db3 = fixture();
  admin(db3);
  seedCustomer(db3);
  seedCodOrder(db3, "o-inv-2", {
    assignedTo: "user_a",
    phoneConfirmedAt: Date.now() - 60_000,
    phoneConfirmedBy: "user_a",
    invoiceStatus: "issuing",
    invoiceAttemptAt: Date.now() - 20 * 60 * 1000,
  });
  const stale = await db3.run(fulfillment.requestInvoice, {
    requestId: "req-inv-stale-001",
    orderId: "o-inv-2",
  });
  assert.equal(stale.invoiceStatus, "issuing");
  assert.equal(invoiceJobs(db3).length, 1);

  // Already issued → rejected.
  seedCodOrder(db3, "o-inv-3", {
    phoneConfirmedAt: Date.now(),
    invoiceId: "FCT-0001",
    invoiceStatus: "issued",
  });
  await assert.rejects(
    db3.run(fulfillment.requestInvoice, {
      requestId: "req-inv-done-0001",
      orderId: "o-inv-3",
    }),
    /deja emisă/,
  );

  // Cancelled COD order → rejected even with a phone confirmation.
  seedCodOrder(db3, "o-inv-4", {
    status: "cancelled",
    phoneConfirmedAt: Date.now(),
  });
  await assert.rejects(
    db3.run(fulfillment.requestInvoice, {
      requestId: "req-inv-cancel-01",
      orderId: "o-inv-4",
    }),
    /anulată sau returnată/,
  );
});
