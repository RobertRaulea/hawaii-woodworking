import type { Doc } from "../_generated/dataModel";
import { paymentStatus } from "./orders.utils";
import { customerCanCancel } from "./orderCancel.utils";
import { shortOrderNumber } from "./orderEmails.utils";

// Guest order-link token: 32 random bytes, base64url without padding (43 chars).
export const ORDER_ACCESS_TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;

const BASE64URL_ALPHABET =
  "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";

export const newOrderAccessToken = (): string => {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  let token = "";
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i];
    const b = bytes[i + 1];
    const c = bytes[i + 2];
    token += BASE64URL_ALPHABET[a >> 2];
    token += BASE64URL_ALPHABET[((a & 0b11) << 4) | (b === undefined ? 0 : b >> 4)];
    if (b !== undefined)
      token += BASE64URL_ALPHABET[((b & 0b1111) << 2) | (c === undefined ? 0 : c >> 6)];
    if (c !== undefined) token += BASE64URL_ALPHABET[c & 0b111111];
  }
  return token;
};

// Minimal public view of an order reached through the secret email link.
// Never expose ids, contact details beyond name/city, or payment identifiers.
export const guestOrderDto = (order: Doc<"orders">) => ({
  number: shortOrderNumber(order._id),
  status: order.status,
  createdAt: order.createdAt,
  items: order.items.map(({ name, price, quantity }) => ({
    name,
    price,
    quantity,
  })),
  total: order.total,
  shippingCost: order.shippingCost,
  codFee: order.codFee,
  paymentMethod: order.paymentMethod,
  paymentConfirmed: paymentStatus(order) === "paid",
  fulfillmentStatus: order.fulfillmentStatus,
  refundStatus: order.refundStatus,
  cancelledAt: order.cancelledAt,
  shippedAt: order.shippedAt,
  awb: order.awb,
  carrier: order.carrier,
  canCancel: customerCanCancel(order),
  shippingName: order.shipping
    ? `${order.shipping.firstName} ${order.shipping.lastName}`
    : undefined,
  shippingCity: order.shipping?.address.city,
});
