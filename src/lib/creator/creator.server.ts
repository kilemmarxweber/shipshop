/**
 * ShopCreator côté serveur : ouvertures de liens, attribution au paiement,
 * produits à promouvoir, gains, et accord des boutiques pour les lives.
 * Règles : src/lib/creator/creator.ts.
 */
import { createAppNotice } from "@/lib/app-notice";
import type { Prisma } from "@/generated/prisma/client";
import {
  ATTRIBUTION_MS,
  CreatorError,
  creatorCodeOf,
  creatorGainCents,
  PROMOTER_RETRY_MS,
  VISIT_DEDUPE_MS,
  visitOpenedAt,
  type VisitBody,
} from "@/lib/creator/creator";
import { parseCurrency } from "@/lib/money";
import { prisma, withDbRetry } from "@/lib/prisma";
import { OPEN_SHOP } from "@/lib/shop-open";

type Db = Prisma.TransactionClient | typeof prisma;

/** Boutique visible et en vente (même règle que les listes publiques). */
const SELLING_SHOP = { ...OPEN_SHOP, suspendedAt: null, isOccasionStall: false } satisfies Prisma.ShopWhereInput;

/** Propriétaire ou équipier actif : il ne touche pas de commission sur sa boutique. */
async function isInsider(db: Db, shop: { id: string; ownerUserId: string | null }, userId: string) {
  if (shop.ownerUserId === userId) return true;
  const member = await db.shopMember.findFirst({ where: { shopId: shop.id, userId, status: "ACTIVE" }, select: { id: true } });
  return Boolean(member);
}

export async function isAcceptedPromoter(db: Db, shopId: string, userId: string) {
  const row = await db.shopPromoter.findUnique({
    where: { shopId_userId: { shopId, userId } },
    select: { status: true },
  });
  return row?.status === "ACCEPTED";
}

/**
 * Ouverture d'un lien de promoteur (`code`) ou d'un produit dans son live
 * (`liveId`) par un acheteur connecté. Refus 422 : l'app oublie l'ouverture.
 */
export async function recordVisit(db: Db, buyerId: string, body: VisitBody, now = new Date()) {
  const product = await db.product.findUnique({
    where: { id: body.productId },
    select: { id: true, shopId: true, creatorCommissionBps: true, shop: { select: { id: true, ownerUserId: true } } },
  });
  if (!product) throw new CreatorError("Produit introuvable", 422, "PRODUCT_UNKNOWN");
  if (product.creatorCommissionBps <= 0) {
    throw new CreatorError("Ce produit ne donne pas de commission", 422, "NO_COMMISSION");
  }
  let promoterId: string;
  let liveId: string | null = null;
  if (body.code) {
    const promoter = await db.user.findUnique({ where: { id: body.code }, select: { id: true } });
    if (!promoter || !creatorCodeOf(promoter.id)) throw new CreatorError("Code de promoteur inconnu", 422, "UNKNOWN_CODE");
    promoterId = promoter.id;
  } else {
    const live = await db.creatorLive.findUnique({
      where: { id: body.liveId! },
      select: { id: true, userId: true, creatorPromo: true, product: { select: { shopId: true } } },
    });
    if (!live || !live.creatorPromo) throw new CreatorError("Ce live n'est pas celui d'un promoteur", 422, "NOT_PROMOTER_LIVE");
    if (live.product?.shopId !== product.shopId) {
      throw new CreatorError("Ce produit n'est pas dans la boutique du live", 422, "PRODUCT_NOT_IN_LIVE");
    }
    if (!(await isAcceptedPromoter(db, product.shopId, live.userId))) {
      throw new CreatorError("Ce promoteur n'est plus accepté par la boutique", 422, "PROMOTER_NOT_ACCEPTED");
    }
    promoterId = live.userId;
    liveId = live.id;
  }
  if (promoterId === buyerId) throw new CreatorError("Tes propres liens ne donnent pas de commission", 422, "SELF");
  if (await isInsider(db, product.shop, promoterId)) {
    throw new CreatorError("Le vendeur et son équipe ne touchent pas de commission", 422, "PROMOTER_IN_SHOP");
  }

  const openedAt = visitOpenedAt(now, body.ageMs);
  const source = liveId ? "LIVE" : "LINK";
  const key = { buyerId_productId_promoterId_source: { buyerId, productId: product.id, promoterId, source } } as const;
  const existing = await db.creatorVisit.findUnique({ where: key, select: { id: true, openedAt: true } });
  if (!existing) {
    try {
      await db.creatorVisit.create({ data: { buyerId, productId: product.id, promoterId, source, liveId, openedAt } });
      return { counted: true };
    } catch (error) {
      // Deux envois simultanés de la même ouverture : la ligne existe déjà.
      if ((error as { code?: string }).code !== "P2002") throw error;
      return { counted: false };
    }
  }
  const repeat = Math.abs(openedAt.getTime() - existing.openedAt.getTime()) <= VISIT_DEDUPE_MS;
  const newer = openedAt > existing.openedAt;
  if (repeat && !newer) return { counted: false };
  await db.creatorVisit.update({
    where: { id: existing.id },
    data: {
      ...(newer ? { openedAt, liveId } : {}),
      ...(repeat ? {} : { opens: { increment: 1 } }),
    },
  });
  return { counted: !repeat };
}

export type SaleAttribution = {
  promoterId: string;
  bps: number;
  source: "LINK" | "LIVE";
  liveId: string | null;
};

/**
 * Au paiement d'une ligne : dernier promoteur ouvert dans les 7 jours pour ce
 * produit et cet acheteur. Jamais l'acheteur lui-même, ni la boutique.
 */
export async function attributeSale(
  tx: Db,
  input: {
    buyerId: string;
    product: { id: string; shopId: string; creatorCommissionBps: number; shop: { ownerUserId: string | null } };
    now?: Date;
  },
): Promise<SaleAttribution | null> {
  const { buyerId, product } = input;
  if (product.creatorCommissionBps <= 0) return null;
  const now = input.now ?? new Date();
  const visit = await tx.creatorVisit.findFirst({
    where: { buyerId, productId: product.id, openedAt: { gte: new Date(now.getTime() - ATTRIBUTION_MS) } },
    orderBy: [{ openedAt: "desc" }, { id: "desc" }],
    select: { promoterId: true, source: true, liveId: true },
  });
  if (!visit || visit.promoterId === buyerId) return null;
  // Entré dans l'équipe depuis l'ouverture : plus de commission.
  if (await isInsider(tx, { id: product.shopId, ownerUserId: product.shop.ownerUserId }, visit.promoterId)) return null;
  return { promoterId: visit.promoterId, bps: product.creatorCommissionBps, source: visit.source, liveId: visit.liveId };
}

/** Boutiques du compte (propriétaire ou équipier) : leurs produits ne lui sont pas proposés. */
async function insiderShopIds(userId: string) {
  const [owned, member] = await Promise.all([
    withDbRetry(() => prisma.shop.findMany({ where: { ownerUserId: userId }, select: { id: true } })),
    withDbRetry(() => prisma.shopMember.findMany({ where: { userId, status: "ACTIVE" }, select: { shopId: true } })),
  ]);
  return [...new Set([...owned.map((row) => row.id), ...member.map((row) => row.shopId)])];
}

/** Produits à promouvoir : actifs, en stock, avec commission, hors de ses boutiques. */
export async function listPromoProducts(userId: string) {
  const mine = await insiderShopIds(userId);
  const products = await withDbRetry(() =>
    prisma.product.findMany({
      where: {
        status: "ACTIVE",
        quantity: { gt: 0 },
        creatorCommissionBps: { gt: 0 },
        shop: SELLING_SHOP,
        ...(mine.length ? { shopId: { notIn: mine } } : {}),
      },
      orderBy: [{ creatorCommissionBps: "desc" }, { updatedAt: "desc" }],
      take: 200,
      select: {
        id: true,
        title: true,
        images: true,
        priceCents: true,
        currency: true,
        category: true,
        creatorCommissionBps: true,
        shop: { select: { id: true, name: true, slug: true } },
      },
    }),
  );
  return products;
}

type SaleStatus = "PENDING" | "CONFIRMED" | "CANCELLED";

/** Ce qu'il faut lire d'une commande pour dire où en est sa commission. */
export const COMMISSION_FIELDS = {
  status: true,
  productCents: true,
  creatorBps: true,
  creatorFeeCents: true,
  escrowReleasedAt: true,
  product: { select: { title: true, currency: true, creatorCommissionBps: true } },
} satisfies Prisma.OrderSelect;

export function commissionOf(order: Prisma.OrderGetPayload<{ select: typeof COMMISSION_FIELDS }>) {
  const cancelled = order.status === "CANCELLED" || order.status === "REFUNDED" || order.status === "FAILED";
  const status: SaleStatus = order.escrowReleasedAt ? (order.creatorFeeCents > 0 ? "CONFIRMED" : "CANCELLED") : cancelled ? "CANCELLED" : "PENDING";
  // Avant la remise : ce que le taux figé donnera ; après : ce qui a été versé.
  const amountCents =
    status === "CONFIRMED"
      ? order.creatorFeeCents
      : creatorGainCents(order.productCents, order.creatorBps ?? order.product.creatorCommissionBps);
  return { status, amountCents, currency: parseCurrency(order.product.currency) };
}

/** Gains du promoteur : ouvertures, commandes, totaux par devise et ventes récentes. */
export async function creatorEarnings(userId: string) {
  const [opens, orders] = await Promise.all([
    withDbRetry(() => prisma.creatorVisit.aggregate({ where: { promoterId: userId }, _sum: { opens: true } })),
    withDbRetry(() =>
      prisma.order.findMany({
        where: { attributedCreatorId: userId },
        orderBy: { createdAt: "desc" },
        take: 500,
        select: { ...COMMISSION_FIELDS, id: true, creatorSource: true, shop: { select: { name: true } } },
      }),
    ),
  ]);
  const totals = new Map<string, { currency: string; confirmedCents: number; pendingCents: number }>();
  const sales = orders.map((order) => {
    const { status, amountCents, currency } = commissionOf(order);
    const row = totals.get(currency) ?? { currency, confirmedCents: 0, pendingCents: 0 };
    if (status === "CONFIRMED") row.confirmedCents += amountCents;
    if (status === "PENDING") row.pendingCents += amountCents;
    totals.set(currency, row);
    return {
      id: order.id,
      productTitle: order.product.title,
      shopName: order.shop.name,
      source: order.creatorSource ?? "LINK",
      status,
      amountCents,
      currency,
    };
  });
  return {
    opens: opens._sum.opens ?? 0,
    orders: orders.length,
    // Compté avant de couper la liste : « livrées » sur l'écran des gains.
    delivered: sales.filter((sale) => sale.status === "CONFIRMED").length,
    totals: [...totals.values()],
    sales: sales.slice(0, 100),
  };
}

// ─── Lives : la boutique accepte chaque promoteur ────────────────────────────

/** Boutiques qu'un promoteur peut présenter en live (accord donné, boutique en vente). */
export async function acceptedPromoterShops(userId: string) {
  const rows = await withDbRetry(() =>
    prisma.shopPromoter.findMany({
      where: { userId, status: "ACCEPTED", shop: { ...SELLING_SHOP, ownerUserId: { not: userId } } },
      orderBy: { decidedAt: "desc" },
      select: { shop: { select: { id: true, name: true, slug: true, logoUrl: true } } },
    }),
  );
  return rows.map((row) => row.shop);
}

/** Boutiques à commission, avec l'état de ma demande de live. */
export async function promoterShopsFor(userId: string) {
  const mine = await insiderShopIds(userId);
  const shops = await withDbRetry(() =>
    prisma.shop.findMany({
      where: {
        ...SELLING_SHOP,
        ...(mine.length ? { id: { notIn: mine } } : {}),
        products: { some: { status: "ACTIVE", creatorCommissionBps: { gt: 0 } } },
      },
      orderBy: { createdAt: "desc" },
      take: 100,
      select: {
        id: true,
        name: true,
        slug: true,
        logoUrl: true,
        promoters: { where: { userId }, select: { status: true, updatedAt: true } },
      },
    }),
  );
  return shops.map(({ promoters, ...shop }) => ({ ...shop, status: promoters[0]?.status ?? null }));
}

const promotersHref = (shopId: string) => `/shops/promoters?shopId=${shopId}`;

/** Le promoteur demande à présenter une boutique en live. */
export async function requestPromotion(userId: string, shopId: string, now = new Date()) {
  const shop = await withDbRetry(() =>
    prisma.shop.findFirst({
      where: { id: shopId, ...SELLING_SHOP },
      select: {
        id: true,
        name: true,
        ownerUserId: true,
        _count: { select: { products: { where: { status: "ACTIVE", creatorCommissionBps: { gt: 0 } } } } },
      },
    }),
  );
  if (!shop) throw new CreatorError("Business introuvable", 404, "SHOP_UNKNOWN");
  if (await isInsider(prisma, shop, userId)) {
    throw new CreatorError("C'est ton Business : tu y fais déjà tes lives", 422, "PROMOTER_IN_SHOP");
  }
  if (!shop._count.products) {
    throw new CreatorError("Ce Business ne propose pas de commission pour le moment", 422, "NO_COMMISSION");
  }
  const existing = await withDbRetry(() =>
    prisma.shopPromoter.findUnique({ where: { shopId_userId: { shopId, userId } }, select: { status: true, updatedAt: true } }),
  );
  if (existing?.status === "PENDING" || existing?.status === "ACCEPTED") return { status: existing.status };
  if (existing && now.getTime() - existing.updatedAt.getTime() < PROMOTER_RETRY_MS) {
    throw new CreatorError("Ce Business a répondu récemment : réessaie dans quelques jours", 409, "RETRY_LATER");
  }
  await withDbRetry(() =>
    prisma.shopPromoter.upsert({
      where: { shopId_userId: { shopId, userId } },
      create: { shopId, userId },
      update: { status: "PENDING", decidedAt: null, decidedById: null },
    }),
  );
  if (shop.ownerUserId) {
    const promoter = await withDbRetry(() => prisma.user.findUnique({ where: { id: userId }, select: { name: true } }));
    void createAppNotice({
      userId: shop.ownerUserId,
      title: "Un promoteur veut présenter ton Business",
      body: `${promoter?.name?.trim() || "Un promoteur"} demande à présenter ${shop.name} en live contre commission. Accepte ou refuse.`,
      href: promotersHref(shop.id),
      eventType: "CREATOR_PROMOTER_REQUEST",
      dedupeKey: `promoter-request:${shop.id}:${userId}:${now.toISOString().slice(0, 10)}`,
    }).catch(() => undefined);
  }
  return { status: "PENDING" as const };
}

/** Le promoteur retire sa demande, ou arrête de présenter la boutique. */
export async function withdrawPromotion(userId: string, shopId: string) {
  const existing = await withDbRetry(() =>
    prisma.shopPromoter.findUnique({ where: { shopId_userId: { shopId, userId } }, select: { status: true } }),
  );
  if (!existing) return { status: null };
  if (existing.status === "PENDING") {
    await withDbRetry(() => prisma.shopPromoter.delete({ where: { shopId_userId: { shopId, userId } } }));
    return { status: null };
  }
  if (existing.status === "ACCEPTED") {
    await withDbRetry(() =>
      prisma.shopPromoter.update({
        where: { shopId_userId: { shopId, userId } },
        data: { status: "REVOKED", decidedAt: new Date(), decidedById: userId },
      }),
    );
    await endPromoterLives(userId, shopId);
    return { status: "REVOKED" as const };
  }
  return { status: existing.status };
}

/** Promoteurs d'une boutique, pour le propriétaire et son équipe (droit promo.manage). */
export async function listShopPromoters(shopId: string) {
  const rows = await withDbRetry(() =>
    prisma.shopPromoter.findMany({
      where: { shopId, status: { in: ["PENDING", "ACCEPTED"] } },
      // Ordre de l'enum : les demandes en attente d'abord.
      orderBy: [{ status: "asc" }, { createdAt: "desc" }],
      take: 200,
      select: {
        id: true,
        status: true,
        createdAt: true,
        decidedAt: true,
        user: { select: { id: true, name: true, image: true } },
      },
    }),
  );
  return rows;
}

/** Fin des lives de ce promoteur pour cette boutique (accord retiré). */
async function endPromoterLives(userId: string, shopId: string) {
  await withDbRetry(() =>
    prisma.creatorLive.updateMany({
      where: { userId, creatorPromo: true, status: { in: ["LIVE", "PAUSED"] }, product: { shopId } },
      data: { status: "ENDED", endedAt: new Date(), endReason: "host" },
    }),
  );
}

/** Accepter, refuser ou retirer un promoteur. */
export async function decidePromoter(
  actorId: string,
  shop: { id: string; name: string },
  promoterRowId: string,
  decision: "ACCEPTED" | "REFUSED" | "REVOKED",
) {
  const row = await withDbRetry(() =>
    prisma.shopPromoter.findFirst({ where: { id: promoterRowId, shopId: shop.id }, select: { id: true, status: true, userId: true } }),
  );
  if (!row) throw new CreatorError("Demande introuvable", 404, "PROMOTER_UNKNOWN");
  const allowed = row.status === "PENDING" ? ["ACCEPTED", "REFUSED"] : row.status === "ACCEPTED" ? ["REVOKED"] : [];
  if (!allowed.includes(decision)) {
    throw new CreatorError("Cette demande a déjà reçu une réponse", 409, "ALREADY_DECIDED");
  }
  // Conditionnel : deux réponses en même temps, une seule passe.
  const done = await withDbRetry(() =>
    prisma.shopPromoter.updateMany({
      where: { id: row.id, status: row.status },
      data: { status: decision, decidedAt: new Date(), decidedById: actorId },
    }),
  );
  if (!done.count) throw new CreatorError("Cette demande a déjà reçu une réponse", 409, "ALREADY_DECIDED");
  if (decision === "REVOKED") await endPromoterLives(row.userId, shop.id);
  const text =
    decision === "ACCEPTED"
      ? { title: "Demande acceptée", body: `${shop.name} t'accepte : tu peux présenter son catalogue en live.` }
      : decision === "REFUSED"
        ? { title: "Demande refusée", body: `${shop.name} ne souhaite pas être présenté en live pour le moment.` }
        : { title: "Accord retiré", body: `${shop.name} ne souhaite plus être présenté en live. Tes liens restent valables.` };
  void createAppNotice({
    userId: row.userId,
    ...text,
    href: "/earn",
    eventType: "CREATOR_PROMOTER_DECISION",
    dedupeKey: `promoter-decision:${row.id}:${decision}:${Date.now()}`,
  }).catch(() => undefined);
  return { status: decision };
}
