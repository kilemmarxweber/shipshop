import type { NormalizedExternalProduct } from "@/lib/shipconnect/types";

/** Normalize heterogeneous marketplace payloads into Kuetu Shop product fields. */
export function normalizeExternalProduct(
  input: Partial<NormalizedExternalProduct> & { externalId: string; title: string },
): NormalizedExternalProduct {
  const price =
    typeof input.priceCents === "number" && Number.isFinite(input.priceCents)
      ? Math.max(0, Math.round(input.priceCents))
      : null;
  const quantity =
    typeof input.quantity === "number" && Number.isFinite(input.quantity)
      ? Math.max(0, Math.round(input.quantity))
      : null;

  return {
    externalId: String(input.externalId),
    sku: input.sku?.trim() || null,
    title: input.title.trim().slice(0, 200) || "Produit importé",
    description: input.description?.trim() || null,
    priceCents: price,
    currency: (input.currency ?? "USD").trim().toUpperCase().slice(0, 8) || "USD",
    images: (input.images ?? []).filter(Boolean).slice(0, 12),
    colors: (input.colors ?? []).filter(Boolean).slice(0, 40),
    sizes: (input.sizes ?? []).filter(Boolean).slice(0, 40),
    quantity,
    status: input.status ?? null,
    variants: input.variants ?? [],
    raw: input.raw ?? {},
  };
}

export function centsFromMajor(amount: unknown, fallback = 0): number {
  const n = typeof amount === "string" ? Number(amount) : Number(amount);
  if (!Number.isFinite(n)) return fallback;
  return Math.round(n * 100);
}
