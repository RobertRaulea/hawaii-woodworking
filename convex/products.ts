import { ConvexError, v } from "convex/values";
import { mutation, query, internalMutation, internalQuery } from "./_generated/server";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import type { Doc, Id } from "./_generated/dataModel";
import { requireAdmin, requirePermission } from "./lib/auth";
import { resolveImageUrls } from "./lib/storage";
import {
  catalogAvailableStock,
  onlineReviewClaims,
} from "./lib/inventory.utils";
import {
  generateSku,
  isSellable,
  nextSku,
  normalizeSeoDescription,
  normalizeSeoTitle,
  productStatus,
  validateSku,
} from "./lib/products.utils";
import {
  replaceVariantSuffix,
  stripVariantSuffix,
  variantSizeLabel,
  withVariantSuffix,
} from "../shared/productVariants.utils";

// Fetch all products
export const getAll = query({
  args: {},
  handler: async (ctx) => {
    const [products, claims] = await Promise.all([
      ctx.db.query("products").collect(),
      onlineReviewClaims(ctx),
    ]);

    return await Promise.all(
      products.filter(isSellable).map(async (product) => {
        const imageUrls = await resolveImageUrls(ctx, product.imageStorageIds);
        return {
          ...product,
          imageUrls,
          availableStock: catalogAvailableStock(product, claims),
        };
      })
    );
  },
});

export const listAdmin = query({
  args: {},
  handler: async (ctx) => {
    await requirePermission(ctx, "catalog.manage");
    const products = await ctx.db.query("products").collect();
    return await Promise.all(
      products.map(async (product) => ({
        ...product,
        status: productStatus(product),
        imageUrls: await resolveImageUrls(ctx, product.imageStorageIds),
      }))
    );
  },
});

// First image of every product, including archived/inactive ones, for
// identification thumbnails in back-office views. Readable by all staff.
export const thumbnails = query({
  args: {},
  handler: async (ctx) => {
    await requirePermission(ctx, "inventory.read");
    const products = await ctx.db.query("products").collect();
    return await Promise.all(
      products.map(async (product) => ({
        id: product._id,
        url:
          (
            await resolveImageUrls(ctx, product.imageStorageIds?.slice(0, 1))
          )[0] ??
          product.images?.[0] ??
          null,
      })),
    );
  },
});

export const generateProductImageUploadUrl = mutation({
  args: {},
  handler: async (ctx) => {
    await requireAdmin(ctx);
    return await ctx.storage.generateUploadUrl();
  },
});

export const addProductImage = mutation({
  args: {
    productId: v.id("products"),
    storageId: v.id("_storage"),
  },
  handler: async (ctx, { productId, storageId }) => {
    await requireAdmin(ctx);
    const product = await ctx.db.get(productId);
    if (!product) {
      throw new Error("Product not found");
    }

    const next = [...(product.imageStorageIds ?? []), storageId];
    await ctx.db.patch(productId, { imageStorageIds: next });

    return { imageStorageIds: next };
  },
});

export const setProductImageStorageIds = mutation({
  args: {
    productId: v.id("products"),
    imageStorageIds: v.array(v.id("_storage")),
  },
  handler: async (ctx, { productId, imageStorageIds }) => {
    await requireAdmin(ctx);
    const product = await ctx.db.get(productId);
    if (!product) {
      throw new Error("Product not found");
    }

    await ctx.db.patch(productId, { imageStorageIds });

    return { imageStorageIds };
  },
});

export const seedProducts = mutation({
  args: {
    force: v.optional(v.boolean()),
    products: v.array(
      v.object({
        name: v.string(),
        price: v.number(),
        images: v.optional(v.array(v.string())),
        imageStorageIds: v.optional(v.array(v.id("_storage"))),
        category: v.optional(v.string()),
        description: v.optional(v.string()),
        stripe_product_id: v.optional(v.string()),
        stripe_price_id: v.optional(v.string()),
        stock: v.optional(v.number()),
        lowStockThreshold: v.optional(v.number()),
        trackStock: v.optional(v.boolean()),
      })
    ),
  },
  handler: async (ctx, { force, products }) => {
    await requireAdmin(ctx);
    const existing = await ctx.db.query("products").collect();

    if (!force && existing.length > 0) {
      return {
        inserted: 0,
        existing: existing.length,
        skipped: true,
      };
    }

    if (force && existing.length > 0) {
      await Promise.all(existing.map((p) => ctx.db.delete(p._id)));
    }

    const ids = await Promise.all(
      products.map((p) =>
        ctx.db.insert("products", {
          name: p.name,
          price: p.price,
          images: p.images,
          imageStorageIds: p.imageStorageIds,
          category: p.category,
          description: p.description,
          stripe_product_id: p.stripe_product_id,
          stripe_price_id: p.stripe_price_id,
          stock: p.stock ?? 0,
          lowStockThreshold: p.lowStockThreshold ?? 5,
          trackStock: p.trackStock ?? true,
        })
      )
    );

    return {
      inserted: ids.length,
      existing: existing.length,
      skipped: false,
      ids,
    };
  },
});

export const getStripePriceIds = internalQuery({
  args: { ids: v.array(v.id("products")) },
  handler: async (ctx, { ids }) => {
    const products = await Promise.all(ids.map((id) => ctx.db.get(id)));

    return ids.map((id, index) => ({
      id,
      stripePriceId: products[index]?.stripe_price_id ?? null,
    }));
  },
});

export const setStripeIds = mutation({
  args: {
    id: v.id("products"),
    stripeProductId: v.string(),
    stripePriceId: v.string(),
  },
  handler: async (ctx, { id, stripeProductId, stripePriceId }) => {
    await requireAdmin(ctx);
    await ctx.db.patch(id, {
      stripe_product_id: stripeProductId,
      stripe_price_id: stripePriceId,
    });
  },
});

const variantGroupMembers = async (
  ctx: QueryCtx,
  groupId: Id<"products">,
) => {
  const members = await ctx.db
    .query("products")
    .withIndex("by_variantGroup", (q) => q.eq("variantGroupId", groupId))
    .collect();
  return members.sort(
    (a, b) =>
      (a.variantPosition ?? Number.MAX_SAFE_INTEGER) -
      (b.variantPosition ?? Number.MAX_SAFE_INTEGER),
  );
};

export const getById = query({
  args: { id: v.id("products") },
  handler: async (ctx, { id }) => {
    const product = await ctx.db.get(id);
    if (!product || !isSellable(product)) {
      return null;
    }

    const claims = await onlineReviewClaims(ctx);
    const members = product.variantGroupId
      ? await variantGroupMembers(ctx, product.variantGroupId)
      : [];
    const sellable = members.filter(isSellable);
    const fallbackUrls = await resolveImageUrls(
      ctx,
      sellable.find(
        (member) =>
          member.imageStorageIds && member.imageStorageIds.length > 0,
      )?.imageStorageIds,
    );
    const withImages = async (member: typeof product) => {
      const imageUrls = await resolveImageUrls(ctx, member.imageStorageIds);
      return {
        ...member,
        imageUrls: imageUrls.length > 0 ? imageUrls : fallbackUrls,
        availableStock: catalogAvailableStock(member, claims),
      };
    };
    return {
      ...(await withImages(product)),
      variants: await Promise.all(sellable.map(withImages)),
    };
  },
});

export const createProduct = mutation({
  args: {
    name: v.string(),
    price: v.number(),
    category: v.optional(v.string()),
    description: v.optional(v.string()),
    imageStorageIds: v.optional(v.array(v.id("_storage"))),
    name_ro: v.optional(v.string()),
    name_en: v.optional(v.string()),
    name_de: v.optional(v.string()),
    description_ro: v.optional(v.string()),
    description_en: v.optional(v.string()),
    description_de: v.optional(v.string()),
    stock: v.optional(v.number()),
    lowStockThreshold: v.optional(v.number()),
    trackStock: v.optional(v.boolean()),
    sku: v.optional(v.string()),
    seoTitle: v.optional(v.string()),
    seoDescription: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    await requireAdmin(ctx);
    if (args.stock !== undefined && args.stock !== 0) {
      throw new ConvexError(
        "Stocul nu se modifică din produs. Folosește Stocuri.",
      );
    }
    const id = await ctx.db.insert("products", {
      name: args.name,
      price: args.price,
      category: args.category,
      description: args.description,
      imageStorageIds: args.imageStorageIds,
      name_ro: args.name_ro,
      name_en: args.name_en,
      name_de: args.name_de,
      description_ro: args.description_ro,
      description_en: args.description_en,
      description_de: args.description_de,
      stock: 0,
      lowStockThreshold: args.lowStockThreshold ?? 5,
      trackStock: args.trackStock ?? true,
      sku:
        args.sku === undefined || !args.sku.trim()
          ? await generateSku(ctx, args.name)
          : await validateSku(ctx, undefined, args.sku),
      seoTitle: normalizeSeoTitle(args.seoTitle),
      seoDescription: normalizeSeoDescription(args.seoDescription),
    });
    return id;
  },
});

export const updateProduct = mutation({
  args: {
    id: v.id("products"),
    name: v.optional(v.string()),
    name_ro: v.optional(v.string()),
    name_en: v.optional(v.string()),
    name_de: v.optional(v.string()),
    price: v.optional(v.number()),
    category: v.optional(v.string()),
    description: v.optional(v.string()),
    description_ro: v.optional(v.string()),
    description_en: v.optional(v.string()),
    description_de: v.optional(v.string()),
    imageStorageIds: v.optional(v.array(v.id("_storage"))),
    stock: v.optional(v.number()),
    lowStockThreshold: v.optional(v.number()),
    trackStock: v.optional(v.boolean()),
    sku: v.optional(v.string()),
    seoTitle: v.optional(v.string()),
    seoDescription: v.optional(v.string()),
  },
  handler: async (ctx, { id, ...fields }) => {
    await requireAdmin(ctx);
    if (fields.stock !== undefined) {
      throw new ConvexError(
        "Stocul nu se modifică din produs. Folosește Stocuri.",
      );
    }
    const product = await ctx.db.get(id);
    if (!product) {
      throw new Error("Product not found");
    }

    const update: Record<string, unknown> = {};
    if (fields.name !== undefined) update.name = fields.name;
    if (fields.name_ro !== undefined) update.name_ro = fields.name_ro;
    if (fields.name_en !== undefined) update.name_en = fields.name_en;
    if (fields.name_de !== undefined) update.name_de = fields.name_de;
    if (fields.price !== undefined) update.price = fields.price;
    if (fields.category !== undefined) update.category = fields.category;
    if (fields.description !== undefined) update.description = fields.description;
    if (fields.description_ro !== undefined) update.description_ro = fields.description_ro;
    if (fields.description_en !== undefined) update.description_en = fields.description_en;
    if (fields.description_de !== undefined) update.description_de = fields.description_de;
    if (fields.seoTitle !== undefined) update.seoTitle = normalizeSeoTitle(fields.seoTitle);
    if (fields.seoDescription !== undefined) update.seoDescription = normalizeSeoDescription(fields.seoDescription);
    if (fields.imageStorageIds !== undefined) update.imageStorageIds = fields.imageStorageIds;
    if (fields.lowStockThreshold !== undefined) update.lowStockThreshold = fields.lowStockThreshold;
    if (fields.trackStock !== undefined) update.trackStock = fields.trackStock;
    if (fields.sku !== undefined) update.sku = await validateSku(ctx, id, fields.sku);

    await ctx.db.patch(id, update);

    // Descriptions and category are shared by the whole variant group;
    // price, names, stock and images stay per variant.
    if (product.variantGroupId) {
      const shared: Record<string, unknown> = {};
      for (const key of [
        "description",
        "description_ro",
        "description_en",
        "description_de",
        "category",
      ] as const) {
        if (fields[key] !== undefined) shared[key] = fields[key];
      }
      if (Object.keys(shared).length > 0) {
        const siblings = await variantGroupMembers(ctx, product.variantGroupId);
        await Promise.all(
          siblings
            .filter((sibling) => sibling._id !== id)
            .map((sibling) => ctx.db.patch(sibling._id, shared)),
        );
      }
    }
    return id;
  },
});

const normalizeSizeLabel = (raw: string) => {
  const label = raw.trim();
  if (label.length < 1 || label.length > 40) {
    throw new ConvexError(
      "Mărimea trebuie să aibă între 1 și 40 de caractere.",
    );
  }
  return label;
};

const normalizeVariantPrice = (price: number) => {
  if (!Number.isFinite(price) || price <= 0) {
    throw new ConvexError("Prețul trebuie să fie mai mare decât 0.");
  }
  return Math.round(price * 100) / 100;
};

const assertSizeLabelFree = (
  members: Doc<"products">[],
  label: string,
  excludeId?: Id<"products">,
) => {
  const wanted = label.toLowerCase();
  if (
    members.some(
      (member) =>
        member._id !== excludeId &&
        variantSizeLabel(member)?.toLowerCase() === wanted,
    )
  ) {
    throw new ConvexError("Există deja o mărime cu acest nume în grup.");
  }
};

const suffixedLocalizedNames = (
  product: Doc<"products">,
  rename: (name: string) => string,
) => ({
  name: rename(product.name),
  name_ro:
    product.name_ro && product.name_ro.trim()
      ? rename(product.name_ro)
      : product.name_ro,
  name_en:
    product.name_en && product.name_en.trim()
      ? rename(product.name_en)
      : product.name_en,
  name_de:
    product.name_de && product.name_de.trim()
      ? rename(product.name_de)
      : product.name_de,
});

// Groups `source` in place when it is not grouped yet, or returns its
// existing group members. Requires the source-size label only when grouping.
const ensureVariantGroup = async (
  ctx: MutationCtx,
  source: Doc<"products">,
  sourceSizeLabel: string | undefined,
) => {
  if (source.variantGroupId) {
    return {
      groupId: source.variantGroupId,
      members: await variantGroupMembers(ctx, source.variantGroupId),
      sourceOptions: source.variantOptions,
    };
  }
  if (!sourceSizeLabel) {
    throw new ConvexError(
      "Completează mărimea produsului existent înainte de a adăuga alta.",
    );
  }
  const groupId = source._id;
  const sourceOptions = [{ key: "size" as const, value: sourceSizeLabel }];
  await ctx.db.patch(source._id, {
    variantGroupId: groupId,
    variantOptions: sourceOptions,
    variantPosition: 0,
    ...suffixedLocalizedNames(source, (name) =>
      withVariantSuffix(name, sourceSizeLabel),
    ),
  });
  return {
    groupId,
    members: [
      { ...source, variantOptions: sourceOptions, variantPosition: 0 },
    ],
    sourceOptions,
  };
};

export const addVariant = mutation({
  args: {
    sourceId: v.id("products"),
    sourceSizeLabel: v.optional(v.string()),
    sizeLabel: v.string(),
    price: v.number(),
  },
  handler: async (ctx, { sourceId, sourceSizeLabel, sizeLabel, price }) => {
    await requireAdmin(ctx);
    const label = normalizeSizeLabel(sizeLabel);
    const sourceLabel =
      sourceSizeLabel === undefined
        ? undefined
        : normalizeSizeLabel(sourceSizeLabel);
    const newPrice = normalizeVariantPrice(price);

    const source = await ctx.db.get(sourceId);
    if (!source || source.archivedAt) {
      throw new ConvexError("Produsul sursă nu există sau este arhivat.");
    }

    const { groupId, members, sourceOptions } = await ensureVariantGroup(
      ctx,
      source,
      sourceLabel,
    );

    assertSizeLabelFree(members, label);

    const stripSource = (name: string) =>
      stripVariantSuffix(name, sourceOptions);
    const newId = await ctx.db.insert("products", {
      ...suffixedLocalizedNames(source, (name) =>
        withVariantSuffix(stripSource(name), label),
      ),
      price: newPrice,
      description: source.description,
      description_ro: source.description_ro,
      description_en: source.description_en,
      description_de: source.description_de,
      category: source.category,
      trackStock: source.trackStock ?? true,
      lowStockThreshold: source.lowStockThreshold,
      active: source.active,
      stock: 0,
      sku: await generateSku(
        ctx,
        withVariantSuffix(stripSource(source.name), label),
      ),
      variantGroupId: groupId,
      variantOptions: [{ key: "size", value: label }],
      variantPosition:
        Math.max(0, ...members.map((member) => member.variantPosition ?? 0)) +
        1,
    });
    return newId;
  },
});

export const updateVariant = mutation({
  args: {
    id: v.id("products"),
    sizeLabel: v.optional(v.string()),
    price: v.optional(v.number()),
  },
  handler: async (ctx, { id, sizeLabel, price }) => {
    await requireAdmin(ctx);
    const product = await ctx.db.get(id);
    if (!product || !product.variantGroupId) {
      throw new ConvexError("Produsul nu face parte dintr-un grup de mărimi.");
    }

    const update: Record<string, unknown> = {};
    if (sizeLabel !== undefined) {
      const label = normalizeSizeLabel(sizeLabel);
      const members = await variantGroupMembers(ctx, product.variantGroupId);
      assertSizeLabelFree(members, label, id);
      const oldLabel = variantSizeLabel(product) ?? "";
      update.variantOptions = [{ key: "size", value: label }];
      Object.assign(
        update,
        suffixedLocalizedNames(product, (name) =>
          replaceVariantSuffix(name, oldLabel, label),
        ),
      );
    }
    if (price !== undefined) {
      update.price = normalizeVariantPrice(price);
    }
    await ctx.db.patch(id, update);
    return id;
  },
});

export const linkVariant = mutation({
  args: {
    sourceId: v.id("products"),
    productId: v.id("products"),
    sourceSizeLabel: v.optional(v.string()),
    sizeLabel: v.string(),
  },
  handler: async (
    ctx,
    { sourceId, productId, sourceSizeLabel, sizeLabel },
  ) => {
    await requireAdmin(ctx);
    const label = normalizeSizeLabel(sizeLabel);
    const sourceLabel =
      sourceSizeLabel === undefined
        ? undefined
        : normalizeSizeLabel(sourceSizeLabel);
    if (sourceId === productId) {
      throw new ConvexError("Alege un alt produs de legat.");
    }

    const [source, product] = await Promise.all([
      ctx.db.get(sourceId),
      ctx.db.get(productId),
    ]);
    if (!source || source.archivedAt) {
      throw new ConvexError("Produsul sursă nu există sau este arhivat.");
    }
    if (!product || product.archivedAt) {
      throw new ConvexError("Produsul de legat nu există sau este arhivat.");
    }
    if (product.variantGroupId) {
      throw new ConvexError(
        "Produsul face deja parte dintr-un grup de mărimi.",
      );
    }

    const { groupId, members } = await ensureVariantGroup(
      ctx,
      source,
      sourceLabel,
    );
    assertSizeLabelFree(members, label);

    await ctx.db.patch(productId, {
      variantGroupId: groupId,
      variantOptions: [{ key: "size", value: label }],
      variantPosition:
        Math.max(0, ...members.map((member) => member.variantPosition ?? 0)) +
        1,
      ...suffixedLocalizedNames(product, (name) =>
        withVariantSuffix(name, label),
      ),
    });
    return productId;
  },
});

export const unlinkVariant = mutation({
  args: { id: v.id("products") },
  handler: async (ctx, { id }) => {
    await requireAdmin(ctx);
    const product = await ctx.db.get(id);
    if (!product || !product.variantGroupId) {
      throw new ConvexError("Produsul nu face parte dintr-un grup de mărimi.");
    }
    const clear = {
      variantGroupId: undefined,
      variantOptions: undefined,
      variantPosition: undefined,
    };
    await ctx.db.patch(id, clear);
    const remaining = (await variantGroupMembers(ctx, product.variantGroupId))
      .filter((member) => member._id !== id);
    if (remaining.length === 1) {
      await ctx.db.patch(remaining[0]._id, clear);
    }
    return id;
  },
});

export const listVariantGroup = query({
  args: { id: v.id("products") },
  handler: async (ctx, { id }) => {
    await requirePermission(ctx, "catalog.manage");
    const product = await ctx.db.get(id);
    if (!product || !product.variantGroupId) {
      return [];
    }
    const members = await variantGroupMembers(ctx, product.variantGroupId);
    return members.map((member) => ({
      _id: member._id,
      name: member.name,
      sku: member.sku,
      price: member.price,
      stock: member.stock,
      trackStock: member.trackStock,
      status: productStatus(member),
      sizeLabel: variantSizeLabel(member),
      variantPosition: member.variantPosition,
    }));
  },
});

export const setProductActive = mutation({
  args: { id: v.id("products"), active: v.boolean() },
  handler: async (ctx, { id, active }) => {
    await requirePermission(ctx, "catalog.manage");
    const product = await ctx.db.get(id);
    if (!product) throw new ConvexError("Produsul nu mai există.");
    if (product.archivedAt)
      throw new ConvexError("Restaurează produsul înainte.");
    await ctx.db.patch(id, { active });
    return id;
  },
});

const OPEN_TRANSFER_STATUSES = [
  "requested",
  "draft",
  "in_transit",
  "partially_received",
];

export const archiveProduct = mutation({
  args: { id: v.id("products") },
  handler: async (ctx, { id }) => {
    const staff = await requirePermission(ctx, "catalog.manage");
    const product = await ctx.db.get(id);
    if (!product) throw new ConvexError("Produsul nu mai există.");
    if (product.archivedAt) return id;
    const balances = await ctx.db
      .query("fairInventory")
      .withIndex("by_product", (q) => q.eq("productId", id))
      .collect();
    if (balances.some((balance) => balance.quantity > 0))
      throw new ConvexError(
        "Produsul are stoc la târg. Transferă stocul în Atelier înainte de arhivare.",
      );
    const transfers = await ctx.db.query("transfers").collect();
    if (
      transfers.some(
        (transfer) =>
          OPEN_TRANSFER_STATUSES.includes(transfer.status) &&
          transfer.lines.some((line) => line.productId === id),
      )
    )
      throw new ConvexError(
        "Produsul face parte din transferuri deschise. Finalizează-le sau anulează-le înainte de arhivare.",
      );
    const prepared = await ctx.db.query("posAttempts").collect();
    if (
      prepared.some(
        (attempt) =>
          attempt.status === "prepared" &&
          attempt.items.some((item) => item.productId === id),
      )
    )
      throw new ConvexError(
        "Există o vânzare în curs la un târg pentru acest produs. Finalizeaz-o sau anuleaz-o înainte de arhivare.",
      );
    await ctx.db.patch(id, {
      archivedAt: Date.now(),
      archivedBy: staff.identity.subject,
      active: false,
    });
    return id;
  },
});

export const restoreProduct = mutation({
  args: { id: v.id("products") },
  handler: async (ctx, { id }) => {
    await requirePermission(ctx, "catalog.manage");
    const product = await ctx.db.get(id);
    if (!product) throw new ConvexError("Produsul nu mai există.");
    await ctx.db.patch(id, {
      archivedAt: undefined,
      archivedBy: undefined,
      active: false,
    });
    return id;
  },
});

export const deleteProduct = mutation({
  args: { id: v.id("products") },
  handler: async (ctx, { id }) => {
    await requireAdmin(ctx);
    const product = await ctx.db.get(id);
    if (!product) {
      throw new Error("Product not found");
    }
    const historyError = () =>
      new ConvexError(
        "Produsul are istoric (comenzi, vânzări sau mișcări de stoc). Arhivează-l în loc să-l ștergi.",
      );
    const [
      movements,
      orders,
      sales,
      attempts,
      transfers,
      stockOps,
      inventoryOps,
      balances,
    ] = await Promise.all([
      ctx.db
        .query("stockMovements")
        .withIndex("by_product_location", (q) => q.eq("productId", id))
        .collect(),
      ctx.db.query("orders").collect(),
      ctx.db.query("posSales").collect(),
      ctx.db.query("posAttempts").collect(),
      ctx.db.query("transfers").collect(),
      ctx.db.query("stockOperations").collect(),
      ctx.db.query("inventoryOperations").collect(),
      ctx.db
        .query("fairInventory")
        .withIndex("by_product", (q) => q.eq("productId", id))
        .collect(),
    ]);
    const hasHistory =
      movements.length > 0 ||
      orders.some((order) => order.items.some((item) => item.productId === id)) ||
      sales.some((sale) => sale.items.some((item) => item.productId === id)) ||
      attempts.some((attempt) => attempt.items.some((item) => item.productId === id)) ||
      transfers.some((transfer) => transfer.lines.some((line) => line.productId === id)) ||
      stockOps.some((op) => op.productId === id) ||
      inventoryOps.some((op) => op.productId === id) ||
      (product.stock ?? 0) !== 0 ||
      balances.some((balance) => balance.quantity !== 0);
    if (hasHistory) throw historyError();
    await ctx.db.delete(id);
    return { deleted: true };
  },
});

export const backfillSkus = internalMutation({
  args: {},
  handler: async (ctx) => {
    const products = await ctx.db.query("products").collect();
    const taken = new Set(
      products
        .map((product) => product.sku?.toUpperCase())
        .filter((sku): sku is string => Boolean(sku)),
    );
    const updated: { id: Id<"products">; sku: string }[] = [];
    for (const product of products) {
      if (product.sku?.trim()) continue;
      const sku = nextSku(product.name, taken);
      taken.add(sku);
      await ctx.db.patch(product._id, { sku });
      updated.push({ id: product._id, sku });
    }
    return { updated: updated.length, items: updated };
  },
});

export const decrementStock = internalMutation({
  args: {
    productId: v.id("products"),
    quantity: v.number(),
  },
  handler: async (ctx, { productId, quantity }) => {
    const product = await ctx.db.get(productId);
    if (!product) {
      throw new Error("Product not found");
    }

    const trackStock = product.trackStock ?? true;
    if (!trackStock) {
      return { success: true, stock: product.stock ?? 0 };
    }

    const currentStock = product.stock ?? 0;
    const newStock = currentStock - quantity;

    if (newStock < 0) {
      throw new Error(`Insufficient stock for product ${product.name}. Available: ${currentStock}, Requested: ${quantity}`);
    }

    await ctx.db.patch(productId, { stock: newStock });
    return { success: true, stock: newStock };
  },
});
