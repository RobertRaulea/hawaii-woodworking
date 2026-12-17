import type { Doc } from "../_generated/dataModel";
import { paymentStatus } from "./orders.utils";

export type InvoiceFollowUpState =
  | "not_required"
  | "issuing"
  | "issued"
  | "failed"
  | "simulated"
  | "unknown"
  | "cod_manual";

export type OrderFollowUp = {
  money: null | {
    method: "stripe" | "bank_transfer";
    amount: number;
    confirmation: Doc<"orders">["refundConfirmation"] | null;
    pending: boolean;
  };
  invoice: null | {
    state: Exclude<InvoiceFollowUpState, "not_required">;
    invoiceId: string | null;
    invoicePdfUrl: string | null;
    attemptAt: number | null;
    resolution: Doc<"orders">["invoiceResolution"] | null;
    pending: boolean;
  };
  pending: boolean;
};

const NONE: OrderFollowUp = { money: null, invoice: null, pending: false };

// What is still owed after an order is closed (cancelled or returned):
// money the customer already paid and the Oblio invoice that may exist.
// Everything is manual — this only reports state, nothing is automated.
export const orderFollowUp = (
  order: Doc<"orders">,
  environment: "test" | "production" | "unknown",
): OrderFollowUp => {
  if (order.status !== "cancelled" && order.status !== "returned") return NONE;

  const money =
    order.refundStatus === "manual_required"
      ? {
          method:
            order.paymentMethod === "cod"
              ? ("bank_transfer" as const)
              : ("stripe" as const),
          amount: order.total,
          confirmation: order.refundConfirmation ?? null,
          pending: order.refundConfirmation === undefined,
        }
      : null;

  const invoiceState = (): InvoiceFollowUpState => {
    if (order.invoiceId !== undefined || order.invoiceStatus === "issued")
      return "issued";
    if (order.invoiceStatus === "failed") return "failed";
    if (order.invoiceStatus === "issuing") return "issuing";
    if (order.invoiceStatus === "simulated") return "simulated";
    if (order.paymentMethod === "cod") {
      // COD is invoiced manually — but only if a parcel actually shipped.
      return order.shippedAt !== undefined ? "cod_manual" : "not_required";
    }
    if (
      paymentStatus(order) === "paid" &&
      (order.postPaymentScheduledAt !== undefined ||
        order.inventoryStatus === undefined)
    ) {
      return environment === "test" ? "simulated" : "unknown";
    }
    return "not_required";
  };

  const state = invoiceState();
  const invoice =
    state === "not_required"
      ? null
      : {
          state,
          invoiceId: order.invoiceId ?? null,
          invoicePdfUrl: order.invoicePdfUrl ?? null,
          attemptAt: order.invoiceAttemptAt ?? null,
          resolution: order.invoiceResolution ?? null,
          pending: order.invoiceResolution === undefined,
        };

  return {
    money,
    invoice,
    pending: Boolean(money?.pending || invoice?.pending),
  };
};
