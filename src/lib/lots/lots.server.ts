/**
 * Lots et péremption (phase 6) : écritures en base.
 *
 * Le stock vendable reste `Product.quantity` (et `ProductVariant.quantity`),
 * comme avant : les lots disent d'où viennent ces unités. Toute entrée,
 * correction, vente, remise ou péremption d'un lot change ce stock du même
 * nombre et laisse une ligne dans `stock_movement` : jamais de changement
 * silencieux. Les unités qui ne sont dans aucun lot (stock d'avant le suivi,
 * précommande libérée) se vendent après les lots.
 */
import type { Prisma, PrismaClient } from "@/generated/prisma/client";
import { createAppNotice } from "@/lib/app-notice";
import { roleCan } from "@/lib/business/roles";
import { prisma } from "@/lib/prisma";
import { variantKey } from "@/lib/shipdeal-preorder/variant";
import {
  dateLabel,
  dateOfKey,
  dayKey,
  fefoOrder,
  isExpired,
  LotInputError,
  NEAR_EXPIRY_DAYS,
  planLotPicks,
  todayKey,
  type LotInput,
  type LotUpdate,
} from "./lots";

type Tx = Prisma.TransactionClient;
type Db = PrismaClient | Tx;

type LockedLot = {
  id: string;
  productId: string;
  shopId: string;
  variantKey: string;
  optionColor: string | null;
  optionSize: string | null;
  lotNumber: string;
  expiresOn: Date | null;
  quantity: number;
  createdAt: Date;
};

/** Lots d'une commande (numéro, péremption, unités), pour les écrans de commande. */
export const ORDER_LOTS = {
  select: { lotNumber: true, expiresOn: true, quantity: true },
  orderBy: { createdAt: "asc" },
} as const satisfies Prisma.Order$lotsArgs;

/** Lien des notifications et des écrans de lots (app et site). */
export const lotsHref = (productId: string) => `/shops/lots?productId=${encodeURIComponent(productId)}`;

type Movement = {
  shopId: string;
  productId: string;
  variantKey: string;
  optionColor?: string | null;
  optionSize?: string | null;
  kind: "LOT_RECEIPT" | "LOT_ADJUSTMENT" | "LOT_SALE" | "LOT_RETURN" | "LOT_EXPIRED";
  quantity: number;
  lotId?: string | null;
  orderId?: string | null;
  actorUserId?: string | null;
  note?: string | null;
};

function record(tx: Tx, movement: Movement) {
  return tx.stockMovement.create({
    data: {
      shopId: movement.shopId,
      productId: movement.productId,
      variantKey: movement.variantKey,
      optionColor: movement.optionColor ?? null,
      optionSize: movement.optionSize ?? null,
      kind: movement.kind,
      pool: "FREE",
      quantity: movement.quantity,
      lotId: movement.lotId ?? null,
      orderId: movement.orderId ?? null,
      actorUserId: movement.actorUserId ?? null,
      note: movement.note ?? null,
    },
  });
}

/**
 * Change le stock vendable (variante puis article) de `delta`, sans jamais
 * descendre sous zéro, et règle le statut : épuisé à 0, de nouveau en vente
 * quand des unités reviennent (un brouillon ou un article archivé ne bouge pas).
 */
async function shiftStock(tx: Tx, productId: string, key: string, delta: number) {
  if (!delta) return;
  if (key) {
    await tx.$executeRaw`UPDATE "product_variant" SET "quantity" = GREATEST(0, "quantity" + ${delta}::int)
      WHERE "productId" = ${productId} AND "variantKey" = ${key}`;
  }
  await tx.$executeRaw`UPDATE "product" SET "quantity" = GREATEST(0, "quantity" + ${delta}::int), "updatedAt" = now()
    WHERE "id" = ${productId}`;
  if (delta < 0) {
    await tx.product.updateMany({ where: { id: productId, status: "ACTIVE", quantity: { lte: 0 } }, data: { status: "SOLD" } });
  } else {
    await tx.product.updateMany({ where: { id: productId, status: "SOLD", quantity: { gt: 0 } }, data: { status: "ACTIVE" } });
  }
}

/** Lots d'un article verrouillés pour la transaction (une variante, ou tous). */
function lockLots(tx: Tx, productId: string, key?: string) {
  return key === undefined
    ? tx.$queryRaw<LockedLot[]>`SELECT "id", "productId", "shopId", "variantKey", "optionColor", "optionSize", "lotNumber", "expiresOn", "quantity", "createdAt"
        FROM "product_lot" WHERE "productId" = ${productId} ORDER BY "createdAt" FOR UPDATE`
    : tx.$queryRaw<LockedLot[]>`SELECT "id", "productId", "shopId", "variantKey", "optionColor", "optionSize", "lotNumber", "expiresOn", "quantity", "createdAt"
        FROM "product_lot" WHERE "productId" = ${productId} AND "variantKey" = ${key} ORDER BY "createdAt" FOR UPDATE`;
}

/**
 * Retire de la vente les unités des lots périmés de l'article. Appelé avant
 * chaque vente d'un article suivi par lot et par la tâche périodique : aucun
 * acheteur ne paie une unité périmée, même si la tâche n'est pas passée.
 */
export async function expireDueLots(tx: Tx, productId: string, today = todayKey(), actorUserId: string | null = null) {
  const lots = await lockLots(tx, productId);
  const due = lots.filter((lot) => lot.quantity > 0 && isExpired(lot.expiresOn, today));
  for (const lot of due) {
    await tx.productLot.update({
      where: { id: lot.id },
      data: { quantity: 0, expiredQuantity: { increment: lot.quantity }, expiredAt: new Date() },
    });
    await shiftStock(tx, productId, lot.variantKey, -lot.quantity);
    await record(tx, {
      ...lot,
      kind: "LOT_EXPIRED",
      quantity: -lot.quantity,
      lotId: lot.id,
      actorUserId,
      note: `Péremption du lot ${lot.lotNumber} (${dateLabel(lot.expiresOn)})`,
    });
  }
  return due;
}

/**
 * Vente : prend les unités dans les lots valables, celui qui expire en premier
 * d'abord, et les note sur la commande. Le stock de l'article est déjà
 * décrémenté (takeStock) ; seules les quantités des lots changent ici.
 */
export async function takeFromLots(
  tx: Tx,
  input: {
    productId: string;
    orderId: string;
    optionColor?: string | null;
    optionSize?: string | null;
    quantity: number;
    actorUserId?: string | null;
  },
  today = todayKey(),
) {
  const key = variantKey(input.optionColor, input.optionSize);
  const lots = await lockLots(tx, input.productId, key);
  const { picks, missing } = planLotPicks(lots, input.quantity, today);
  for (const { lot, quantity } of picks) {
    await tx.productLot.update({ where: { id: lot.id }, data: { quantity: { decrement: quantity } } });
    await tx.orderLot.create({
      data: { orderId: input.orderId, lotId: lot.id, lotNumber: lot.lotNumber, expiresOn: lot.expiresOn, quantity },
    });
    await record(tx, {
      ...lot,
      kind: "LOT_SALE",
      quantity: -quantity,
      lotId: lot.id,
      orderId: input.orderId,
      actorUserId: input.actorUserId,
    });
  }
  return { picks: picks.map(({ lot, quantity }) => ({ lotId: lot.id, lotNumber: lot.lotNumber, quantity })), missing };
}

/**
 * Remboursement ou annulation : `restock` vient de remettre les unités de la
 * commande en vente. Celles d'un lot encore valable y retournent ; celles d'un
 * lot périmé depuis la vente ressortent aussitôt du stock (jamais revendues).
 */
export async function returnOrderLots(
  tx: Tx,
  order: { id: string; productId: string; shopId: string },
  actorUserId: string | null = null,
  today = todayKey(),
) {
  const rows = await tx.orderLot.findMany({ where: { orderId: order.id, returnedAt: null } });
  if (!rows.length) return { returned: 0, expired: 0 };
  const lots = new Map((await lockLots(tx, order.productId)).map((lot) => [lot.id, lot]));
  let returned = 0;
  let expired = 0;
  for (const row of rows) {
    const lot = row.lotId ? lots.get(row.lotId) : undefined;
    const key = lot?.variantKey ?? "";
    if (lot && !isExpired(lot.expiresOn, today)) {
      await tx.productLot.update({ where: { id: lot.id }, data: { quantity: { increment: row.quantity } } });
      await record(tx, { ...lot, kind: "LOT_RETURN", quantity: row.quantity, lotId: lot.id, orderId: order.id, actorUserId });
      returned += row.quantity;
    } else {
      if (lot) await tx.productLot.update({ where: { id: lot.id }, data: { expiredQuantity: { increment: row.quantity } } });
      await shiftStock(tx, order.productId, key, -row.quantity);
      await record(tx, {
        shopId: order.shopId,
        productId: order.productId,
        variantKey: key,
        optionColor: lot?.optionColor,
        optionSize: lot?.optionSize,
        kind: "LOT_EXPIRED",
        quantity: -row.quantity,
        lotId: lot?.id ?? null,
        orderId: order.id,
        actorUserId,
        note: `Retour du lot ${row.lotNumber} après sa péremption : retiré de la vente`,
      });
      expired += row.quantity;
    }
    await tx.orderLot.update({ where: { id: row.id }, data: { returnedAt: new Date() } });
  }
  return { returned, expired };
}

type LotProduct = {
  id: string;
  shopId: string;
  lotTracking: boolean;
  quantity: number;
  colors: string[];
  sizes: string[];
};

/** Variante visée par un lot (ou "" pour un article simple), refusée si elle n'existe pas. */
async function lotVariant(tx: Tx, product: LotProduct, color?: string | null, size?: string | null) {
  const variants = await tx.productVariant.findMany({
    where: { productId: product.id },
    select: { variantKey: true, optionColor: true, optionSize: true, quantity: true },
  });
  if (!variants.length) return { key: "", optionColor: null, optionSize: null, stock: product.quantity };
  const key = variantKey(color, size);
  const row = variants.find((variant) => variant.variantKey === key);
  if (!key || !row) {
    throw new LotInputError("Choisis la variante (couleur, taille) de ce lot", "LOT_VARIANT_REQUIRED");
  }
  return { key, optionColor: row.optionColor, optionSize: row.optionSize, stock: row.quantity };
}

/** Unités en vente qui ne sont dans aucun lot valable (variante ou article). */
function untracked(stock: number, lots: readonly LockedLot[], today: string) {
  const inLots = lots.filter((lot) => !isExpired(lot.expiresOn, today)).reduce((sum, lot) => sum + lot.quantity, 0);
  return Math.max(0, stock - inLots);
}

/**
 * Active ou coupe le suivi par lot ; le stock ne change pas (unités sans lot).
 * À la reprise, un lot ne garde pas plus d'unités que le stock réel (changé à
 * la main pendant la coupure) : ceux qui expirent le plus tard sont réduits.
 */
export async function setLotTracking(tx: Tx, productId: string, enabled: boolean, actorUserId: string | null = null, today = todayKey()) {
  const product = await tx.product.update({
    where: { id: productId },
    data: { lotTracking: enabled },
    select: { quantity: true },
  });
  if (!enabled) return;
  await expireDueLots(tx, productId, today, actorUserId);
  const lots = (await lockLots(tx, productId)).filter((lot) => lot.quantity > 0 && !isExpired(lot.expiresOn, today));
  if (!lots.length) return;
  const variants = await tx.productVariant.findMany({ where: { productId }, select: { variantKey: true, quantity: true } });
  const stockOf = new Map(variants.map((row) => [row.variantKey, row.quantity]));
  for (const key of new Set(lots.map((lot) => lot.variantKey))) {
    const stock = variants.length ? (stockOf.get(key) ?? 0) : product.quantity;
    let extra = lots.filter((lot) => lot.variantKey === key).reduce((sum, lot) => sum + lot.quantity, 0) - stock;
    for (const lot of fefoOrder(lots.filter((row) => row.variantKey === key)).reverse()) {
      if (extra <= 0) break;
      const cut = Math.min(lot.quantity, extra);
      extra -= cut;
      await tx.productLot.update({ where: { id: lot.id }, data: { quantity: lot.quantity - cut } });
      await record(tx, {
        ...lot,
        kind: "LOT_ADJUSTMENT",
        quantity: 0,
        lotId: lot.id,
        actorUserId,
        note: `Lot ${lot.lotNumber} : ${lot.quantity} → ${lot.quantity - cut} (stock changé sans les lots)`,
      });
    }
  }
}

/** Nouveau lot : une arrivée (le stock monte) ou un stock existant rangé. */
export async function addLot(tx: Tx, product: LotProduct, input: LotInput, actorUserId: string, today = todayKey()) {
  if (!product.lotTracking) {
    throw new LotInputError("Active d'abord le suivi par lot de cet article", "LOT_TRACKING_OFF", 409);
  }
  if (input.quantity < 1) throw new LotInputError("Un lot compte au moins une unité");
  if (input.expiresOn && isExpired(input.expiresOn, today)) {
    throw new LotInputError("Ce lot est déjà périmé : il ne peut pas être mis en vente", "LOT_EXPIRED");
  }
  const variant = await lotVariant(tx, product, input.optionColor, input.optionSize);
  const lots = await lockLots(tx, product.id, variant.key);
  const number = input.lotNumber.trim();
  if (lots.some((lot) => lot.lotNumber.toLowerCase() === number.toLowerCase())) {
    throw new LotInputError("Ce numéro de lot existe déjà : corrige plutôt sa quantité", "LOT_EXISTS", 409);
  }
  if (input.source === "UNTRACKED") {
    const free = untracked(variant.stock, lots, today);
    if (input.quantity > free) {
      throw new LotInputError(
        free > 0 ? `Seulement ${free} unité(s) en stock sans lot` : "Aucune unité en stock sans lot : choisis « Nouvelle arrivée »",
        "LOT_UNTRACKED_TOO_MANY",
        409,
      );
    }
  }
  const lot = await tx.productLot.create({
    data: {
      productId: product.id,
      shopId: product.shopId,
      variantKey: variant.key,
      optionColor: variant.optionColor,
      optionSize: variant.optionSize,
      lotNumber: number,
      expiresOn: input.expiresOn ? dateOfKey(input.expiresOn) : null,
      quantity: input.quantity,
      initialQuantity: input.quantity,
      note: input.note?.trim() || null,
      createdById: actorUserId,
    },
  });
  const arrival = input.source !== "UNTRACKED";
  if (arrival) await shiftStock(tx, product.id, variant.key, input.quantity);
  await record(tx, {
    ...lot,
    kind: "LOT_RECEIPT",
    quantity: arrival ? input.quantity : 0,
    lotId: lot.id,
    actorUserId,
    note: arrival
      ? input.note?.trim() || `Arrivée du lot ${number}`
      : `${input.quantity} unité(s) déjà en stock rangée(s) dans le lot ${number}`,
  });
  return lot;
}

/** Inventaire, casse, rappel : nouvelle quantité ; corrections tant que rien n'est vendu. */
export async function updateLot(tx: Tx, lotId: string, change: LotUpdate, actorUserId: string, today = todayKey()) {
  const [found] = await tx.$queryRaw<LockedLot[]>`SELECT "id", "productId", "shopId", "variantKey", "optionColor", "optionSize", "lotNumber", "expiresOn", "quantity", "createdAt"
    FROM "product_lot" WHERE "id" = ${lotId} FOR UPDATE`;
  if (!found) throw new LotInputError("Lot introuvable", "LOT_NOT_FOUND", 404);
  const lot = found;
  const corrects = change.lotNumber !== undefined || change.expiresOn !== undefined;
  if (corrects) {
    const sold = await tx.orderLot.count({ where: { lotId } });
    const nextNumber = change.lotNumber?.trim() ?? lot.lotNumber;
    const nextExpiry = change.expiresOn === undefined ? dayKey(lot.expiresOn) : change.expiresOn;
    const changed = nextNumber !== lot.lotNumber || nextExpiry !== dayKey(lot.expiresOn);
    if (changed && sold) {
      throw new LotInputError(
        "Des unités de ce lot sont déjà vendues : son numéro et sa date ne changent plus (crée un nouveau lot)",
        "LOT_SOLD",
        409,
      );
    }
    if (nextNumber.toLowerCase() !== lot.lotNumber.toLowerCase()) {
      const twin = await tx.productLot.findFirst({
        where: { productId: lot.productId, variantKey: lot.variantKey, lotNumber: { equals: nextNumber, mode: "insensitive" }, id: { not: lot.id } },
        select: { id: true },
      });
      if (twin) throw new LotInputError("Ce numéro de lot existe déjà", "LOT_EXISTS", 409);
    }
    if (changed) {
      await tx.productLot.update({
        where: { id: lot.id },
        data: { lotNumber: nextNumber, expiresOn: nextExpiry ? dateOfKey(nextExpiry) : null, nearExpiryNotifiedAt: null },
      });
      lot.lotNumber = nextNumber;
      lot.expiresOn = nextExpiry ? dateOfKey(nextExpiry) : null;
    }
  }
  if (change.quantity !== undefined && change.quantity !== lot.quantity) {
    if (isExpired(lot.expiresOn, today)) {
      throw new LotInputError("Ce lot est périmé : il ne se vend plus", "LOT_EXPIRED", 409);
    }
    const delta = change.quantity - lot.quantity;
    await tx.productLot.update({ where: { id: lot.id }, data: { quantity: change.quantity } });
    await shiftStock(tx, lot.productId, lot.variantKey, delta);
    await record(tx, {
      ...lot,
      kind: "LOT_ADJUSTMENT",
      quantity: delta,
      lotId: lot.id,
      actorUserId,
      note: change.note?.trim() || `Lot ${lot.lotNumber} : ${lot.quantity} → ${change.quantity}`,
    });
  }
  // Date corrigée dans le passé : le lot sort de la vente tout de suite.
  await expireDueLots(tx, lot.productId, today, actorUserId);
  return tx.productLot.findUniqueOrThrow({ where: { id: lot.id } });
}

/** Lots d'un article pour l'écran vendeur : ordre de vente, ventes, stock sans lot. */
export async function lotsView(db: Db, productId: string, today = todayKey()) {
  const [product, lots, variants] = await Promise.all([
    db.product.findUnique({
      where: { id: productId },
      select: { id: true, title: true, shopId: true, quantity: true, lotTracking: true, currency: true },
    }),
    db.productLot.findMany({
      where: { productId },
      include: { orders: { select: { quantity: true, returnedAt: true } } },
    }),
    db.productVariant.findMany({
      where: { productId },
      select: { variantKey: true, optionColor: true, optionSize: true, quantity: true },
    }),
  ]);
  if (!product) return null;
  const valid = (key: string) =>
    lots
      .filter((lot) => lot.variantKey === key && !isExpired(lot.expiresOn, today))
      .reduce((sum, lot) => sum + lot.quantity, 0);
  const slots = variants.length
    ? variants.map((variant) => ({ ...variant, stock: variant.quantity }))
    : [{ variantKey: "", optionColor: null, optionSize: null, stock: product.quantity }];
  return {
    product,
    today,
    nearExpiryDays: NEAR_EXPIRY_DAYS,
    /** Par variante (ou l'article) : stock en vente et unités sans lot. */
    stock: slots.map((slot) => ({
      variantKey: slot.variantKey,
      optionColor: slot.optionColor,
      optionSize: slot.optionSize,
      quantity: slot.stock,
      untracked: Math.max(0, slot.stock - valid(slot.variantKey)),
    })),
    lots: fefoOrder(lots).map(({ orders, ...lot }) => ({
      id: lot.id,
      variantKey: lot.variantKey,
      optionColor: lot.optionColor,
      optionSize: lot.optionSize,
      lotNumber: lot.lotNumber,
      expiresOn: dayKey(lot.expiresOn),
      quantity: lot.quantity,
      initialQuantity: lot.initialQuantity,
      expiredQuantity: lot.expiredQuantity,
      soldQuantity: orders.filter((row) => !row.returnedAt).reduce((sum, row) => sum + row.quantity, 0),
      expired: isExpired(lot.expiresOn, today),
      note: lot.note,
      createdAt: lot.createdAt,
    })),
  };
}

/**
 * Fiche acheteur : date de péremption du prochain lot vendu, par variante
 * (« » pour un article simple). Absente : pas de lot daté en stock.
 */
export async function nextExpiries(db: Db, productId: string, today = todayKey()) {
  const lots = await db.productLot.findMany({
    where: { productId, quantity: { gt: 0 } },
    select: { id: true, variantKey: true, expiresOn: true, quantity: true, createdAt: true },
  });
  const out: Record<string, string> = {};
  for (const lot of fefoOrder(lots.filter((row) => !isExpired(row.expiresOn, today)))) {
    const key = dayKey(lot.expiresOn);
    if (key && !(lot.variantKey in out)) out[lot.variantKey] = key;
  }
  return out;
}

/** Qui gère le stock d'une boutique : propriétaire et équipiers « stock ». */
async function stockKeepers(shopId: string) {
  const shop = await prisma.shop.findUnique({
    where: { id: shopId },
    select: { ownerUserId: true, team: { where: { status: "ACTIVE" }, select: { userId: true, role: true } } },
  });
  if (!shop) return [];
  const ids = new Set<string>();
  if (shop.ownerUserId) ids.add(shop.ownerUserId);
  for (const member of shop.team) if (roleCan(member.role, "stock.write")) ids.add(member.userId);
  return [...ids];
}

async function tell(shopId: string, notice: { title: string; body: string; href: string; dedupeKey: string }) {
  for (const userId of await stockKeepers(shopId)) {
    await createAppNotice({ userId, ...notice, eventType: "PRODUCT_LOT", dedupeKey: `${notice.dedupeKey}:${userId}` }).catch(
      () => undefined,
    );
  }
}

/**
 * Tâche périodique : retire les lots périmés de la vente et prévient la
 * boutique, une fois, quand un lot entre dans ses 30 derniers jours.
 */
export async function runLotJob(now = new Date(), limit = 200) {
  const today = todayKey(now);
  const due = await prisma.productLot.findMany({
    where: { quantity: { gt: 0 }, expiresOn: { lt: dateOfKey(today) }, product: { lotTracking: true } },
    select: { productId: true },
    distinct: ["productId"],
    take: limit,
  });
  let expired = 0;
  for (const { productId } of due) {
    const lots = await prisma.$transaction((tx) => expireDueLots(tx, productId, today), { timeout: 30_000 });
    for (const lot of lots) {
      expired += 1;
      const product = await prisma.product.findUnique({ where: { id: productId }, select: { title: true } });
      await tell(lot.shopId, {
        title: `Lot périmé retiré de la vente`,
        body: `« ${product?.title ?? "Article"} » : lot ${lot.lotNumber}, ${lot.quantity} unité(s) périmée(s) le ${dateLabel(lot.expiresOn)}.`,
        href: lotsHref(productId),
        dedupeKey: `lot-expired:${lot.id}`,
      });
    }
  }

  const horizon = new Date(dateOfKey(today).getTime() + NEAR_EXPIRY_DAYS * 86_400_000);
  const soon = await prisma.productLot.findMany({
    where: {
      quantity: { gt: 0 },
      nearExpiryNotifiedAt: null,
      expiresOn: { gte: dateOfKey(today), lte: horizon },
      product: { lotTracking: true, status: { in: ["ACTIVE", "SOLD"] } },
    },
    include: { product: { select: { title: true } } },
    take: limit,
  });
  for (const lot of soon) {
    const claimed = await prisma.productLot.updateMany({
      where: { id: lot.id, nearExpiryNotifiedAt: null },
      data: { nearExpiryNotifiedAt: now },
    });
    if (!claimed.count) continue;
    await tell(lot.shopId, {
      title: `Lot bientôt périmé`,
      body: `« ${lot.product.title} » : lot ${lot.lotNumber}, ${lot.quantity} unité(s) à vendre au plus tard le ${dateLabel(lot.expiresOn)}.`,
      href: lotsHref(lot.productId),
      dedupeKey: `lot-soon:${lot.id}`,
    });
  }
  return { expired, soon: soon.length };
}
