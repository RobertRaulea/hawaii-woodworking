"use node";

import { Resend } from "resend";
import { v } from "convex/values";
import { internalAction } from "./_generated/server";
import { internal } from "./_generated/api";
import { readEnvironment } from "./lib/environment";
import { createOblioInvoice } from "./lib/oblio";
import { SITE_NAME } from "../shared/seo/seo.utils";
import {
  buildOrderNotice,
  generateAdminEmailHtml,
  generateCustomerEmailHtml,
  generateInvoiceEmailHtml,
  generateShippedEmailHtml,
  shortOrderNumber,
} from "./lib/orderEmails.utils";
import type { InvoiceInfo } from "./lib/orderEmails.utils";
import { purchaseSnapshotValidator } from "./lib/analytics.utils";
import { PURCHASE_RETRY_DELAYS_MS, sendPurchase } from "./lib/posthog";

export const capturePurchaseAnalytics = internalAction({
  args: {
    snapshot: purchaseSnapshotValidator,
    attempt: v.optional(v.number()),
  },
  handler: async (ctx, { snapshot, attempt = 0 }): Promise<string> => {
    if (!Number.isSafeInteger(attempt) || attempt < 0 || attempt > PURCHASE_RETRY_DELAYS_MS.length) return "discarded";
    try {
      if (readEnvironment().name !== snapshot.context.environment) return "discarded";
    } catch {
      return "disabled";
    }
    const result = await sendPurchase(snapshot);
    if (result === "retry" && attempt < PURCHASE_RETRY_DELAYS_MS.length) {
      try {
        await ctx.scheduler.runAfter(
          PURCHASE_RETRY_DELAYS_MS[attempt],
          internal.postPayment.capturePurchaseAnalytics,
          { snapshot, attempt: attempt + 1 },
        );
        return "retry_scheduled";
      } catch {
        console.error("Purchase analytics retry could not be scheduled");
      }
    }
    if (result === "retry") console.error("Purchase analytics delivery exhausted");
    return result;
  },
});

// Cancel/return lifecycle notices. Unlike post-payment processing these are
// purely best-effort: failures are logged, never retried, never thrown.
export const sendOrderNotice = internalAction({
  args: {
    orderId: v.id("orders"),
    kind: v.union(
      v.literal("customer_cancelled"),
      v.literal("return_requested"),
      v.literal("returned"),
    ),
  },
  handler: async (ctx, { orderId, kind }) => {
    const isTest = readEnvironment().name === "test";
    const resendApiKey = process.env.RESEND_API_KEY;
    const adminEmail = process.env.ADMIN_EMAIL;
    const fromEmail = process.env.RESEND_FROM_EMAIL || "noreply@hawaii-woodworking.ro";

    if (!resendApiKey || !adminEmail) {
      if (isTest) {
        console.info("TEST: order notice skipped; Resend credentials or admin email missing", orderId, kind);
      } else {
        console.error("Missing Resend API credentials or admin email");
      }
      return;
    }

    const order = await ctx.runMutation(internal.orders.getOrderWithCustomer, {
      orderId,
    });
    if (!order) {
      console.error(`Order notice skipped; order not found: ${orderId}`);
      return;
    }

    const resend = new Resend(resendApiKey);
    const notice = buildOrderNotice(order, kind, isTest);
    const subjectPrefix = isTest ? "[TEST] " : "";

    if (notice.sendToAdmin) {
      try {
        await resend.emails.send({
          from: fromEmail,
          to: adminEmail,
          subject: `${subjectPrefix}${notice.adminSubject}`,
          html: notice.adminHtml,
        });
      } catch {
        console.error("Order notice admin email failed");
      }
    }

    try {
      await resend.emails.send({
        from: fromEmail,
        to: order.customer.email,
        subject: `${subjectPrefix}${notice.customerSubject}`,
        html: notice.customerHtml,
      });
    } catch {
      console.error("Order notice customer email failed");
    }
  },
});

// Customer-only "order shipped" notice with AWB and tracking link. Sent
// after the ship mutation commits; best-effort like the other notices.
export const sendShippedNotice = internalAction({
  args: {
    orderId: v.id("orders"),
  },
  handler: async (ctx, { orderId }) => {
    const isTest = readEnvironment().name === "test";
    const resendApiKey = process.env.RESEND_API_KEY;
    const fromEmail = process.env.RESEND_FROM_EMAIL || "noreply@hawaii-woodworking.ro";

    if (!resendApiKey) {
      if (isTest) {
        console.info("TEST: shipped notice skipped; Resend credentials missing", orderId);
      } else {
        console.error("Missing Resend API credentials");
      }
      return;
    }

    const order = await ctx.runMutation(internal.orders.getOrderWithCustomer, {
      orderId,
    });
    if (!order) {
      console.error(`Shipped notice skipped; order not found: ${orderId}`);
      return;
    }
    if (!order.awb) {
      console.error(`Shipped notice skipped; order has no AWB: ${orderId}`);
      return;
    }

    const resend = new Resend(resendApiKey);
    const number = shortOrderNumber(order._id);
    try {
      await resend.emails.send({
        from: fromEmail,
        to: order.customer.email,
        subject: `${isTest ? "[TEST] " : ""}Comanda #${number} a fost expediată - ${SITE_NAME}`,
        html: generateShippedEmailHtml(order, isTest),
      });
    } catch {
      console.error("Shipped notice customer email failed");
    }
  },
});

export const handlePostPayment = internalAction({
  args: {
    orderId: v.id("orders"),
  },
  handler: async (ctx, { orderId }) => {
    const isTest = readEnvironment().name === "test";
    const resendApiKey = process.env.RESEND_API_KEY;
    const adminEmail = process.env.ADMIN_EMAIL;
    const fromEmail = process.env.RESEND_FROM_EMAIL || "noreply@hawaii-woodworking.ro";

    if (!resendApiKey || !adminEmail) {
      if (isTest) {
        console.info("TEST: post-payment emails skipped; Resend credentials or admin email missing", orderId);
        return;
      }
      console.error("Missing Resend API credentials or admin email");
      throw new Error("Missing Resend API credentials or admin email");
    }

    let oblioCredentials: { apiEmail: string; apiSecret: string; cif: string; seriesName: string } | null = null;
    if (!isTest) {
      const apiEmail = process.env.OBLIO_API_EMAIL;
      const apiSecret = process.env.OBLIO_API_SECRET;
      const cif = process.env.OBLIO_API_CIF;
      const seriesName = process.env.OBLIO_SERIES_NAME;
      if (!apiEmail || !apiSecret || !cif || !seriesName) {
        console.error("Missing Oblio API credentials");
        throw new Error("Missing Oblio API credentials");
      }
      oblioCredentials = { apiEmail, apiSecret, cif, seriesName };
    }

    const order = await ctx.runMutation(internal.orders.getOrderWithCustomer, {
      orderId,
    });

    if (!order) {
      throw new Error(`Order not found: ${orderId}`);
    }
    if (
      order.inventoryStatus !== undefined &&
      order.inventoryStatus !== "applied"
    ) {
      throw new Error(
        "Order inventory must be applied before post-payment processing"
      );
    }

    const isCod = order.paymentMethod === "cod";
    let invoice: InvoiceInfo = { kind: "none" };

    // COD invoices are issued manually; never auto-invoice a ramburs order.
    if (!isCod) {
      if (isTest) {
        invoice = { kind: "simulated", number: `TEST-${shortOrderNumber(order._id)}` };
        try {
          await ctx.runMutation(internal.orders.markInvoiceSimulated, {
            orderId,
          });
        } catch {
          console.error("Simulated invoice status could not be recorded");
        }
      } else if (order.invoiceId) {
        invoice = { kind: "link", number: order.invoiceId, url: order.invoicePdfUrl ?? "" };
      } else if (oblioCredentials) {
        try {
          await ctx.runMutation(internal.orders.markInvoiceIssuing, {
            orderId,
          });
          const oblioInvoice = await createOblioInvoice(
            order,
            oblioCredentials.apiEmail,
            oblioCredentials.apiSecret,
            oblioCredentials.cif,
            oblioCredentials.seriesName
          );
          const invoiceId = `${oblioInvoice.seriesName}-${oblioInvoice.number}`;
          const invoicePdfUrl = oblioInvoice.link;

          await ctx.runMutation(internal.orders.setInvoiceData, {
            orderId,
            invoiceId,
            invoicePdfUrl,
          });
          invoice = { kind: "link", number: invoiceId, url: invoicePdfUrl };
        } catch (error) {
          invoice = { kind: "failed" };
          try {
            await ctx.runMutation(internal.orders.markInvoiceFailed, {
              orderId,
            });
          } catch {
            console.error("Invoice failure status could not be recorded");
          }
          console.error(
            "Oblio invoice creation failed; manual verification required before retry",
            error instanceof Error ? error.message : "unknown error",
          );
        }
      }
    }

    const resend = new Resend(resendApiKey);
    const number = shortOrderNumber(order._id);
    const subjectPrefix = isTest ? "[TEST] " : "";

    try {
      await resend.emails.send({
        from: fromEmail,
        to: adminEmail,
        subject: `${subjectPrefix}Comandă nouă #${number} - ${order.customer.firstName} ${order.customer.lastName}`,
        html: generateAdminEmailHtml(order, invoice, isCod),
      });
    } catch {
      console.error("Admin email failed");
    }

    try {
      await resend.emails.send({
        from: fromEmail,
        to: order.customer.email,
        subject: `${subjectPrefix}Comanda #${number} a fost ${isCod ? "înregistrată" : "confirmată"} - ${SITE_NAME}`,
        html: generateCustomerEmailHtml(
          order,
          invoice,
          isCod,
          isTest,
          readEnvironment().siteUrl,
        ),
      });
    } catch {
      console.error("Customer email failed");
    }

    console.log(`Post-payment processing completed for order ${orderId}`);
  },
});

// On-demand invoice for a COD order, requested from the backoffice after the
// phone confirmation (fulfillment.requestInvoice already set "issuing").
// Oblio dedupes on the order id, so a repeated request cannot double-bill.
export const issueCodInvoice = internalAction({
  args: {
    orderId: v.id("orders"),
  },
  handler: async (ctx, { orderId }) => {
    const isTest = readEnvironment().name === "test";
    const order = await ctx.runMutation(internal.orders.getOrderWithCustomer, {
      orderId,
    });
    if (!order) {
      console.error(`COD invoice skipped; order not found: ${orderId}`);
      return;
    }
    if (
      order.paymentMethod !== "cod" ||
      order.status === "cancelled" ||
      order.status === "returned" ||
      order.invoiceId !== undefined ||
      order.invoiceStatus === "issued" ||
      order.invoiceStatus === "simulated"
    ) {
      return;
    }

    let invoice: InvoiceInfo = { kind: "failed" };
    if (isTest) {
      invoice = {
        kind: "simulated",
        number: `TEST-${shortOrderNumber(order._id)}`,
      };
      try {
        await ctx.runMutation(internal.orders.markInvoiceSimulated, {
          orderId,
        });
      } catch {
        console.error("Simulated invoice status could not be recorded");
      }
    } else {
      const apiEmail = process.env.OBLIO_API_EMAIL;
      const apiSecret = process.env.OBLIO_API_SECRET;
      const cif = process.env.OBLIO_API_CIF;
      const seriesName = process.env.OBLIO_SERIES_NAME;
      if (!apiEmail || !apiSecret || !cif || !seriesName) {
        console.error("Missing Oblio API credentials");
        try {
          await ctx.runMutation(internal.orders.markInvoiceFailed, {
            orderId,
          });
        } catch {
          console.error("Invoice failure status could not be recorded");
        }
        return;
      }
      try {
        const oblioInvoice = await createOblioInvoice(
          order,
          apiEmail,
          apiSecret,
          cif,
          seriesName,
        );
        const invoiceId = `${oblioInvoice.seriesName}-${oblioInvoice.number}`;
        const invoicePdfUrl = oblioInvoice.link;
        await ctx.runMutation(internal.orders.setInvoiceData, {
          orderId,
          invoiceId,
          invoicePdfUrl,
        });
        invoice = { kind: "link", number: invoiceId, url: invoicePdfUrl };
      } catch (error) {
        try {
          await ctx.runMutation(internal.orders.markInvoiceFailed, {
            orderId,
          });
        } catch {
          console.error("Invoice failure status could not be recorded");
        }
        console.error(
          "Oblio invoice creation failed; manual verification required before retry",
          error instanceof Error ? error.message : "unknown error",
        );
      }
    }

    const resendApiKey = process.env.RESEND_API_KEY;
    const fromEmail =
      process.env.RESEND_FROM_EMAIL || "noreply@hawaii-woodworking.ro";
    if (!resendApiKey) {
      if (isTest) {
        console.info("TEST: invoice email skipped; Resend credentials missing", orderId);
      } else {
        console.error("Missing Resend API credentials");
      }
      return;
    }
    try {
      await new Resend(resendApiKey).emails.send({
        from: fromEmail,
        to: order.customer.email,
        subject: `${isTest ? "[TEST] " : ""}Factura comanda #${shortOrderNumber(order._id)}`,
        html: generateInvoiceEmailHtml(order, invoice, isTest),
      });
    } catch {
      console.error("Invoice customer email failed");
    }
  },
});
