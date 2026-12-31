import { cartVariant, cartVariantKey } from "@/lib/cart-variant";
import { isOwnProduct, OWN_PRODUCT_MESSAGE } from "@/lib/own-product";
import { prisma, withDbRetry } from "@/lib/prisma";
import { productStock } from "@/lib/product-stock";
import { isShopOpen, TYPE_ACTIVE } from "@/lib/shop-open";
import { getSession } from "@/lib/session";
import { soldOrdersCount } from "@/lib/sold-orders";
import { NextResponse } from "next/server";
import { z } from "zod";
import { refuseWorkAccountPurchase } from "@/lib/work-account";
import { variantUnitPrice } from "@/lib/variants/variants";
import { isShopTeamMember } from "@/lib/shop-access";
import { TEAM_PRODUCT_MESSAGE } from "@/lib/own-product";
import {
  buyerNoteSchema,
  cleanBuyerNote,
  describeOptions,
  OptionInputError,
  optionIdsSchema,
  optionsKeyOf,
  pickOptions,
} from "@/lib/options/options";
import { OPTION_GROUPS_INCLUDE } from "@/lib/options/options.server";

type CartProduct = Awaited<ReturnType<typeof loadCart>>[number]["product"];

/** Article à variantes : stock de la variante de la ligne (0 si elle n'existe plus). */
function lineStock(product: CartProduct, variantKey: string) {
  if (!product.variants.length) return productStock(product);
  if (product.status !== "ACTIVE") return 0;
  return Math.max(0, product.variants.find((row) => row.variantKey === variantKey)?.quantity ?? 0);
}

const addSchema = z.object({
  productId: z.string().min(1),
  quantity: z.preprocess(
    (value) => (value === null || value === "" ? undefined : value),
    z.number().int().min(1).max(100_000).optional(),
  ),
  increment: z.boolean().optional(),
  optionColor: z.string().max(40).optional().nullable(),
  optionSize: z.string().max(20).optional().nullable(),
  /** Options choisies (accompagnements, suppléments) : une ligne par combinaison. */
  optionIds: optionIdsSchema.optional().nullable(),
  /** Instructions pour la boutique ; absent = inchangé. */
  buyerNote: buyerNoteSchema,
});

function publicCartItems(items: Awaited<ReturnType<typeof loadCart>>, userId: string) {
  return items.map((item) => {
    const { _count, shop, variants, activePromoId, optionGroups, ...product } = item.product;
    const { ownerUserId, ...publicShop } = shop;
    // Article à variantes : prix et stock de la variante choisie.
    const variant = variants.find((row) => row.variantKey === item.variantKey);
    const price = variant ? variantUnitPrice({ ...product, activePromoId }, variant) : null;
    const stock = variants.length ? Math.max(0, variant?.quantity ?? 0) : Math.max(0, product.quantity);
    // Options : supplément compris dans le prix unitaire de la ligne.
    const chosen = describeOptions(optionGroups, item.optionIds);
    const unitCents = (price?.priceCents ?? product.priceCents) + chosen.optionsCents;
    const compareAt = price ? price.compareAtCents : product.compareAtCents;
    return {
      ...item,
      /** Son propre article : à retirer, le paiement le refuse. */
      own: isOwnProduct(ownerUserId, userId),
      options: chosen.picked,
      /** Option disparue, épuisée ou manquante : le paiement refusera la ligne. */
      optionsProblem: chosen.problem,
      product: {
        ...product,
        priceCents: unitCents,
        compareAtCents: compareAt != null && chosen.optionsCents ? compareAt + chosen.optionsCents : compareAt,
        shop: publicShop,
        soldCount: _count.orders,
        quantity: stock,
        stockRemaining: stock,
      },
    };
  });
}

function cartTotals(
  items: { quantity: number; product: { priceCents: number } }[],
) {
  const totalCents = items.reduce(
    (sum, item) => sum + item.product.priceCents * Math.max(1, item.quantity),
    0,
  );
  const pieces = items.reduce(
    (sum, item) => sum + Math.max(1, item.quantity),
    0,
  );
  // `paySingle` : ce serveur sait payer une partie du panier (`cartItemIds`).
  return { totalCents, count: items.length, pieces, paySingle: true };
}

async function loadCart(userId: string) {
  return withDbRetry(() =>
    prisma.cartItem.findMany({
      where: { userId },
      include: {
        product: {
          select: {
            id: true,
            title: true,
            priceCents: true,
            compareAtCents: true,
            promoPercent: true,
            promoTier: true,
            currency: true,
            images: true,
            status: true,
            quantity: true,
            location: true,
            activePromoId: true,
            variants: { select: { variantKey: true, priceCents: true, quantity: true } },
            optionGroups: OPTION_GROUPS_INCLUDE,
            _count: { select: { orders: soldOrdersCount } },
            shop: { select: { id: true, name: true, slug: true, ownerUserId: true } },
          },
        },
      },
      orderBy: { createdAt: "desc" },
    }),
  );
}

async function syncCartToStock(userId: string) {
  const items = await loadCart(userId);
  const left = new Map<string, number>();
  const removeIds: string[] = [];
  const clamps: { id: string; quantity: number }[] = [];
  // Les lignes les plus anciennes gardent leur quantité en premier.
  for (const item of [...items].reverse()) {
    // Article à variantes : chaque variante a son propre stock.
    const slot = item.product.variants.length ? `${item.productId}|${item.variantKey}` : item.productId;
    const stock = left.get(slot) ?? lineStock(item.product, item.variantKey);
    if (stock <= 0) {
      removeIds.push(item.id);
      continue;
    }
    if (item.quantity > stock) clamps.push({ id: item.id, quantity: stock });
    left.set(slot, stock - Math.min(stock, item.quantity));
  }
  if (removeIds.length) {
    await withDbRetry(() =>
      prisma.cartItem.deleteMany({ where: { id: { in: removeIds } } }),
    );
  }
  for (const { id, quantity } of clamps) {
    await withDbRetry(() =>
      prisma.cartItem.update({ where: { id }, data: { quantity } }),
    );
  }
  if (removeIds.length || clamps.length) return loadCart(userId);
  return items;
}

export async function GET() {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: "Non authentifié" }, { status: 401 });
  }

  try {
    const items = await syncCartToStock(session.user.id);
    const visible = publicCartItems(items, session.user.id);
    return NextResponse.json({ items: visible, ...cartTotals(visible) });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Erreur panier";
    console.error("[api/cart GET]", message);
    return NextResponse.json(
      { error: message, items: [], totalCents: 0, count: 0 },
      { status: 500 },
    );
  }
}

export async function POST(req: Request) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: "Non authentifié" }, { status: 401 });
  }
  const refused = await refuseWorkAccountPurchase(session.user.id);
  if (refused) return refused;

  try {
    const {
      productId,
      quantity: nextQty,
      increment,
      optionColor,
      optionSize,
      optionIds,
      buyerNote,
    } = addSchema.parse(await req.json());

    const product = await withDbRetry(() =>
      prisma.product.findUnique({
        where: { id: productId },
        include: {
          shop: { select: { isActive: true, ownerUserId: true, businessType: TYPE_ACTIVE } },
          variants: { select: { variantKey: true, quantity: true } },
          optionGroups: OPTION_GROUPS_INCLUDE,
        },
      }),
    );
    if (!product || product.status !== "ACTIVE" || !isShopOpen(product.shop)) {
      return NextResponse.json(
        { error: "Produit indisponible" },
        { status: 400 },
      );
    }
    if (isOwnProduct(product.shop.ownerUserId, session.user.id)) {
      return NextResponse.json(
        { error: OWN_PRODUCT_MESSAGE, code: "OWN_PRODUCT" },
        { status: 400 },
      );
    }
    // Équipier : même refus que pour sa propre boutique (même code pour l'app).
    if (await isShopTeamMember(prisma, product.shopId, session.user.id)) {
      return NextResponse.json(
        { error: TEAM_PRODUCT_MESSAGE, code: "OWN_PRODUCT" },
        { status: 400 },
      );
    }
    let stock = productStock(product);
    if (stock <= 0) {
      return NextResponse.json(
        { error: "Produit en rupture de stock" },
        { status: 400 },
      );
    }

    const variant = cartVariant(product, optionColor, optionSize);
    // Article à variantes : une variante existante, avec son propre stock.
    if (product.variants.length) {
      const key = cartVariantKey(variant);
      const row = key ? product.variants.find((entry) => entry.variantKey === key) : undefined;
      if (!row) {
        return NextResponse.json(
          { error: "Choisis une couleur et une taille", code: "VARIANT_REQUIRED" },
          { status: 400 },
        );
      }
      if (row.quantity <= 0) {
        return NextResponse.json(
          { error: "Cette variante est en rupture de stock", code: "VARIANT_SOLD_OUT" },
          { status: 400 },
        );
      }
      stock = Math.min(stock, row.quantity);
    }
    const lines = await withDbRetry(() =>
      prisma.cartItem.findMany({
        where: { userId: session.user.id, productId },
        orderBy: { createdAt: "asc" },
      }),
    );
    const variantKey = cartVariantKey(variant);
    // Options : vérifiées tout de suite (choix manquant, épuisé, en trop).
    const picked = pickOptions(product.optionGroups, optionIds).picked.map((option) => option.optionId);
    const optionsKey = optionsKeyOf(picked);
    // Sans variante ni option envoyée (ancienne app) : la ligne sans rien, sinon la première.
    const existing =
      lines.find((line) => line.variantKey === variantKey && line.optionsKey === optionsKey) ??
      (variant || optionsKey || product.optionGroups.length ? undefined : lines[0]);
    // Même stock : les lignes de la même variante (ou du même article), options à part.
    const otherLines = lines
      .filter((line) => line.id !== existing?.id && (!product.variants.length || line.variantKey === variantKey))
      .reduce((sum, line) => sum + line.quantity, 0);

    const addQty = typeof nextQty === "number" ? nextQty : 1;
    const quantity = increment
      ? (existing?.quantity ?? 0) + addQty
      : typeof nextQty === "number"
        ? nextQty
        : (existing?.quantity ?? 0) + 1;

    if (quantity + otherLines > stock) {
      return NextResponse.json(
        { error: `Stock max : ${stock}` },
        { status: 400 },
      );
    }

    await withDbRetry(() =>
      prisma.cartItem.upsert({
        where: {
          userId_productId_variantKey_optionsKey: {
            userId: session.user.id,
            productId,
            variantKey: existing?.variantKey ?? variantKey,
            optionsKey: existing?.optionsKey ?? optionsKey,
          },
        },
        create: {
          userId: session.user.id,
          productId,
          quantity,
          variantKey,
          ...variant,
          optionIds: [...new Set(picked)].sort(),
          optionsKey,
          buyerNote: cleanBuyerNote(buyerNote),
        },
        update: { quantity, ...(buyerNote !== undefined ? { buyerNote: cleanBuyerNote(buyerNote) } : {}) },
      }),
    );

    const items = await syncCartToStock(session.user.id);
    const visible = publicCartItems(items, session.user.id);
    return NextResponse.json(
      { items: visible, ...cartTotals(visible) },
      { status: existing ? 200 : 201 },
    );
  } catch (error) {
    if (error instanceof OptionInputError) {
      return NextResponse.json({ error: error.message, code: error.code }, { status: error.status });
    }
    const message =
      error instanceof Error ? error.message : "Impossible d'ajouter";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}

export async function DELETE(req: Request) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: "Non authentifié" }, { status: 401 });
  }

  try {
    const { searchParams } = new URL(req.url);
    const productId = searchParams.get("productId");
    const clearAll = searchParams.get("all") === "1";
    /** Une seule ligne (mêmes article et variante, autres options). */
    const lineId = searchParams.get("id");

    if (lineId) {
      await withDbRetry(() =>
        prisma.cartItem.deleteMany({ where: { id: lineId, userId: session.user.id } }),
      );
    } else if (clearAll) {
      await withDbRetry(() =>
        prisma.cartItem.deleteMany({ where: { userId: session.user.id } }),
      );
    } else if (productId) {
      // `variant` absent : toutes les lignes du produit (ancienne application).
      const variantKey = searchParams.get("variant");
      await withDbRetry(() =>
        prisma.cartItem.deleteMany({
          where: {
            userId: session.user.id,
            productId,
            ...(variantKey === null ? {} : { variantKey }),
          },
        }),
      );
    } else {
      return NextResponse.json(
        { error: "productId ou all=1 requis" },
        { status: 400 },
      );
    }

    const items = await syncCartToStock(session.user.id);
    const visible = publicCartItems(items, session.user.id);
    return NextResponse.json({ items: visible, ...cartTotals(visible) });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Suppression impossible";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
