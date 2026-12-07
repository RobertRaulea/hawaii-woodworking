export interface VariantOption {
  key: "size";
  value: string;
}

export interface VariantLike {
  name: string;
  price: number;
  imageUrls?: string[] | null;
  trackStock?: boolean;
  name_ro?: string;
  name_en?: string;
  name_de?: string;
  variantGroupId?: unknown;
  variantOptions?: VariantOption[];
  variantPosition?: number;
}

export const variantSizeLabel = (product: {
  variantOptions?: { key: string; value: string }[];
}): string | undefined =>
  product.variantOptions?.find((option) => option.key === "size")?.value;

const SIZE_AT_END =
  /(\d+(?:[.,]\d+)?\s*[x×]\s*\d+(?:[.,]\d+)?\s*(?:cm|mm))\s*$/i;

export const guessSizeLabel = (name: string): string | undefined =>
  name.trim().match(SIZE_AT_END)?.[1]?.trim();

export const withVariantSuffix = (name: string, label: string): string => {
  const trimmedName = name.trim();
  const trimmedLabel = label.trim();
  return trimmedName.toLowerCase().endsWith(trimmedLabel.toLowerCase())
    ? trimmedName
    : `${trimmedName} ${trimmedLabel}`;
};

export const stripVariantSuffix = (
  name: string,
  options: { key: string; value: string }[] | undefined,
): string => {
  const label = options
    ?.find((option) => option.key === "size")
    ?.value.trim();
  if (!label || !name.toLowerCase().endsWith(label.toLowerCase())) return name;
  return name.slice(0, name.length - label.length).replace(/[\s\-–—,]+$/u, "");
};

export const replaceVariantSuffix = (
  name: string,
  oldLabel: string,
  newLabel: string,
): string => {
  const oldTrimmed = oldLabel.trim();
  if (oldTrimmed && name.toLowerCase().endsWith(oldTrimmed.toLowerCase())) {
    const base = name
      .slice(0, name.length - oldTrimmed.length)
      .replace(/[\s\-–—,]+$/u, "");
    return withVariantSuffix(base, newLabel);
  }
  return withVariantSuffix(name, newLabel);
};

export interface VariantGroupStockAccess<T> {
  getStock: (product: T) => number | undefined;
  setStock: (entry: T, stock: number | undefined) => void;
}

const byPosition = (a: VariantLike, b: VariantLike) =>
  (a.variantPosition ?? Number.MAX_SAFE_INTEGER) -
  (b.variantPosition ?? Number.MAX_SAFE_INTEGER);

const buildGroupEntry = <T extends VariantLike>(
  members: T[],
  access: VariantGroupStockAccess<T>,
): T & { variantCount: number } => {
  const sorted = [...members].sort(byPosition);
  const primary = sorted[0];
  const entry = { ...primary, variantCount: members.length };
  const mutable = entry as Record<string, unknown> &
    T & { variantCount: number };
  for (const key of ["name", "name_ro", "name_en", "name_de"] as const) {
    const value = primary[key];
    if (typeof value === "string" && value) {
      mutable[key] = stripVariantSuffix(value, primary.variantOptions);
    }
  }
  entry.price = Math.min(...members.map((member) => member.price));
  const withImages = sorted.find(
    (member) => member.imageUrls && member.imageUrls.length > 0,
  );
  if (withImages) entry.imageUrls = withImages.imageUrls;
  if (members.some((member) => member.trackStock === false)) {
    entry.trackStock = false;
    access.setStock(entry, undefined);
  } else {
    entry.trackStock = true;
    access.setStock(
      entry,
      members.reduce((sum, member) => sum + (access.getStock(member) ?? 0), 0),
    );
  }
  return entry;
};

// Collapses variant groups to one card per group: primary member's fields,
// stripped name, min price, first non-empty image set, aggregated stock.
// Ungrouped products pass through unchanged at their original position.
export const groupStorefrontProducts = <T extends VariantLike>(
  products: readonly T[],
  access: VariantGroupStockAccess<T>,
): (T & { variantCount?: number })[] => {
  const result: (T & { variantCount?: number })[] = [];
  const groupIndex = new Map<unknown, number>();
  const groupMembers = new Map<unknown, T[]>();
  for (const product of products) {
    const groupId = product.variantGroupId;
    if (groupId === undefined || groupId === null) {
      result.push(product);
      continue;
    }
    const index = groupIndex.get(groupId);
    if (index === undefined) {
      groupIndex.set(groupId, result.length);
      groupMembers.set(groupId, [product]);
      result.push(product);
    } else {
      groupMembers.get(groupId)!.push(product);
    }
  }
  for (const [groupId, index] of groupIndex) {
    result[index] = buildGroupEntry(groupMembers.get(groupId)!, access);
  }
  return result;
};
