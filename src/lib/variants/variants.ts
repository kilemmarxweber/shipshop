/**
 * Variantes d'un article : une ligne par combinaison couleur × taille, avec
 * son prix, son stock et sa référence (SKU).
 *
 * Règles :
 * - aucune variante : l'article fonctionne exactement comme avant ;
 * - avec variantes : Product.quantity = somme des stocks, Product.priceCents =
 *   plus petit prix (le fil affiche « à partir de ») ;
 * - une variante a une couleur si l'article en propose, une taille s'il en
 *   propose, à l'orthographe du catalogue.
 *
 * Fichier pur, partagé par l'API et les tests.
 */
import { z } from "zod";
import { variantKey } from "@/lib/shipdeal-preorder/variant";
import { discountedPriceCents } from "@/lib/shiprewards/tiers";

export const VARIANTS_MAX = 100;
export const VARIANT_PRICE_MAX = 100_000_000;
export const VARIANT_STOCK_MAX = 100_000;

export const variantInputSchema = z.object({
  optionColor: z.string().trim().max(40).nullable().optional(),
  optionSize: z.string().trim().max(20).nullable().optional(),
  priceCents: z.number().int().min(100).max(VARIANT_PRICE_MAX),
  quantity: z.number().int().min(0).max(VARIANT_STOCK_MAX),
  sku: z.string().trim().max(40).nullable().optional(),
});
export const variantsInputSchema = z.array(variantInputSchema).max(VARIANTS_MAX);
export type VariantInput = z.infer<typeof variantInputSchema>;

export type VariantRow = {
  optionColor: string | null;
  optionSize: string | null;
  variantKey: string;
  priceCents: number;
  quantity: number;
  sku: string | null;
};

export class VariantInputError extends Error {
  readonly status: number;
  constructor(
    message: string,
    readonly code = "VARIANTS_INVALID",
    status = 400,
  ) {
    super(message);
    this.status = status;
  }
}

/** « Noir · M », « Noir », « M ». */
export function variantName(row: { optionColor?: string | null; optionSize?: string | null }) {
  return [row.optionColor, row.optionSize].filter(Boolean).join(" · ");
}

function pick(list: string[], raw: string | null | undefined, label: string, row: number) {
  const wanted = variantKey(raw, null);
  if (!list.length) {
    if (wanted) throw new VariantInputError(`Variante ${row} : cet article n'a pas de ${label}`);
    return null;
  }
  if (!wanted) throw new VariantInputError(`Variante ${row} : choisis la ${label}`);
  const match = list.find((entry) => variantKey(entry, null) === wanted);
  if (!match) throw new VariantInputError(`Variante ${row} : ${label} « ${String(raw).slice(0, 20)} » absente de l'article`);
  return match;
}

/**
 * Variantes envoyées par le vendeur, contrôlées par rapport aux couleurs et
 * tailles de l'article. Liste vide : l'article n'a pas (plus) de variantes.
 */
export function checkVariants(product: { colors: string[]; sizes: string[] }, input: VariantInput[]): VariantRow[] {
  if (input.length && !product.colors.length && !product.sizes.length) {
    throw new VariantInputError("Ajoute des couleurs ou des tailles avant de donner un prix par variante");
  }
  const seen = new Set<string>();
  const rows: VariantRow[] = [];
  input.forEach((item, index) => {
    const optionColor = pick(product.colors, item.optionColor, "couleur", index + 1);
    const optionSize = pick(product.sizes, item.optionSize, "taille", index + 1);
    const key = variantKey(optionColor, optionSize);
    if (seen.has(key)) throw new VariantInputError(`Variante en double : ${variantName({ optionColor, optionSize })}`);
    seen.add(key);
    rows.push({
      optionColor,
      optionSize,
      variantKey: key,
      priceCents: item.priceCents,
      quantity: item.quantity,
      sku: item.sku?.trim() || null,
    });
  });
  return rows;
}

/** Ce que l'article affiche quand il a des variantes. */
export function variantTotals(rows: { priceCents: number; quantity: number }[]) {
  return {
    quantity: rows.reduce((sum, row) => sum + row.quantity, 0),
    priceCents: Math.min(...rows.map((row) => row.priceCents)),
  };
}

type PricedProduct = {
  priceCents: number;
  compareAtCents: number | null;
  promoPercent: number | null;
  activePromoId: string | null;
};

/** Prix de base de l'article, avant une réduction en cours. */
export function basePriceCents(product: PricedProduct) {
  return product.activePromoId && product.compareAtCents ? product.compareAtCents : product.priceCents;
}

/**
 * Prix payé pour une unité de cette variante. Une réduction en cours sur
 * l'article vaut aussi pour ses variantes, au même pourcentage.
 */
export function variantUnitPrice(product: PricedProduct, variant: { priceCents: number }) {
  const percent = product.activePromoId ? (product.promoPercent ?? 0) : 0;
  if (percent > 0) {
    return { priceCents: discountedPriceCents(variant.priceCents, percent), compareAtCents: variant.priceCents };
  }
  return { priceCents: variant.priceCents, compareAtCents: null };
}

/** Variante encore valable après un changement des couleurs ou des tailles. */
export function keepsVariant(product: { colors: string[]; sizes: string[] }, row: VariantRow) {
  try {
    return checkVariants(product, [row]).length === 1;
  } catch {
    return false;
  }
}

export type VariantPlan = {
  /** Variantes à enregistrer (remplacent toutes les autres) ; null = inchangées. */
  rows: VariantRow[] | null;
  /** Article à variantes après la modification : stock et prix calculés. */
  derived: {
    quantity: number;
    priceCents?: number;
    compareAtCents?: number;
    /** Un prix de variante a changé pendant une réduction : elle s'arrête. */
    endPromo: boolean;
  } | null;
};

/**
 * Modification d'un article : variantes envoyées, ou variantes devenues
 * invalides parce que les couleurs ou les tailles ont changé.
 *
 * Avec variantes, le stock et le prix se règlent variante par variante :
 * un stock ou un prix global différent est refusé (ancienne application).
 */
export function planVariantUpdate(input: {
  /** Couleurs et tailles après la modification. */
  product: { colors: string[]; sizes: string[] };
  optionsChanged: boolean;
  stored: VariantRow[];
  variants?: VariantInput[];
  current: PricedProduct & { quantity: number };
  priceCents?: number;
  quantity?: number;
  /** Autre monnaie : les prix des variantes doivent être renvoyés avec. */
  currencyChanged?: boolean;
}): VariantPlan {
  const { current, stored } = input;
  const rows =
    input.variants !== undefined
      ? checkVariants(input.product, input.variants)
      : stored.length && input.optionsChanged
        ? stored.filter((row) => keepsVariant(input.product, row))
        : null;
  const after = rows ?? stored;
  if (!after.length) return { rows, derived: null };

  if (input.variants === undefined) {
    if (input.quantity !== undefined && input.quantity !== current.quantity) {
      throw new VariantInputError("Le stock se règle variante par variante", "VARIANT_STOCK", 409);
    }
    if (input.priceCents !== undefined && input.priceCents !== current.priceCents) {
      throw new VariantInputError("Le prix se règle variante par variante", "VARIANT_PRICE", 409);
    }
    if (input.currencyChanged) {
      throw new VariantInputError("Change la monnaie avec les prix des variantes", "VARIANT_PRICE", 409);
    }
  }

  const totals = variantTotals(after);
  const base = basePriceCents(current);
  const before = new Map(stored.map((row) => [row.variantKey, row.priceCents]));
  // Nouvelle variante : comparée au prix de base de l'article.
  const moved = after.some((row) => (before.get(row.variantKey) ?? base) !== row.priceCents);
  const previousMin = stored.length ? variantTotals(stored).priceCents : base;
  const promo = Boolean(current.activePromoId) && (current.promoPercent ?? 0) > 0;

  if (promo && !moved) {
    // Réduction gardée ; une variante retirée peut changer le « à partir de ».
    if (totals.priceCents === previousMin) return { rows, derived: { quantity: totals.quantity, endPromo: false } };
    return {
      rows,
      derived: {
        quantity: totals.quantity,
        priceCents: discountedPriceCents(totals.priceCents, current.promoPercent ?? 0),
        compareAtCents: totals.priceCents,
        endPromo: false,
      },
    };
  }
  return {
    rows,
    derived: { quantity: totals.quantity, priceCents: totals.priceCents, endPromo: promo && moved },
  };
}
