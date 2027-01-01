/**
 * Promoteurs d'essai (base LOCALE uniquement) : 2 Business avec des articles à
 * commission, 4 promoteurs, 4 clients, des liens ouverts, des ventes dans tous
 * les états, un live terminé et une demande « Je cherche » avec 2 offres.
 *
 *   npx tsx --env-file=.env scripts/seed-promoteurs.ts
 *   npx tsx --env-file=.env scripts/seed-promoteurs.ts --remove
 *
 * Relançable : mêmes identifiants (préfixe `tstpromo_`), dates remises au jour.
 * Les articles copient ceux de `seedshop` (à lancer avant). Les portefeuilles
 * ne sont pas crédités : seul l'écran des gains montre les commissions.
 */
import { hashPassword } from "better-auth/crypto";

import type { Prisma } from "../src/generated/prisma/client";
import { creatorGainCents } from "../src/lib/creator/creator";
import { prisma } from "../src/lib/prisma";
import { CURRENT_TERMS_VERSION } from "../src/lib/terms";
import { needIdFor, refreshNeeds } from "../src/lib/wanted-need.server";

const url = process.env.DATABASE_URL ?? "";
if (process.env.NODE_ENV === "production" || !/@(localhost|127\.0\.0\.1)[:/]/.test(url)) {
  console.error("Refusé : DATABASE_URL n'est pas une base locale.");
  process.exit(1);
}

const ID = "tstpromo_";
const PASSWORD = "Promoteur-Essai-2027";
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const now = Date.now();
const ago = (ms: number) => new Date(now - ms);

const PEOPLE = {
  grace: "Grâce Mbuyi",
  olivier: "Olivier Kanza",
  awa: "Awa Ilunga",
  junior: "Junior Kabasele",
  naomi: "Naomi Tshala",
  patrick: "Patrick Mbala",
  sarah: "Sarah Mukendi",
  didier: "Didier Nsimba",
  ruth: "Ruth Kalala",
  moise: "Moïse Ngoy",
} as const;
type Person = keyof typeof PEOPLE;
const user = (key: Person) => `${ID}${key}`;

const SHOPS = {
  grace: { name: "TEST Maison Grâce", owner: "grace", commune: "Gombe", lat: -4.3033, lng: 15.3105 },
  lumiere: { name: "TEST Atelier Lumière", owner: "olivier", commune: "Bandalungwa", lat: -4.3392, lng: 15.2806 },
} as const;
type ShopKey = keyof typeof SHOPS;
const shopId = (key: ShopKey) => `${ID}shop_${key}`;

/** Article copié de seedshop ; `bps` = commission du promoteur (2000 = 20 %). */
const PRODUCTS = {
  tailleur: { from: "seedshop_product_0497_8", shop: "grace", priceCents: 4950, bps: 2000 },
  sac: { from: "seedshop_product_0418_1", shop: "grace", priceCents: 3500, bps: 1500 },
  crochet: { from: "seedshop_product_0499_7", shop: "grace", priceCents: 3900, bps: 1000 },
  chemise: { from: "seedshop_product_0497_5", shop: "grace", priceCents: 4050, bps: 1000 },
  midi: { from: "seedshop_product_0151_1", shop: "lumiere", priceCents: 4200, bps: 1500 },
  gilet: { from: "seedshop_product_0497_9", shop: "lumiere", priceCents: 3750, bps: 800 },
} as const;
type ProductKey = keyof typeof PRODUCTS;
const productId = (key: ProductKey) => `${ID}product_${key}`;
const LIVE_ID = `${ID}live_awa`;

const PROMOTERS: { shop: ShopKey; person: Person; status: "PENDING" | "ACCEPTED"; days: number }[] = [
  { shop: "grace", person: "awa", status: "ACCEPTED", days: 12 },
  { shop: "grace", person: "junior", status: "ACCEPTED", days: 8 },
  { shop: "grace", person: "naomi", status: "PENDING", days: 1 },
  { shop: "grace", person: "patrick", status: "PENDING", days: 0.2 },
  { shop: "lumiere", person: "junior", status: "ACCEPTED", days: 6 },
  { shop: "lumiere", person: "awa", status: "PENDING", days: 0.5 },
];

type Sale = {
  key: string;
  promoter: Person;
  buyer: Person;
  product: ProductKey;
  source: "LINK" | "LIVE";
  state: "CONFIRMED" | "PAID" | "READY_FOR_PICKUP" | "CANCELLED";
  days: number;
};
const SALES: Sale[] = [
  { key: "a1", promoter: "awa", buyer: "sarah", product: "chemise", source: "LINK", state: "PAID", days: 0.3 },
  { key: "a2", promoter: "awa", buyer: "didier", product: "tailleur", source: "LIVE", state: "READY_FOR_PICKUP", days: 1 },
  { key: "a3", promoter: "awa", buyer: "moise", product: "midi", source: "LINK", state: "CONFIRMED", days: 3 },
  { key: "a4", promoter: "awa", buyer: "ruth", product: "crochet", source: "LINK", state: "CONFIRMED", days: 4 },
  { key: "a5", promoter: "awa", buyer: "ruth", product: "gilet", source: "LINK", state: "CANCELLED", days: 5 },
  { key: "a6", promoter: "awa", buyer: "didier", product: "sac", source: "LIVE", state: "CONFIRMED", days: 6 },
  { key: "a7", promoter: "awa", buyer: "sarah", product: "tailleur", source: "LINK", state: "CONFIRMED", days: 9 },
  { key: "j1", promoter: "junior", buyer: "moise", product: "sac", source: "LINK", state: "CONFIRMED", days: 2 },
  { key: "j2", promoter: "junior", buyer: "sarah", product: "midi", source: "LINK", state: "PAID", days: 0.6 },
  { key: "n1", promoter: "naomi", buyer: "didier", product: "crochet", source: "LINK", state: "PAID", days: 0.8 },
];

/** Liens ouverts sans achat, en plus d'une ouverture par vente. */
const EXTRA_VISITS: { promoter: Person; buyer: Person; product: ProductKey; opens: number; days: number }[] = [
  { promoter: "awa", buyer: "moise", product: "tailleur", opens: 4, days: 1 },
  { promoter: "awa", buyer: "didier", product: "chemise", opens: 3, days: 2 },
  { promoter: "awa", buyer: "sarah", product: "sac", opens: 5, days: 3 },
  { promoter: "junior", buyer: "ruth", product: "tailleur", opens: 2, days: 1 },
  { promoter: "naomi", buyer: "ruth", product: "sac", opens: 3, days: 1 },
  { promoter: "patrick", buyer: "moise", product: "crochet", opens: 1, days: 0.4 },
];

const WANTED_ID = `${ID}wanted_sarah`;

async function remove() {
  const mine = { id: { startsWith: ID } };
  const needs = await prisma.wantedRequest.findMany({ where: mine, select: { needId: true } });
  // Le reste (liens, membres, offres, sessions…) part avec son parent.
  const orders = await prisma.order.deleteMany({ where: mine });
  await prisma.wantedRequest.deleteMany({ where: mine });
  const products = await prisma.product.deleteMany({ where: mine });
  const shops = await prisma.shop.deleteMany({ where: mine });
  await prisma.organization.deleteMany({ where: mine });
  const users = await prisma.user.deleteMany({ where: mine });
  await prisma.$transaction((tx) => refreshNeeds(tx, needs.map((row) => row.needId)));
  console.log(`Retirés : ${users.count} comptes, ${shops.count} Business, ${products.count} articles, ${orders.count} commandes.`);
}

async function seed() {
  const sources = await prisma.product.findMany({
    where: { id: { in: Object.values(PRODUCTS).map((row) => row.from) } },
    select: { id: true, title: true, description: true, images: true, category: true, colors: true, sizes: true },
  });
  const byId = new Map(sources.map((row) => [row.id, row]));
  for (const row of Object.values(PRODUCTS)) {
    if (!byId.has(row.from)) throw new Error(`Article ${row.from} absent : lance d'abord « pnpm seedshop ».`);
  }

  const password = await hashPassword(PASSWORD);
  for (const key of Object.keys(PEOPLE) as Person[]) {
    const id = user(key);
    const data = {
      name: PEOPLE[key],
      emailVerified: true,
      birthDate: new Date("1995-05-15"),
      countryCode: "CD",
      termsVersion: CURRENT_TERMS_VERSION,
      termsAcceptedAt: new Date(now),
    };
    await prisma.user.upsert({ where: { id }, create: { id, email: `${key}.promo@test.local`, ...data }, update: data });
    await prisma.account.upsert({
      where: { id: `${ID}account_${key}` },
      create: { id: `${ID}account_${key}`, accountId: id, providerId: "credential", userId: id, password },
      update: { password },
    });
    await prisma.wallet.upsert({ where: { userId: id }, create: { userId: id, currency: "USD" }, update: {} });
  }

  // Paniers remplis pendant un essai précédent.
  await prisma.cartItem.deleteMany({ where: { userId: { startsWith: ID } } });

  for (const key of Object.keys(SHOPS) as ShopKey[]) {
    const shop = SHOPS[key];
    const id = shopId(key);
    const org = `${ID}org_${key}`;
    const slug = `test-promo-${key}`;
    await prisma.organization.upsert({ where: { id: org }, create: { id: org, name: shop.name, slug }, update: {} });
    await prisma.member.upsert({
      where: { id: `${ID}member_${key}` },
      create: { id: `${ID}member_${key}`, organizationId: org, userId: user(shop.owner), role: "owner" },
      update: {},
    });
    const data = {
      name: shop.name,
      description: "Business d'essai pour voir les promoteurs.",
      commune: shop.commune,
      lat: shop.lat,
      lng: shop.lng,
      isActive: true,
      alwaysOpen: true,
    };
    await prisma.shop.upsert({
      where: { id },
      create: { id, organizationId: org, ownerUserId: user(shop.owner), slug, ...data },
      update: data,
    });
  }

  for (const key of Object.keys(PRODUCTS) as ProductKey[]) {
    const row = PRODUCTS[key];
    const from = byId.get(row.from)!;
    const data = {
      title: from.title,
      description: from.description,
      images: from.images,
      category: from.category,
      colors: from.colors,
      sizes: from.sizes,
      shopId: shopId(row.shop),
      priceCents: row.priceCents,
      currency: "USD",
      quantity: 24,
      status: "ACTIVE" as const,
      creatorCommissionBps: row.bps,
    };
    await prisma.product.upsert({ where: { id: productId(key) }, create: { id: productId(key), ...data }, update: data });
  }

  for (const row of PROMOTERS) {
    const key = { shopId: shopId(row.shop), userId: user(row.person) };
    const accepted = row.status === "ACCEPTED";
    const data = {
      status: row.status,
      createdAt: ago(row.days * DAY),
      decidedAt: accepted ? ago(row.days * DAY - 5 * HOUR) : null,
      decidedById: accepted ? user(SHOPS[row.shop].owner) : null,
    };
    await prisma.shopPromoter.upsert({ where: { shopId_userId: key }, create: { ...key, ...data }, update: data });
  }

  const live = {
    userId: user("awa"),
    title: "Les tenues de Maison Grâce",
    productId: productId("sac"),
    status: "ENDED",
    startedAt: ago(6 * DAY + 2 * HOUR),
    endedAt: ago(6 * DAY),
    endReason: "normal",
    viewerPeak: 48,
    likeCount: 132,
    creatorPromo: true,
  };
  await prisma.creatorLive.upsert({ where: { id: LIVE_ID }, create: { id: LIVE_ID, ...live }, update: live });

  const visits = [
    ...SALES.map((sale) => ({ ...sale, opens: 2 })),
    ...EXTRA_VISITS.map((visit) => ({ ...visit, source: "LINK" as const })),
  ];
  for (const visit of visits) {
    const key = {
      buyerId: user(visit.buyer),
      productId: productId(visit.product),
      promoterId: user(visit.promoter),
      source: visit.source,
    };
    const data = {
      opens: visit.opens,
      openedAt: ago(visit.days * DAY + 2 * HOUR),
      liveId: visit.source === "LIVE" ? LIVE_ID : null,
    };
    await prisma.creatorVisit.upsert({
      where: { buyerId_productId_promoterId_source: key },
      create: { ...key, ...data },
      update: data,
    });
  }

  for (const sale of SALES) {
    const product = PRODUCTS[sale.product];
    const paidAt = ago(sale.days * DAY);
    const confirmed = sale.state === "CONFIRMED";
    const handedAt = confirmed ? new Date(paidAt.getTime() + 20 * HOUR) : null;
    const data = {
      buyerId: user(sale.buyer),
      shopId: shopId(product.shop),
      productId: productId(sale.product),
      productCents: product.priceCents,
      totalCents: product.priceCents,
      amountCents: product.priceCents,
      saleFeeCents: confirmed ? Math.round(product.priceCents * 0.05) : 0,
      status: confirmed ? "PICKED_UP" : sale.state,
      paidAt,
      createdAt: paidAt,
      deliveredAt: handedAt,
      escrowReleasedAt: handedAt,
      attributedCreatorId: user(sale.promoter),
      creatorSource: sale.source,
      creatorLiveId: sale.source === "LIVE" ? LIVE_ID : null,
      creatorBps: product.bps,
      creatorFeeCents: confirmed ? creatorGainCents(product.priceCents, product.bps) : 0,
    } satisfies Prisma.OrderUncheckedCreateInput;
    const id = `${ID}order_${sale.key}`;
    await prisma.order.upsert({ where: { id }, create: { id, ...data }, update: data });
    await prisma.pickupReceipt.upsert({
      where: { orderId: id },
      create: {
        orderId: id,
        code: `TP${sale.key.toUpperCase()}2027`,
        qrPayload: `${ID}${sale.key}`,
        scannedAt: handedAt,
        redeemedAt: handedAt,
      },
      update: { scannedAt: handedAt, redeemedAt: handedAt },
    });
  }

  // « Je cherche » : une demande de Sarah et une offre de chaque Business.
  const wanted = {
    buyerId: user("sarah"),
    title: "Tailleur pantalon pour un mariage",
    description: "Taille L, couleur claire, pour samedi.",
    images: byId.get(PRODUCTS.tailleur.from)!.images.slice(0, 1),
    category: byId.get(PRODUCTS.tailleur.from)!.category,
    budgetCents: 5000,
    currency: "USD",
    condition: "NEW_SHOP" as const,
    city: "Kinshasa",
    commune: "Gombe",
    status: "OPEN" as const,
    expiresAt: new Date(now + 6 * DAY),
    createdAt: ago(DAY),
  };
  await prisma.$transaction(async (tx) => {
    const needId = await needIdFor(tx, wanted);
    await tx.wantedRequest.upsert({
      where: { id: WANTED_ID },
      create: { id: WANTED_ID, ...wanted, needId },
      update: { ...wanted, needId, acceptedOfferId: null, matchedAt: null },
    });
    await refreshNeeds(tx, [needId]);
  });
  const offers = [
    { shop: "grace", product: "tailleur", priceCents: 4500, message: "Disponible en L et XL, retouche offerte.", hours: 20 },
    { shop: "lumiere", product: "gilet", priceCents: 3900, message: "Ensemble crème, retrait aujourd'hui.", hours: 5 },
  ] as const;
  for (const offer of offers) {
    const shop = SHOPS[offer.shop];
    const id = `${ID}offer_${offer.shop}`;
    const data = {
      requestId: WANTED_ID,
      sellerUserId: user(shop.owner),
      shopId: shopId(offer.shop),
      message: offer.message,
      priceCents: offer.priceCents,
      images: byId.get(PRODUCTS[offer.product].from)!.images.slice(0, 1),
      condition: "NEW_SHOP" as const,
      sellerCommune: shop.commune,
      sellerLat: shop.lat,
      sellerLng: shop.lng,
      status: "PENDING" as const,
      createdAt: ago(offer.hours * HOUR),
    };
    await prisma.wantedOffer.upsert({ where: { id }, create: { id, ...data }, update: data });
  }

  console.log(
    `Prêt : ${Object.keys(PEOPLE).length} comptes, ${Object.keys(SHOPS).length} Business, ${Object.keys(PRODUCTS).length} articles à commission, ` +
      `${PROMOTERS.length} demandes de promoteurs, ${visits.length} liens ouverts, ${SALES.length} ventes, 1 demande et ${offers.length} offres.`,
  );
  console.log(`Vendeuse  : grace.promo@test.local\nPromotrice: awa.promo@test.local\nCliente   : sarah.promo@test.local\nMot de passe (tous) : ${PASSWORD}`);
}

(process.argv.includes("--remove") ? remove() : seed())
  .then(() => process.exit(0))
  .catch((error) => {
    console.error(error);
    process.exit(1);
  });
