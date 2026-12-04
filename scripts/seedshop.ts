/**
 * seedshop — crée N boutiques VÉRIFIÉES (défaut 500) avec 1 ou 2 articles
 * actifs chacune, pour tester l'app (Découvrir, Pour toi, page boutique…).
 *
 *   pnpm seedshop                      → 500 boutiques
 *   SEEDSHOP_COUNT=1000 pnpm seedshop  → 1000 boutiques
 *   pnpm seedshop --reset              → supprime uniquement les boutiques seedshop
 *
 * « Vérifiée » = le vendeur propriétaire a un KYC APPROVED (même règle que
 * ShipDeal : sellerKyc.status === "APPROVED").
 *
 * Idempotent : identifiants fixes (préfixe `seedshop_`) + skipDuplicates.
 * Relancer ne duplique rien ; augmenter SEEDSHOP_COUNT ajoute la suite.
 * Les comptes générés sont repérables : e-mails @seedshop.test, slugs seedshop-*.
 * Les textes visibles (descriptions) sont réalistes — aucun « test » à l'écran.
 * Relancer met aussi à jour les descriptions des boutiques déjà créées.
 */
import "dotenv/config";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient, type Prisma } from "../src/generated/prisma/client";
import { CATEGORIES } from "../src/lib/categories";
import { KINSHASA_COMMUNES } from "../src/lib/kinshasa-geo";

const prisma = new PrismaClient({
  adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL! }),
});

const COUNT = Math.max(1, Number(process.env.SEEDSHOP_COUNT ?? 500) || 500);
const BATCH = 100;
const ID = "seedshop_";
const EMAIL_DOMAIN = "seedshop.test";

/** Coordonnées approximatives par commune (sinon centre de Kinshasa). */
const COORDS: Record<string, { lat: number; lng: number }> = {
  Gombe: { lat: -4.305, lng: 15.311 },
  Barumbu: { lat: -4.31, lng: 15.32 },
  Kinshasa: { lat: -4.3276, lng: 15.3136 },
  Lingwala: { lat: -4.32, lng: 15.3 },
  Kintambo: { lat: -4.33, lng: 15.27 },
  "Kasa-Vubu": { lat: -4.335, lng: 15.29 },
  Kalamu: { lat: -4.34, lng: 15.3 },
  "Ngiri-Ngiri": { lat: -4.345, lng: 15.285 },
  Bandalungwa: { lat: -4.34, lng: 15.27 },
  Selembao: { lat: -4.37, lng: 15.26 },
  Bumbu: { lat: -4.36, lng: 15.28 },
  Makala: { lat: -4.365, lng: 15.295 },
  Ngaba: { lat: -4.38, lng: 15.31 },
  Limete: { lat: -4.36, lng: 15.34 },
  Matete: { lat: -4.39, lng: 15.34 },
  Lemba: { lat: -4.4, lng: 15.32 },
  Ngaliema: { lat: -4.34, lng: 15.25 },
  "Mont-Ngafula": { lat: -4.42, lng: 15.27 },
  Kisenso: { lat: -4.41, lng: 15.36 },
  Masina: { lat: -4.38, lng: 15.4 },
  Ndjili: { lat: -4.4, lng: 15.38 },
  Kimbanseke: { lat: -4.42, lng: 15.42 },
  Nsele: { lat: -4.38, lng: 15.5 },
  Maluku: { lat: -4.2, lng: 15.55 },
};

const SHOP_WORDS = [
  "Maison", "Atelier", "Galerie", "Boutique", "Comptoir", "Marché", "Studio",
  "Dépôt", "Espace", "Coin", "Palais", "Univers", "Store", "Shop", "Market",
];
const SHOP_NAMES = [
  "Mwana", "Kitoko", "Elonga", "Bolingo", "Malamu", "Lisano", "Nzambe",
  "Moto", "Esengo", "Likambo", "Mboka", "Etoile", "Congo", "Fleuve",
  "Kin", "Matonge", "Victoire", "Lumière", "Savane", "Okapi",
];

/** Articles par catégorie : [titre, prix USD min, prix USD max]. */
const ITEMS: Record<string, [string, number, number][]> = {
  Tech: [["Écouteurs sans fil", 15, 60], ["Smartphone reconditionné", 90, 320], ["Chargeur rapide 65W", 8, 25], ["Montre connectée", 20, 90]],
  Mode: [["Robe wax", 18, 70], ["Chemise lin", 12, 40], ["Sneakers", 25, 110], ["Sac à main", 15, 80]],
  Aliment: [["Panier de fruits", 5, 20], ["Café du Kivu 500 g", 6, 18], ["Miel naturel", 4, 15], ["Épices mélange", 3, 10]],
  Maison: [["Lampe de chevet", 10, 45], ["Set de casseroles", 25, 95], ["Coussin brodé", 6, 22], ["Ventilateur", 20, 70]],
  Gaming: [["Manette sans fil", 20, 65], ["Casque gaming", 25, 90], ["Jeu console", 15, 60], ["Tapis de souris XL", 5, 20]],
  "Beauté": [["Huile de karité", 4, 16], ["Coffret maquillage", 15, 60], ["Parfum 100 ml", 20, 110], ["Crème hydratante", 6, 25]],
};
const FALLBACK_ITEMS: [string, number, number][] = [
  ["Article tendance", 8, 60],
  ["Pack découverte", 10, 45],
];

/** Pseudo-aléatoire déterministe : même index → mêmes données à chaque run. */
function rng(seed: number) {
  let s = seed >>> 0 || 1;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}
const pick = <T,>(r: () => number, list: readonly T[]) =>
  list[Math.floor(r() * list.length)]!;

/** Accroches de boutique (catégorie + commune), sans mention de test. */
const SHOP_PITCH = [
  (cat: string, commune: string) =>
    `${cat} sélectionnée avec soin à ${commune}. Livraison partout à Kinshasa.`,
  (cat: string, commune: string) =>
    `Votre adresse ${cat.toLowerCase()} à ${commune} : nouveautés chaque semaine, retrait ou livraison.`,
  (cat: string, commune: string) =>
    `${cat} de qualité, prix justes. Basés à ${commune}, on livre en 24 h.`,
  (cat: string, commune: string) =>
    `Arrivages ${cat.toLowerCase()} toutes les semaines · boutique à ${commune}, paiement sécurisé dans l’app.`,
];
const PRODUCT_PITCH = [
  (title: string) => `${title} neuf, prêt à partir. Livraison à Kinshasa sous 24 h.`,
  (title: string) => `${title} de qualité, stock limité. Retrait en boutique possible.`,
  (title: string) => `${title} — très demandé ce mois-ci. Paiement sécurisé, suivi de livraison inclus.`,
  (title: string) => `${title} en excellent état, emballage soigné. Échange possible sous 3 jours.`,
];
/** Textes tirés d'un générateur séparé : changer un texte ne décale pas les autres données. */
function shopText(i: number, category: string, commune: string) {
  const t = rng(i * 104729);
  return pick(t, SHOP_PITCH)(category, commune);
}
function productText(i: number, p: number, title: string) {
  const t = rng(i * 104729 + p * 31);
  return pick(t, PRODUCT_PITCH)(title);
}

function shopRows(i: number) {
  const r = rng(i * 7919);
  const n = String(i).padStart(4, "0");
  const commune = KINSHASA_COMMUNES[i % KINSHASA_COMMUNES.length]!;
  const quartier = pick(r, commune.quartiers);
  const avenue = pick(r, commune.avenues);
  const base = COORDS[commune.name] ?? COORDS.Kinshasa!;
  const category = pick(r, CATEGORIES).id;
  // Nom unique garanti par le numéro (contrainte @@unique([name])).
  const name = `${pick(r, SHOP_WORDS)} ${pick(r, SHOP_NAMES)} ${n}`;
  const slug = `seedshop-${n}`;
  const ids = {
    user: `${ID}user_${n}`,
    org: `${ID}org_${n}`,
    member: `${ID}member_${n}`,
    kyc: `${ID}kyc_${n}`,
    shop: `${ID}shop_${n}`,
  };
  const now = new Date();

  const user: Prisma.UserCreateManyInput = {
    id: ids.user,
    name: `Vendeur ${n}`,
    email: `seedshop-${n}@${EMAIL_DOMAIN}`,
    emailVerified: true,
  };
  const org: Prisma.OrganizationCreateManyInput = {
    id: ids.org,
    name,
    slug,
  };
  const member: Prisma.MemberCreateManyInput = {
    id: ids.member,
    organizationId: ids.org,
    userId: ids.user,
    role: "owner",
  };
  const kyc: Prisma.SellerKycCreateManyInput = {
    id: ids.kyc,
    userId: ids.user,
    status: "APPROVED",
    legalName: `Vendeur ${n}`,
    submittedAt: now,
    reviewedAt: now,
  };
  const shop: Prisma.ShopCreateManyInput = {
    id: ids.shop,
    organizationId: ids.org,
    ownerUserId: ids.user,
    name,
    slug,
    description: shopText(i, category, commune.name),
    logoUrl: `https://picsum.photos/seed/${slug}-logo/240/240`,
    lat: base.lat + (r() - 0.5) * 0.02,
    lng: base.lng + (r() - 0.5) * 0.02,
    alwaysOpen: r() < 0.3,
    hoursStart: "08:00",
    hoursEnd: "19:00",
    workDays: [1, 2, 3, 4, 5, 6],
  };

  const pool = ITEMS[category] ?? FALLBACK_ITEMS;
  const productCount = r() < 0.5 ? 1 : 2;
  const products: Prisma.ProductCreateManyInput[] = [];
  for (let p = 1; p <= productCount; p += 1) {
    const [title, min, max] = pick(r, pool);
    const priceCents = Math.round((min + r() * (max - min)) * 100);
    const promo = r() < 0.35 ? pick(r, [10, 15, 20, 30]) : null;
    const imgSeed = `${slug}-p${p}`;
    products.push({
      id: `${ID}product_${n}_${p}`,
      shopId: ids.shop,
      title,
      description: productText(i, p, title),
      priceCents: promo ? Math.round(priceCents * (1 - promo / 100)) : priceCents,
      compareAtCents: promo ? priceCents : null,
      promoPercent: promo,
      quantity: 1 + Math.floor(r() * 12),
      currency: "USD",
      category,
      images: [
        `https://picsum.photos/seed/${imgSeed}a/800/1000`,
        `https://picsum.photos/seed/${imgSeed}b/800/1000`,
      ],
      status: "ACTIVE",
      location: `Av. ${avenue}, Q. ${quartier}, C. ${commune.name}, Kinshasa`,
      // Étalé dans le temps pour un fil réaliste (pas tous à la même seconde).
      createdAt: new Date(now.getTime() - i * 60_000 - p * 1000),
    });
  }
  return { user, org, member, kyc, shop, products };
}

async function reset() {
  // Shop → Product en cascade ; org → member/shop en cascade ; user → kyc en cascade.
  const shops = await prisma.shop.deleteMany({ where: { id: { startsWith: ID } } });
  const orgs = await prisma.organization.deleteMany({ where: { id: { startsWith: ID } } });
  const users = await prisma.user.deleteMany({ where: { id: { startsWith: ID } } });
  console.log(
    `seedshop --reset : ${shops.count} boutiques, ${orgs.count} organisations, ${users.count} vendeurs supprimés.`,
  );
}

/** Remet les descriptions à jour sur les lignes déjà en base (skipDuplicates ne les touche pas). */
async function retext() {
  let updated = 0;
  for (let start = 1; start <= COUNT; start += BATCH) {
    const end = Math.min(COUNT, start + BATCH - 1);
    const rows = Array.from({ length: end - start + 1 }, (_, k) => shopRows(start + k));
    const ops = rows.flatMap((x) => [
      prisma.shop.updateMany({
        where: { id: x.shop.id! },
        data: { description: x.shop.description },
      }),
      ...x.products.map((p) =>
        prisma.product.updateMany({
          where: { id: p.id! },
          data: { description: p.description },
        }),
      ),
    ]);
    const res = await prisma.$transaction(ops);
    updated += res.reduce((sum, r) => sum + r.count, 0);
  }
  console.log(`  descriptions mises à jour : ${updated} lignes.`);
}

async function seed() {
  console.log(`seedshop : ${COUNT} boutiques vérifiées (lots de ${BATCH})…`);
  let shops = 0;
  let products = 0;
  for (let start = 1; start <= COUNT; start += BATCH) {
    const end = Math.min(COUNT, start + BATCH - 1);
    const rows = Array.from({ length: end - start + 1 }, (_, k) => shopRows(start + k));
    const result = await prisma.$transaction(async (tx) => {
      await tx.user.createMany({ data: rows.map((x) => x.user), skipDuplicates: true });
      await tx.organization.createMany({ data: rows.map((x) => x.org), skipDuplicates: true });
      await tx.member.createMany({ data: rows.map((x) => x.member), skipDuplicates: true });
      await tx.sellerKyc.createMany({ data: rows.map((x) => x.kyc), skipDuplicates: true });
      const s = await tx.shop.createMany({ data: rows.map((x) => x.shop), skipDuplicates: true });
      const p = await tx.product.createMany({
        data: rows.flatMap((x) => x.products),
        skipDuplicates: true,
      });
      return { shops: s.count, products: p.count };
    });
    shops += result.shops;
    products += result.products;
    console.log(`  ${end}/${COUNT} (+${result.shops} boutiques, +${result.products} articles)`);
  }
  await retext();
  const total = await prisma.shop.count({ where: { id: { startsWith: ID } } });
  console.log(
    `seedshop terminé : ${shops} boutiques et ${products} articles créés (${total} boutiques seedshop en base).`,
  );
}

const run = process.argv.includes("--reset") ? reset : seed;
run()
  .catch((error) => {
    console.error("seedshop a échoué :", error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
