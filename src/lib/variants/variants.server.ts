import type { Prisma, PrismaClient } from "@/generated/prisma/client";
import { variantKey } from "@/lib/shipdeal-preorder/variant";
import { variantTotals, variantUnitPrice, type VariantRow } from "./variants";

type Db = PrismaClient | Prisma.TransactionClient;

export const VARIANT_SELECT = {
  optionColor: true,
  optionSize: true,
  variantKey: true,
  priceCents: true,
  quantity: true,
  sku: true,
} as const;

export type StoredVariant = VariantRow;

/** Variantes rangées comme le catalogue : ordre des couleurs, puis des tailles. */
export function sortVariants<T extends { optionColor: string | null; optionSize: string | null }>(
  product: { colors: string[]; sizes: string[] },
  rows: T[],
) {
  const at = (list: string[], value: string | null) => (value == null ? -1 : list.indexOf(value));
  return [...rows].sort(
    (a, b) =>
      at(product.colors, a.optionColor) - at(product.colors, b.optionColor) ||
      at(product.sizes, a.optionSize) - at(product.sizes, b.optionSize),
  );
}

export async function loadVariants(db: Db, productId: string): Promise<StoredVariant[]> {
  return db.productVariant.findMany({ where: { productId }, select: VARIANT_SELECT, orderBy: { createdAt: "asc" } });
}

/**
 * Remplace toutes les variantes de l'article (même transaction que l'article).
 * Retourne le stock total et le plus petit prix à poser sur l'article, ou
 * null quand il n'a plus de variantes.
 */
export async function writeVariants(tx: Prisma.TransactionClient, productId: string, rows: VariantRow[]) {
  await tx.productVariant.deleteMany({
    where: { productId, variantKey: { notIn: rows.map((row) => row.variantKey) } },
  });
  for (const row of rows) {
    await tx.productVariant.upsert({
      where: { productId_variantKey: { productId, variantKey: row.variantKey } },
      create: { productId, ...row },
      update: row,
    });
  }
  return rows.length ? variantTotals(rows) : null;
}

export type TakeResult = "ok" | "out" | "variant-required";

/**
 * Retire des unités à l'achat. Article à variantes : la variante choisie
 * d'abord (la condition est revérifiée sous verrou, jamais de stock négatif),
 * puis le total de l'article. Sans variante : comme avant.
 */
export async function takeStock(
  tx: Prisma.TransactionClient,
  input: { productId: string; optionColor?: string | null; optionSize?: string | null; quantity: number },
): Promise<TakeResult> {
  const qty = Math.max(1, Math.floor(input.quantity));
  const variants = await tx.productVariant.count({ where: { productId: input.productId } });
  if (variants) {
    const key = variantKey(input.optionColor, input.optionSize);
    if (!key) return "variant-required";
    const taken = await tx.productVariant.updateMany({
      where: { productId: input.productId, variantKey: key, quantity: { gte: qty } },
      data: { quantity: { decrement: qty } },
    });
    if (taken.count !== 1) return "out";
  }
  const taken = await tx.product.updateMany({
    where: { id: input.productId, status: "ACTIVE", quantity: { gte: qty } },
    data: { quantity: { decrement: qty } },
  });
  return taken.count === 1 ? "ok" : "out";
}

/**
 * Remet des unités en stock (remboursement, lot libéré). Une variante
 * supprimée depuis ne reçoit rien : l'unité ne va pas sur une autre.
 * Retourne false si rien n'a été remis.
 */
export async function restock(
  tx: Prisma.TransactionClient,
  input: { productId: string; optionColor?: string | null; optionSize?: string | null; quantity: number },
) {
  const qty = Math.max(1, Math.floor(input.quantity));
  const variants = await tx.productVariant.count({ where: { productId: input.productId } });
  if (variants) {
    const key = variantKey(input.optionColor, input.optionSize);
    const back = key
      ? await tx.productVariant.updateMany({
          where: { productId: input.productId, variantKey: key },
          data: { quantity: { increment: qty } },
        })
      : { count: 0 };
    if (back.count !== 1) return false;
  }
  await tx.product.update({ where: { id: input.productId }, data: { quantity: { increment: qty } } });
  return true;
}

type ViewProduct = {
  colors: string[];
  sizes: string[];
  priceCents: number;
  compareAtCents: number | null;
  promoPercent: number | null;
  activePromoId: string | null;
};

/** Variantes montrées sur la fiche : prix payé (réduction comprise) et stock. */
export function variantsView(product: ViewProduct, rows: StoredVariant[], canManage: boolean) {
  return sortVariants(product, rows).map((row) => ({
    optionColor: row.optionColor,
    optionSize: row.optionSize,
    variantKey: row.variantKey,
    ...variantUnitPrice(product, row),
    quantity: Math.max(0, row.quantity),
    // Vendeur : prix saisi (avant réduction) et référence.
    ...(canManage ? { listPriceCents: row.priceCents, sku: row.sku } : {}),
  }));
}
