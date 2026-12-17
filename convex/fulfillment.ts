import { ConvexError, v } from "convex/values";
import { mutation, query } from "./_generated/server";
import { internal } from "./_generated/api";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import type { Doc, Id } from "./_generated/dataModel";
import { requirePermission } from "./lib/auth";
import { resolveStaffUserId } from "./lib/directory";
import { hasPermission } from "./lib/permissions";
import { requestIdIsValid } from "./lib/inventory.utils";
import {
  fulfillmentState,
  isFulfillEligible,
  needsPhoneConfirmation,
  resolveOrderPhone,
} from "./lib/orders.utils";

const THIRTY_DAYS = 30 * 24 * 60 * 60 * 1000;

const viewableStates = new Set([
  "ready",
  "preparing",
  "packed",
  "shipped",
  "delivered",
]);

const findEvent = (ctx: QueryCtx, requestId: string) =>
  ctx.db
    .query("orderEvents")
    .withIndex("by_request", (q) => q.eq("requestId", requestId))
    .unique();

const replay = async (
  ctx: MutationCtx,
  requestId: string,
  actorId: string,
  kind: Doc<"orderEvents">["kind"],
  orderId: Id<"orders">,
) => {
  if (!requestIdIsValid(requestId))
    throw new ConvexError("Identificator de operațiune invalid.");
  const previous = await findEvent(ctx, requestId);
  if (!previous) return null;
  if (
    previous.actorId !== actorId ||
    previous.kind !== kind ||
    previous.orderId !== orderId
  ) {
    throw new ConvexError(
      "Identificator deja utilizat pentru alta operațiune.",
    );
  }
  return previous;
};

const insertEvent = (
  ctx: MutationCtx,
  args: {
    orderId: Id<"orders">;
    requestId: string;
    actorId: string;
    kind: Doc<"orderEvents">["kind"];
    note?: string;
    data?: Doc<"orderEvents">["data"];
  },
) =>
  ctx.db.insert("orderEvents", {
    orderId: args.orderId,
    requestId: args.requestId,
    actorId: args.actorId,
    kind: args.kind,
    note: args.note,
    data: args.data,
    createdAt: Date.now(),
  });

const getOrderOrThrow = async (ctx: MutationCtx, orderId: Id<"orders">) => {
  const order = await ctx.db.get(orderId);
  if (!order) throw new ConvexError("Comanda nu există.");
  return order;
};

export const claim = mutation({
  args: { requestId: v.string(), orderId: v.id("orders") },
  handler: async (ctx, { requestId, orderId }) => {
    const { identity } = await requirePermission(ctx, "orders.fulfill");
    const previous = await replay(
      ctx,
      requestId,
      identity.subject,
      "claimed",
      orderId,
    );
    if (previous) return ctx.db.get(orderId);
    const order = await getOrderOrThrow(ctx, orderId);
    if (!isFulfillEligible(order))
      throw new ConvexError("Comanda nu este eligibilă pentru fulfillment.");
    if (order.assignedTo && order.assignedTo !== identity.subject)
      throw new ConvexError("Comanda este deja preluată de alt operator.");
    const checklist =
      order.checklist ??
      order.items.map((item) => ({
        productId: item.productId,
        checked: false,
      }));
    await ctx.db.patch(orderId, {
      assignedTo: identity.subject,
      assignedAt: Date.now(),
      fulfillmentStatus: "preparing",
      checklist,
    });
    await insertEvent(ctx, {
      orderId,
      requestId,
      actorId: identity.subject,
      kind: "claimed",
    });
    return ctx.db.get(orderId);
  },
});

export const release = mutation({
  args: { requestId: v.string(), orderId: v.id("orders") },
  handler: async (ctx, { requestId, orderId }) => {
    const staff = await requirePermission(ctx, "orders.fulfill");
    const previous = await replay(
      ctx,
      requestId,
      staff.identity.subject,
      "released",
      orderId,
    );
    if (previous) return ctx.db.get(orderId);
    const order = await getOrderOrThrow(ctx, orderId);
    const isAdmin = hasPermission(staff.role, "orders.manage");
    if (order.fulfillmentStatus !== "preparing")
      throw new ConvexError("Comanda nu este în pregătire.");
    if (order.assignedTo !== staff.identity.subject && !isAdmin)
      throw new ConvexError("Doar operatorul care a preluat comanda o poate elibera.");
    await ctx.db.patch(orderId, {
      assignedTo: undefined,
      assignedAt: undefined,
      fulfillmentStatus: undefined,
    });
    await insertEvent(ctx, {
      orderId,
      requestId,
      actorId: staff.identity.subject,
      kind: "released",
    });
    return ctx.db.get(orderId);
  },
});

export const reassign = mutation({
  args: {
    requestId: v.string(),
    orderId: v.id("orders"),
    userId: v.string(),
  },
  handler: async (ctx, { requestId, orderId, userId }) => {
    const { identity } = await requirePermission(ctx, "orders.manage");
    const previous = await replay(
      ctx,
      requestId,
      identity.subject,
      "reassigned",
      orderId,
    );
    if (previous) return ctx.db.get(orderId);
    const order = await getOrderOrThrow(ctx, orderId);
    const targetId = await resolveStaffUserId(ctx, userId);
    if (!targetId)
      throw new ConvexError(
        "Introdu un ID Clerk valid sau emailul unui cont staff cunoscut.",
      );
    if (
      order.fulfillmentStatus !== "preparing" &&
      order.fulfillmentStatus !== "packed"
    )
      throw new ConvexError(
        "Comanda poate fi realocată doar în timpul pregătirii.",
      );
    const fromUser = order.assignedTo;
    await ctx.db.patch(orderId, {
      assignedTo: targetId,
      assignedAt: Date.now(),
    });
    await insertEvent(ctx, {
      orderId,
      requestId,
      actorId: identity.subject,
      kind: "reassigned",
      data: { fromUser, toUser: targetId },
    });
    return ctx.db.get(orderId);
  },
});

export const setChecked = mutation({
  args: {
    requestId: v.string(),
    orderId: v.id("orders"),
    productId: v.id("products"),
    checked: v.boolean(),
  },
  handler: async (ctx, { requestId, orderId, productId, checked }) => {
    const staff = await requirePermission(ctx, "orders.fulfill");
    const previous = await replay(
      ctx,
      requestId,
      staff.identity.subject,
      "checked",
      orderId,
    );
    if (previous) return ctx.db.get(orderId);
    const order = await getOrderOrThrow(ctx, orderId);
    const isAdmin = hasPermission(staff.role, "orders.manage");
    if (order.fulfillmentStatus !== "preparing")
      throw new ConvexError("Comanda nu este în pregătire.");
    if (order.assignedTo !== staff.identity.subject && !isAdmin)
      throw new ConvexError("Doar operatorul care a preluat comanda o poate modifica.");
    const checklist = order.checklist ?? [];
    if (!checklist.some((entry) => entry.productId === productId))
      throw new ConvexError("Produsul nu face parte din comandă.");
    await ctx.db.patch(orderId, {
      checklist: checklist.map((entry) =>
        entry.productId === productId ? { ...entry, checked } : entry,
      ),
    });
    await insertEvent(ctx, {
      orderId,
      requestId,
      actorId: staff.identity.subject,
      kind: "checked",
      data: { productId, checked },
    });
    return ctx.db.get(orderId);
  },
});

export const addNote = mutation({
  args: {
    requestId: v.string(),
    orderId: v.id("orders"),
    note: v.string(),
  },
  handler: async (ctx, { requestId, orderId, note }) => {
    const { identity } = await requirePermission(ctx, "orders.fulfill");
    const previous = await replay(
      ctx,
      requestId,
      identity.subject,
      "note",
      orderId,
    );
    if (previous) return ctx.db.get(orderId);
    const order = await getOrderOrThrow(ctx, orderId);
    if (order.status === "cancelled")
      throw new ConvexError("Comanda este anulată.");
    if (order.status === "returned")
      throw new ConvexError("Comanda este returnată.");
    const trimmed = note.trim();
    if (trimmed.length < 3 || trimmed.length > 500)
      throw new ConvexError("Notița trebuie să aibă între 3 și 500 de caractere.");
    await insertEvent(ctx, {
      orderId,
      requestId,
      actorId: identity.subject,
      kind: "note",
      note: trimmed,
    });
    return ctx.db.get(orderId);
  },
});

const phoneCallKinds = {
  confirmed: "phone_confirmed",
  no_answer: "phone_no_answer",
  withdrawn: "phone_unconfirmed",
} as const;

export const recordPhoneCall = mutation({
  args: {
    requestId: v.string(),
    orderId: v.id("orders"),
    outcome: v.union(
      v.literal("confirmed"),
      v.literal("no_answer"),
      v.literal("withdrawn"),
    ),
  },
  handler: async (ctx, { requestId, orderId, outcome }) => {
    const staff = await requirePermission(ctx, "orders.fulfill");
    const kind = phoneCallKinds[outcome];
    const previous = await replay(
      ctx,
      requestId,
      staff.identity.subject,
      kind,
      orderId,
    );
    if (previous) return ctx.db.get(orderId);
    const order = await getOrderOrThrow(ctx, orderId);
    const isAdmin = hasPermission(staff.role, "orders.manage");
    if (order.paymentMethod !== "cod")
      throw new ConvexError(
        "Confirmarea telefonică se aplică doar comenzilor ramburs.",
      );
    if (order.fulfillmentStatus !== "preparing")
      throw new ConvexError("Comanda nu este în pregătire.");
    if (order.assignedTo !== staff.identity.subject && !isAdmin)
      throw new ConvexError("Doar operatorul care a preluat comanda o poate modifica.");
    if (order.phoneConfirmedAt && outcome !== "withdrawn")
      throw new ConvexError("Comanda este deja confirmată telefonic.");
    if (!order.phoneConfirmedAt && outcome === "withdrawn")
      throw new ConvexError("Comanda nu este confirmată telefonic.");
    if (outcome === "confirmed")
      await ctx.db.patch(orderId, {
        phoneConfirmedAt: Date.now(),
        phoneConfirmedBy: staff.identity.subject,
      });
    else if (outcome === "withdrawn")
      await ctx.db.patch(orderId, {
        phoneConfirmedAt: undefined,
        phoneConfirmedBy: undefined,
      });
    await insertEvent(ctx, {
      orderId,
      requestId,
      actorId: staff.identity.subject,
      kind,
    });
    return ctx.db.get(orderId);
  },
});

// COD invoices are issued on demand: an operator asks after the phone
// confirmation, and the scheduled action talks to Oblio. The order id is the
// Oblio idempotency key, so a retried request cannot duplicate the invoice.
export const requestInvoice = mutation({
  args: { requestId: v.string(), orderId: v.id("orders") },
  handler: async (ctx, { requestId, orderId }) => {
    const staff = await requirePermission(ctx, "orders.fulfill");
    const previous = await replay(
      ctx,
      requestId,
      staff.identity.subject,
      "invoice_requested",
      orderId,
    );
    if (previous) return ctx.db.get(orderId);
    const order = await getOrderOrThrow(ctx, orderId);
    const isAdmin = hasPermission(staff.role, "orders.manage");
    if (order.assignedTo !== staff.identity.subject && !isAdmin)
      throw new ConvexError(
        "Doar operatorul care a preluat comanda o poate modifica.",
      );
    if (order.paymentMethod !== "cod")
      throw new ConvexError(
        "Facturarea din aplicație este doar pentru comenzile ramburs.",
      );
    if (order.status === "cancelled" || order.status === "returned")
      throw new ConvexError(
        "O comandă anulată sau returnată nu mai emite factură din aplicație.",
      );
    if (!order.phoneConfirmedAt)
      throw new ConvexError(
        "Confirmă telefonic comanda înainte de a emite factura.",
      );
    if (
      order.invoiceId !== undefined ||
      order.invoiceStatus === "issued" ||
      order.invoiceStatus === "simulated"
    )
      throw new ConvexError("Factura a fost deja emisă pentru această comandă.");
    if (
      order.invoiceStatus === "issuing" &&
      order.invoiceAttemptAt !== undefined &&
      Date.now() - order.invoiceAttemptAt <= 15 * 60 * 1000
    )
      throw new ConvexError("Emiterea facturii este deja în curs.");
    await ctx.db.patch(orderId, {
      invoiceStatus: "issuing",
      invoiceAttemptAt: Date.now(),
    });
    await insertEvent(ctx, {
      orderId,
      requestId,
      actorId: staff.identity.subject,
      kind: "invoice_requested",
    });
    await ctx.scheduler.runAfter(0, internal.postPayment.issueCodInvoice, {
      orderId,
    });
    return ctx.db.get(orderId);
  },
});

export const markPacked = mutation({
  args: { requestId: v.string(), orderId: v.id("orders") },
  handler: async (ctx, { requestId, orderId }) => {
    const staff = await requirePermission(ctx, "orders.fulfill");
    const previous = await replay(
      ctx,
      requestId,
      staff.identity.subject,
      "packed",
      orderId,
    );
    if (previous) return ctx.db.get(orderId);
    const order = await getOrderOrThrow(ctx, orderId);
    const isAdmin = hasPermission(staff.role, "orders.manage");
    if (order.fulfillmentStatus !== "preparing")
      throw new ConvexError("Comanda nu este în pregătire.");
    if (order.assignedTo !== staff.identity.subject && !isAdmin)
      throw new ConvexError("Doar operatorul care a preluat comanda o poate modifica.");
    if (!(order.checklist ?? []).every((entry) => entry.checked))
      throw new ConvexError(
        "Bifează toate produsele înainte de ambalare.",
      );
    if (needsPhoneConfirmation(order))
      throw new ConvexError(
        "Confirmă telefonic comanda ramburs înainte de ambalare.",
      );
    await ctx.db.patch(orderId, {
      fulfillmentStatus: "packed",
      packedAt: Date.now(),
    });
    await insertEvent(ctx, {
      orderId,
      requestId,
      actorId: staff.identity.subject,
      kind: "packed",
    });
    return ctx.db.get(orderId);
  },
});

export const ship = mutation({
  args: {
    requestId: v.string(),
    orderId: v.id("orders"),
    awb: v.optional(v.string()),
    carrier: v.optional(v.string()),
  },
  handler: async (ctx, { requestId, orderId, awb, carrier }) => {
    const staff = await requirePermission(ctx, "orders.fulfill");
    const previous = await replay(
      ctx,
      requestId,
      staff.identity.subject,
      "shipped",
      orderId,
    );
    if (previous) return ctx.db.get(orderId);
    const order = await getOrderOrThrow(ctx, orderId);
    const isAdmin = hasPermission(staff.role, "orders.manage");
    if (order.fulfillmentStatus !== "packed")
      throw new ConvexError("Comanda nu este ambalată.");
    if (order.assignedTo !== staff.identity.subject && !isAdmin)
      throw new ConvexError("Doar operatorul care a preluat comanda o poate modifica.");
    if (!isFulfillEligible(order))
      throw new ConvexError("Comanda nu mai este eligibilă pentru expediere.");
    const trimmedAwb = awb?.trim();
    if (!trimmedAwb) throw new ConvexError("Introdu numărul AWB.");
    if (!/^[A-Za-z0-9-]{3,50}$/.test(trimmedAwb))
      throw new ConvexError("Număr AWB invalid.");
    const trimmedCarrier = carrier?.trim();
    if (!trimmedCarrier) throw new ConvexError("Alege curierul.");
    if (trimmedCarrier.length > 50)
      throw new ConvexError("Numele curierului este prea lung.");
    await ctx.db.patch(orderId, {
      status: "shipped",
      shippedAt: Date.now(),
      shippedBy: staff.identity.subject,
      awb: trimmedAwb,
      carrier: trimmedCarrier,
    });
    await insertEvent(ctx, {
      orderId,
      requestId,
      actorId: staff.identity.subject,
      kind: "shipped",
      data: { awb: trimmedAwb, carrier: trimmedCarrier },
    });
    // Best-effort customer email; a scheduling failure must not roll back
    // the shipment.
    try {
      await ctx.scheduler.runAfter(0, internal.postPayment.sendShippedNotice, {
        orderId,
      });
    } catch {
      console.error("Notificarea de expediere nu a putut fi programată.");
    }
    return ctx.db.get(orderId);
  },
});

export const markDelivered = mutation({
  args: { requestId: v.string(), orderId: v.id("orders") },
  handler: async (ctx, { requestId, orderId }) => {
    const { identity } = await requirePermission(ctx, "orders.fulfill");
    const previous = await replay(
      ctx,
      requestId,
      identity.subject,
      "delivered",
      orderId,
    );
    if (previous) return ctx.db.get(orderId);
    const order = await getOrderOrThrow(ctx, orderId);
    if (order.status !== "shipped")
      throw new ConvexError("Comanda nu a fost expediată.");
    await ctx.db.patch(orderId, {
      status: "delivered",
      deliveredAt: Date.now(),
      // COD cash is collected by the courier on delivery.
      ...(order.paymentMethod === "cod" ? { paymentConfirmedAt: Date.now() } : {}),
    });
    await insertEvent(ctx, {
      orderId,
      requestId,
      actorId: identity.subject,
      kind: "delivered",
    });
    return ctx.db.get(orderId);
  },
});

export const queue = query({
  args: { state: v.optional(v.string()) },
  handler: async (ctx, { state }) => {
    const { identity } = await requirePermission(ctx, "orders.fulfill");
    const orders = await ctx.db
      .query("orders")
      .withIndex("by_createdAt")
      .order("desc")
      .collect();
    const cutoff = Date.now() - THIRTY_DAYS;
    const eligible = orders
      .map((order) => ({ order, state: fulfillmentState(order) }))
      .filter(
        ({ order, state: s }) =>
          s === "ready" ||
          s === "preparing" ||
          s === "packed" ||
          (s === "shipped" && (order.shippedAt ?? order.createdAt) >= cutoff),
      )
      .filter(({ state: s }) => state === undefined || s === state);
    const rows = await Promise.all(
      eligible.map(async ({ order, state: s }) => {
        let recipientName: string | undefined;
        if (order.shipping) {
          recipientName =
            `${order.shipping.firstName} ${order.shipping.lastName}`.trim();
        } else if (order.customerId) {
          const customer = await ctx.db.get(order.customerId);
          if (customer)
            recipientName =
              `${customer.firstName} ${customer.lastName}`.trim();
        }
        const checklist = order.checklist ?? [];
        return {
          _id: order._id,
          shortNumber: order._id.slice(-8).toUpperCase(),
          createdAt: order.createdAt,
          state: s,
          assignedTo: order.assignedTo,
          assignedAt: order.assignedAt,
          assignedToMe: order.assignedTo === identity.subject,
          itemCount: order.items.length,
          units: order.items.reduce((sum, item) => sum + item.quantity, 0),
          checklistTotal: checklist.length,
          checkedCount: checklist.filter((entry) => entry.checked).length,
          recipientName,
          packedAt: order.packedAt,
          shippedAt: order.shippedAt,
          awb: order.awb,
          carrier: order.carrier,
          paymentMethod: order.paymentMethod,
          needsPhoneConfirmation:
            needsPhoneConfirmation(order) &&
            (s === "ready" || s === "preparing"),
        };
      }),
    );
    // Actionable states run FIFO (oldest first = most urgent); the shipped
    // tab reads like a history log, newest first.
    const stateRank: Record<string, number> = {
      ready: 0,
      preparing: 1,
      packed: 2,
      shipped: 3,
    };
    rows.sort((a, b) => {
      const rank = (stateRank[a.state] ?? 0) - (stateRank[b.state] ?? 0);
      if (rank !== 0) return rank;
      if (a.state === "shipped")
        return (b.shippedAt ?? b.createdAt) - (a.shippedAt ?? a.createdAt);
      return a.createdAt - b.createdAt;
    });
    return rows;
  },
});

export const get = query({
  args: { orderId: v.id("orders") },
  handler: async (ctx, { orderId }) => {
    const staff = await requirePermission(ctx, "orders.fulfill");
    const { identity } = staff;
    // The printed packing slip includes unit prices and the total, but only
    // for order managers; atelier staff get the spec-compliant redacted view.
    const includeMoney = hasPermission(staff.role, "orders.manage");
    const order = await ctx.db.get(orderId);
    if (!order) return null;
    const state = fulfillmentState(order);
    if (!viewableStates.has(state)) return null;
    const customer = await ctx.db.get(order.customerId);
    const events = await ctx.db
      .query("orderEvents")
      .withIndex("by_order", (q) => q.eq("orderId", orderId))
      .collect();
    const shipping = order.shipping ??
      (customer
        ? {
            firstName: customer.firstName,
            lastName: customer.lastName,
            address: customer.shippingAddress,
          }
        : undefined);
    return {
      _id: order._id,
      shortNumber: order._id.slice(-8).toUpperCase(),
      createdAt: order.createdAt,
      state,
      assignedTo: order.assignedTo,
      assignedToMe: order.assignedTo === identity.subject,
      items: order.items.map((item) => ({
        productId: item.productId,
        name: item.name,
        quantity: item.quantity,
        ...(includeMoney ? { price: item.price } : {}),
      })),
      ...(includeMoney ? { total: order.total } : {}),
      paymentMethod: order.paymentMethod,
      checklist: order.checklist ?? [],
      recipient: shipping,
      recipientPhone: resolveOrderPhone(order, customer),
      phoneConfirmedAt: order.phoneConfirmedAt,
      phoneConfirmedBy: order.phoneConfirmedBy,
      phoneNoAnswerCount: events.filter(
        (event) => event.kind === "phone_no_answer",
      ).length,
      phoneConfirmationRequired: order.paymentMethod === "cod",
      awb: order.awb,
      carrier: order.carrier,
      assignedAt: order.assignedAt,
      packedAt: order.packedAt,
      shippedAt: order.shippedAt,
      deliveredAt: order.deliveredAt,
      note: undefined,
      events: events.sort((a, b) => a.createdAt - b.createdAt),
      invoiceId: order.invoiceId,
      invoicePdfUrl: order.invoicePdfUrl,
      invoiceStatus: order.invoiceStatus,
      invoiceAttemptAt: order.invoiceAttemptAt,
    };
  },
});

export const getEvent = query({
  args: { requestId: v.string() },
  handler: async (ctx, { requestId }) => {
    const { identity } = await requirePermission(ctx, "orders.fulfill");
    const event = await findEvent(ctx, requestId);
    if (!event || event.actorId !== identity.subject) return null;
    return event;
  },
});
