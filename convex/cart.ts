import { ConvexError, v } from "convex/values";
import { query } from "./_generated/server";
import {
  catalogAvailableStock,
  onlineReviewClaims,
} from "./lib/inventory.utils";
import { isSellable } from "./lib/products.utils";

const MAX_PRODUCT_IDS = 100;

// Public cart availability lookup. Ids arrive as plain strings because a
// persisted localStorage cart may hold ids from another deployment; those
// must come back as unavailable instead of crashing the query.
export const availability = query({
  args: { productIds: v.array(v.string()) },
  handler: async (ctx, { productIds }) => {
    const ids = [...new Set(productIds)];
    if (ids.length > MAX_PRODUCT_IDS) {
      throw new ConvexError(`Prea multe produse (maxim ${MAX_PRODUCT_IDS}).`);
    }
    const claims = await onlineReviewClaims(ctx);
    return await Promise.all(
      ids.map(async (id) => {
        const normalizedId = ctx.db.normalizeId("products", id);
        const product = normalizedId ? await ctx.db.get(normalizedId) : null;
        if (!product || !isSellable(product)) {
          return { productId: id, sellable: false, availableStock: 0 };
        }
        return {
          productId: id,
          sellable: true,
          availableStock: catalogAvailableStock(product, claims) ?? null,
        };
      }),
    );
  },
});
