/**
 * Journée de ventes d'essai à Kinshasa (base LOCALE uniquement) : 5 vendeurs et
 * leurs Business, 6 acheteurs, 3 promoteurs ShopCreator, 12 commandes datées
 * d'aujourd'hui (retrait et livraison). Tout passe par les vraies routes :
 * inscription, ouverture du Business, article, dépôt simulé, code PIN, panier,
 * étiquette, livreur, remise, confirmation.
 *
 *   npx tsx scripts/seed-ventes-du-jour.ts
 *   npx tsx scripts/seed-ventes-du-jour.ts --remove
 *
 * À lancer SANS `--env-file` : seules l'adresse de la base et deux clés locales
 * sont lues dans .env. Aucun e-mail, SMS ou WhatsApp ne part : les clés d'envoi
 * ne sont pas chargées et toute connexion hors de cet ordinateur est refusée.
 * Comptes reconnus à leur adresse « …@ventes.test.local ».
 *
 * Mot de passe des comptes : SEED_VENTES_PASSWORD, sinon tiré au sort. Il est
 * affiché à la fin, avec le code PIN des acheteurs.
 */
import { randomBytes, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import net from "node:net";

const DOMAIN = "ventes.test.local";
const PASSWORD = process.env.SEED_VENTES_PASSWORD || `Essai-${randomBytes(9).toString("base64url")}`;
const PIN = process.env.SEED_VENTES_PIN || "2580";
const BASE = "http://localhost:3000";

// ─── Environnement : base locale, aucun service extérieur ────────────
const fromFile = new Map(
  readFileSync(".env", "utf8")
    .split(/\r?\n/)
    .map((line) => /^([A-Z][A-Z0-9_]*)=(.*)$/.exec(line))
    .filter((match) => match !== null)
    .map((match) => [match[1]!, match[2]!.trim().replace(/^["']|["']$/g, "")] as const),
);
for (const key of fromFile.keys()) delete process.env[key];
for (const key of ["DATABASE_URL", "BETTER_AUTH_SECRET", "WALLET_PIN_PEPPER"]) {
  process.env[key] = fromFile.get(key) ?? "";
}
Object.assign(process.env, {
  BETTER_AUTH_URL: BASE,
  NEXT_PUBLIC_APP_URL: BASE,
  TRUST_PROXY: "1",
  ENCRYPTION_SECRET: randomBytes(32).toString("hex"),
});

const LOCAL = /^(localhost|127\.0\.0\.1|::1)$/;
const dbHost = new URL(process.env.DATABASE_URL!).hostname;
if (!LOCAL.test(dbHost) || process.env.NODE_ENV === "production") {
  console.error("Refusé : DATABASE_URL n'est pas une base locale.");
  process.exit(1);
}
const blocked = new Set<string>();
const realConnect = net.Socket.prototype.connect;
net.Socket.prototype.connect = function (this: net.Socket, ...args: unknown[]) {
  const first = (Array.isArray(args[0]) ? args[0][0] : args[0]) as { host?: string } | number | string;
  const host = typeof first === "object" ? (first?.host ?? "localhost") : typeof args[1] === "string" ? args[1] : "localhost";
  if (!LOCAL.test(host)) {
    blocked.add(host);
    process.nextTick(() => this.destroy(new Error(`Connexion refusée pendant l'essai : ${host}`)));
    return this;
  }
  return (realConnect as (...a: unknown[]) => net.Socket).apply(this, args);
} as typeof net.Socket.prototype.connect;

const state = { headers: new Headers() };
const require = createRequire(import.meta.url);
const stub = (name: string, exports: Record<string, unknown>) => {
  const path = require.resolve(name);
  require.cache[path] = { id: path, filename: path, loaded: true, exports } as NodeJS.Module;
};
stub("next/headers", {
  headers: async () => state.headers,
  cookies: async () => ({ get: () => undefined, getAll: () => [], has: () => false, set() {}, delete() {} }),
});
stub("next/cache", { revalidatePath() {}, revalidateTag() {}, unstable_cache: (fn: unknown) => fn });

// ─── Scénario ────────────────────────────────────────────────────────
type Spot = { commune: string; quartier: string; avenue: string; lat: number; lng: number };
type Article = { title: string; category: string; price: number; image: string };

const SELLERS = {
  esther: {
    name: "Esther Lukau",
    shop: "TEST Élégance Gombe",
    type: "vetements",
    info: { speciality: "Robes et sacs" },
    currency: "USD",
    commissionBps: 1000,
    at: { commune: "Gombe", quartier: "Commerce", avenue: "Av. du Commerce 12", lat: -4.3033, lng: 15.3105 },
    articles: {
      robe: { title: "Robe portefeuille ceinturée", category: "Mode", price: 4650, image: "/uploads/Screenshot_20261019-151709.jpg" },
      sac: { title: "Sac bowling à motifs", category: "Mode", price: 4350, image: "/uploads/Screenshot_20261019-151840.jpg" },
    },
  },
  bienvenu: {
    name: "Bienvenu Mputu",
    shop: "TEST Techno Limete",
    type: "electronique",
    info: { speciality: "Téléviseurs" },
    currency: "USD",
    commissionBps: 500,
    at: { commune: "Limete", quartier: "Industriel", avenue: "7e Rue 45", lat: -4.358, lng: 15.345 },
    articles: {
      tv: { title: 'Smart TV 55" UHD 4K', category: "Tech", price: 42500, image: "/uploads/Screenshot_20261020-164632.jpg" },
      bureau: { title: "Chaise de bureau ergonomique", category: "Maison", price: 13800, image: "/uploads/Screenshot_20261020-164510.jpg" },
    },
  },
  chantal: {
    name: "Chantal Nsona",
    shop: "TEST Maison Masina",
    type: "meubles",
    info: { speciality: "Lits et tabourets" },
    currency: "USD",
    commissionBps: 800,
    at: { commune: "Masina", quartier: "Sans Fil", avenue: "Bd Lumumba 210", lat: -4.3836, lng: 15.3914 },
    articles: {
      tabouret: { title: "Tabouret de bar réglable", category: "Maison", price: 5600, image: "/uploads/Screenshot_20261020-164556.jpg" },
      lit: { title: "Lit superposé en métal", category: "Maison", price: 21100, image: "/uploads/Screenshot_20261020-164524.jpg" },
    },
  },
  dieudonne: {
    name: "Dieudonné Matadi",
    shop: "TEST Chic Ngaliema",
    type: "vetements",
    info: { speciality: "Ensembles et jeans" },
    currency: "USD",
    commissionBps: 0,
    at: { commune: "Ngaliema", quartier: "Binza Ozone", avenue: "Av. Nguma 88", lat: -4.3655, lng: 15.2487 },
    articles: {
      jean: { title: "Robe longue en jean oversize", category: "Mode", price: 4050, image: "/uploads/Screenshot_20261017-202928.jpg" },
      ensemble: { title: "Ensemble veste col contrasté et pantalon", category: "Mode", price: 4700, image: "/uploads/Screenshot_20261018-223710.jpg" },
    },
  },
  solange: {
    name: "Solange Kiala",
    shop: "TEST Marché Kimbanseke",
    type: "decoration",
    info: { speciality: "Petit mobilier" },
    // Prix en francs : le rapport les ramène en dollars.
    currency: "CDF",
    commissionBps: 0,
    at: { commune: "Kimbanseke", quartier: "Mokali", avenue: "Av. Mokali 31", lat: -4.4307, lng: 15.3977 },
    articles: {
      siege: { title: "Siège de comptoir réglable", category: "Maison", price: 12_000_000, image: "/uploads/Screenshot_20261020-164556.jpg" },
      fauteuil: { title: "Fauteuil de bureau ergonomique", category: "Maison", price: 31_200_000, image: "/uploads/Screenshot_20261020-164510.jpg" },
    },
  },
} satisfies Record<
  string,
  { name: string; shop: string; type: string; info: object; currency: string; commissionBps: number; at: Spot; articles: Record<string, Article> }
>;
type SellerKey = keyof typeof SELLERS;

const BUYERS = {
  sarah: { name: "Sarah Ilunga", depositCents: 20000, at: { commune: "Bandalungwa", quartier: "Makelele", avenue: "Av. Kimbondo 14", lat: -4.3392, lng: 15.2806 } },
  jonathan: { name: "Jonathan Beya", depositCents: 40000, at: { commune: "Lemba", quartier: "Salongo", avenue: "Av. By-Pass 77", lat: -4.3937, lng: 15.3176 } },
  mireille: { name: "Mireille Tshibola", depositCents: 30000, at: { commune: "Ndjili", quartier: "Quartier 7", avenue: "Av. Luemba 9", lat: -4.4057, lng: 15.3724 } },
  herve: { name: "Hervé Mbuyi", depositCents: 60000, at: { commune: "Matete", quartier: "Maï-Ndombe", avenue: "Av. Lunda 23", lat: -4.3886, lng: 15.3457 } },
  clarisse: { name: "Clarisse Ngalula", depositCents: 30000, at: { commune: "Kintambo", quartier: "Jamaïque", avenue: "Av. Kasa-Vubu 130", lat: -4.3286, lng: 15.2721 } },
  tresor: { name: "Trésor Kabongo", depositCents: 40000, at: { commune: "Nsele", quartier: "Bibwa", avenue: "Route de Maluku 4", lat: -4.3893, lng: 15.4927 } },
} satisfies Record<string, { name: string; depositCents: number; at: Spot }>;
type BuyerKey = keyof typeof BUYERS;

/** Clients devenus promoteurs, et les Business dont ils présentent les articles. */
const PROMOTERS = {
  alice: { name: "Alice Mwamba", shops: ["esther", "bienvenu"] },
  fiston: { name: "Fiston Lelo", shops: ["bienvenu", "chantal"] },
  naomie: { name: "Naomie Kapinga", shops: ["esther", "chantal"] },
} satisfies Record<string, { name: string; shops: SellerKey[] }>;
type PromoterKey = keyof typeof PROMOTERS;

type Sale = {
  buyer: BuyerKey;
  shop: SellerKey;
  article: string;
  mode: "PICKUP" | "DELIVERY";
  via?: PromoterKey;
  /** Payée, le client n'est pas encore venu : rien n'est encore versé. */
  waiting?: boolean;
};
const SALES: Sale[] = [
  { buyer: "sarah", shop: "esther", article: "robe", mode: "PICKUP", via: "alice" },
  { buyer: "jonathan", shop: "esther", article: "sac", mode: "DELIVERY", via: "naomie" },
  { buyer: "mireille", shop: "bienvenu", article: "bureau", mode: "PICKUP" },
  { buyer: "herve", shop: "bienvenu", article: "tv", mode: "DELIVERY", via: "fiston" },
  { buyer: "tresor", shop: "bienvenu", article: "bureau", mode: "DELIVERY", via: "alice" },
  { buyer: "sarah", shop: "chantal", article: "tabouret", mode: "DELIVERY", via: "naomie" },
  { buyer: "jonathan", shop: "chantal", article: "lit", mode: "PICKUP", via: "fiston" },
  { buyer: "clarisse", shop: "dieudonne", article: "ensemble", mode: "PICKUP" },
  { buyer: "mireille", shop: "dieudonne", article: "jean", mode: "DELIVERY" },
  { buyer: "herve", shop: "solange", article: "siege", mode: "PICKUP" },
  { buyer: "clarisse", shop: "solange", article: "fauteuil", mode: "DELIVERY" },
  { buyer: "tresor", shop: "esther", article: "robe", mode: "PICKUP", waiting: true },
];

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = any;
type Who = { id: string; token: string; ip: string; device: string };
type Handler = (req: Request, ctx: { params: Promise<Record<string, string>> }) => Promise<Response | undefined>;

async function call(
  handler: unknown,
  who: Who | null,
  method: string,
  path: string,
  body?: object,
  { params = {}, headers = {}, want = [200, 201] }: { params?: Record<string, string>; headers?: Record<string, string>; want?: number[] } = {},
): Promise<Json> {
  state.headers = new Headers({
    origin: BASE,
    host: "localhost:3000",
    "x-forwarded-for": who?.ip ?? `10.${[...randomBytes(3)].join(".")}`,
    "x-shipshop-install-id": who?.device ?? randomUUID(),
    ...(who?.token ? { authorization: `Bearer ${who.token}` } : {}),
    ...(body ? { "content-type": "application/json" } : {}),
    ...headers,
  });
  const req = new Request(`${BASE}${path}`, { method, headers: state.headers, ...(body ? { body: JSON.stringify(body) } : {}) });
  const res = (await (handler as Handler)(req, { params: Promise.resolve(params) }))!;
  const text = await res.text();
  if (!want.includes(res.status)) throw new Error(`${method} ${path} → ${res.status} ${text.slice(0, 300)}`);
  return JSON.parse(text);
}

async function seed() {
  const { prisma } = await import("../src/lib/prisma");
  const auth = await import("../src/app/api/auth/[...all]/route");
  const onboard = await import("../src/app/api/seller/onboard/route");
  const products = await import("../src/app/api/products/route");
  const commission = await import("../src/app/api/shops/creator-commission/route");
  const deposit = await import("../src/app/api/wallet/deposit/route");
  const pin = await import("../src/app/api/wallet/pin/route");
  const challenge = await import("../src/app/api/wallet/challenge/route");
  const cart = await import("../src/app/api/cart/route");
  const checkout = await import("../src/app/api/cart/checkout/route");
  const label = await import("../src/app/api/orders/[id]/parcel-label/route");
  const stage = await import("../src/app/api/courier/jobs/[orderId]/stage/route");
  const pickupScan = await import("../src/app/api/courier/pickup-scan/route");
  const handover = await import("../src/app/api/orders/confirm-handover/route");
  const receipt = await import("../src/app/api/orders/[id]/confirm-receipt/route");
  const wish = await import("../src/app/api/growth/creator/shops/route");
  const answer = await import("../src/app/api/shops/[slug]/promoters/[id]/route");
  const visits = await import("../src/app/api/growth/creator/visits/route");

  if (await prisma.user.count({ where: { email: { endsWith: `@${DOMAIN}` } } })) {
    throw new Error("Données déjà présentes : lance d'abord avec --remove.");
  }

  const signUp = async (key: string, name: string): Promise<Who> => {
    const who = { id: "", token: "", ip: `10.${[...randomBytes(3)].join(".")}`, device: `essai-${key}-${randomUUID()}` };
    const made = await call(auth.POST, who, "POST", "/api/auth/sign-up/email", {
      name,
      email: `${key}@${DOMAIN}`,
      password: PASSWORD,
      country: "CD",
      dateOfBirth: "1994-06-15",
      acceptedTerms: true,
    });
    // Le lien de confirmation n'est pas envoyé : adresse validée à la main.
    await prisma.user.update({ where: { id: made.user.id }, data: { emailVerified: true } });
    return { ...who, id: made.user.id, token: made.token };
  };

  console.log("Vendeurs et Business");
  const sellers = {} as Record<SellerKey, Who & { shopId: string; slug: string; items: Record<string, string> }>;
  for (const key of Object.keys(SELLERS) as SellerKey[]) {
    const plan = SELLERS[key];
    const who = await signUp(key, plan.name);
    const { shop } = await call(onboard.POST, who, "POST", "/api/seller/onboard", {
      shopName: plan.shop,
      description: "Business d'essai.",
      currency: plan.currency,
      fxConfirmed: true,
      cityId: "CD-KINSHASA",
      commune: plan.at.commune,
      quartier: plan.at.quartier,
      address: plan.at.avenue,
      lat: plan.at.lat,
      lng: plan.at.lng,
      alwaysOpen: true,
      businessTypeId: plan.type,
      businessInfo: plan.info,
    });
    const items: Record<string, string> = {};
    for (const [name, article] of Object.entries(plan.articles) as [string, Article][]) {
      const made = await call(products.POST, who, "POST", "/api/products", {
        shopId: shop.id,
        title: article.title,
        description: "Article d'essai.",
        priceCents: article.price,
        currency: plan.currency,
        quantity: 10,
        category: article.category,
        images: [article.image],
        status: "ACTIVE",
      });
      items[name] = made.product.id;
    }
    if (plan.commissionBps) {
      await call(commission.PUT, who, "PUT", "/api/shops/creator-commission", { shopId: shop.id, creatorCommissionBps: plan.commissionBps });
    }
    sellers[key] = { ...who, shopId: shop.id, slug: shop.slug, items };
    console.log(`  ✓ ${plan.shop} (${plan.at.commune}) — ${Object.keys(items).length} articles`);
  }

  console.log("Acheteurs : dépôt simulé et code PIN");
  const buyers = {} as Record<BuyerKey, Who>;
  for (const key of Object.keys(BUYERS) as BuyerKey[]) {
    const plan = BUYERS[key];
    const who = await signUp(key, plan.name);
    const opened = await call(deposit.POST, who, "POST", "/api/wallet/deposit", {
      action: "initiate",
      amountCents: plan.depositCents,
      provider: "MPESA",
      phone: "+243700000001",
      currency: "USD",
      idempotencyKey: `essai-depot-${who.id}`,
    });
    const txn = await prisma.walletTransaction.findFirstOrThrow({ where: { type: "DEPOSIT", status: "PENDING", wallet: { userId: who.id } } });
    if (!opened) throw new Error("dépôt non ouvert");
    await call(deposit.POST, who, "POST", "/api/wallet/deposit", { action: "confirm", transactionId: txn.id });
    await call(pin.POST, who, "POST", "/api/wallet/pin", { pin: PIN, confirmPin: PIN, currentPassword: PASSWORD });
    buyers[key] = who;
    console.log(`  ✓ ${plan.name} (${plan.at.commune})`);
  }

  console.log("Promoteurs ShopCreator");
  const promoters = {} as Record<PromoterKey, Who>;
  for (const key of Object.keys(PROMOTERS) as PromoterKey[]) {
    const plan = PROMOTERS[key];
    const who = await signUp(key, plan.name);
    for (const shopKey of plan.shops) {
      const shop = sellers[shopKey];
      await call(wish.POST, who, "POST", "/api/growth/creator/shops", { shopId: shop.shopId });
      const row = await prisma.shopPromoter.findUniqueOrThrow({ where: { shopId_userId: { shopId: shop.shopId, userId: who.id } } });
      await call(answer.PATCH, shop, "PATCH", `/api/shops/${shop.slug}/promoters/${row.id}`, { decision: "ACCEPTED" }, { params: { slug: shop.slug, id: row.id } });
    }
    promoters[key] = who;
    console.log(`  ✓ ${plan.name} : accord de ${plan.shops.map((s) => SELLERS[s].shop).join(" et ")}`);
  }

  /** Session d'un livreur d'essai existant, effacée à la fin. */
  const riders = new Map<string, Who>();
  const riderOf = async (courierId: string) => {
    const known = riders.get(courierId);
    if (known) return known;
    const courier = await prisma.courier.findUniqueOrThrow({ where: { id: courierId }, select: { userId: true, name: true } });
    if (!courier.userId) throw new Error(`Livreur sans compte : ${courier.name}`);
    const token = `essai-${randomBytes(24).toString("hex")}`;
    await prisma.session.create({ data: { userId: courier.userId, token, expiresAt: new Date(Date.now() + 3_600_000) } });
    const who = { id: courier.userId, token, ip: `10.${[...randomBytes(3)].join(".")}`, device: `essai-${courierId}` };
    riders.set(courierId, who);
    return who;
  };

  console.log("Achats");
  try {
    for (const [index, sale] of SALES.entries()) {
      const buyer = buyers[sale.buyer];
      const shop = sellers[sale.shop];
      const productId = shop.items[sale.article]!;
      const at = BUYERS[sale.buyer].at;
      if (sale.via) {
        const seen = await call(visits.POST, buyer, "POST", "/api/growth/creator/visits", { productId, code: promoters[sale.via].id, ageMs: 60_000 });
        if (!seen.counted) throw new Error("lien de promoteur non compté");
      }
      await call(cart.POST, buyer, "POST", "/api/cart", { productId, quantity: 1 });
      const body = {
        fulfillmentType: sale.mode,
        contactPhone: `+24370000${String(1000 + index).padStart(4, "0")}`,
        idempotencyKey: `essai-achat-${randomUUID()}`,
        ...(sale.mode === "DELIVERY"
          ? {
              deliveryCityId: "CD-KINSHASA",
              deliveryCity: "Kinshasa",
              deliveryCommune: at.commune,
              deliveryQuartier: at.quartier,
              deliveryAvenue: at.avenue,
              deliveryLat: at.lat,
              deliveryLng: at.lng,
            }
          : {}),
      };
      const opened = await call(challenge.POST, buyer, "POST", "/api/wallet/challenge", {
        path: "/api/cart/checkout",
        body,
        // Comme l'application : un plafond par monnaie du panier.
        amounts: [
          { currency: "USD", amountCents: 10_000_000 },
          { currency: "CDF", amountCents: 1_000_000_000 },
        ],
      });
      const paid = await call(checkout.POST, buyer, "POST", "/api/cart/checkout", body, {
        headers: { "x-payment-challenge": opened.challengeId, "x-wallet-pin": PIN },
      });
      const orderId: string = paid.orders[0].id;
      const params = { id: orderId, orderId };
      const qrPayload = (await prisma.pickupReceipt.findUniqueOrThrow({ where: { orderId } })).qrPayload;
      let done = "payée, en attente du retrait";
      if (sale.mode === "PICKUP" && !sale.waiting) {
        await call(handover.POST, shop, "POST", "/api/orders/confirm-handover", { qrPayload });
        await call(receipt.POST, buyer, "POST", `/api/orders/${orderId}/confirm-receipt`, {}, { params });
        done = "retirée au Business";
      }
      if (sale.mode === "DELIVERY") {
        const { label: parcel } = await call(label.POST, shop, "POST", `/api/orders/${orderId}/parcel-label`, { ready: true }, { params });
        const { courierId, courier } = await prisma.order.findUniqueOrThrow({
          where: { id: orderId },
          select: { courierId: true, courier: { select: { name: true } } },
        });
        if (!courierId) throw new Error("aucun livreur affecté");
        const rider = await riderOf(courierId);
        const step = (action: string, spot?: Spot) =>
          call(stage.POST, rider, "POST", `/api/courier/jobs/${orderId}/stage`, { action, ...(spot ? { lat: spot.lat, lng: spot.lng } : {}) }, { params });
        const from = SELLERS[sale.shop].at;
        await step("accept");
        await step("arrive_store", from);
        await call(pickupScan.POST, rider, "POST", "/api/courier/pickup-scan", { scan: parcel.code, confirm: true, lat: from.lat, lng: from.lng });
        await step("start", from);
        await step("arrive", at);
        await call(handover.POST, rider, "POST", "/api/orders/confirm-handover", { qrPayload });
        await step("deliver", at);
        await call(receipt.POST, buyer, "POST", `/api/orders/${orderId}/confirm-receipt`, {}, { params });
        done = `livrée à ${at.commune} par ${courier?.name}`;
      }
      console.log(
        `  ✓ ${String(index + 1).padStart(2)}. ${BUYERS[sale.buyer].name} → ${SELLERS[sale.shop].shop} : ${done}${sale.via ? ` (lien de ${PROMOTERS[sale.via].name})` : ""}`,
      );
    }
  } finally {
    await prisma.session.deleteMany({ where: { token: { in: [...riders.values()].map((who) => who.token) } } });
  }
  // Notifications lancées en arrière-plan : on les laisse finir.
  await new Promise((resolve) => setTimeout(resolve, 3000));
}

async function remove() {
  const { prisma } = await import("../src/lib/prisma");
  const mine = { email: { endsWith: `@${DOMAIN}` } };
  const users = (await prisma.user.findMany({ where: mine, select: { id: true } })).map((row) => row.id);
  const shops = (await prisma.shop.findMany({ where: { ownerUserId: { in: users } }, select: { id: true } })).map((row) => row.id);
  const orders = (
    await prisma.order.findMany({ where: { OR: [{ buyerId: { in: users } }, { shopId: { in: shops } }] }, select: { id: true } })
  ).map((row) => row.id);
  // Les frais de dépôt ne sont reliés à leur compte que par le journal.
  const audits = await prisma.paymentAudit.findMany({
    where: { actorUserId: { in: users }, action: { startsWith: "PLATFORM_FEE_" } },
    select: { detail: true },
  });
  const feeIds = audits.flatMap((row) => {
    const id = (row.detail as { feeId?: unknown } | null)?.feeId;
    return typeof id === "string" ? [id] : [];
  });
  await prisma.$transaction(
    async (tx) => {
      const fees = await tx.platformFee.findMany({ where: { OR: [{ orderId: { in: orders } }, { id: { in: feeIds } }] } });
      // La caisse de la plateforme revient à ce qu'elle était.
      for (const fee of fees.filter((row) => !row.reversedAt)) {
        const key = fee.currency === "CDF" ? "cdfCents" : fee.currency === "KW" ? "kwCents" : "usdCents";
        await tx.platformTreasury.update({ where: { id: "chipshop" }, data: { [key]: { decrement: fee.amountCents } } });
      }
      for (const fee of fees) await tx.paymentAudit.deleteMany({ where: { detail: { path: ["feeId"], equals: fee.id } } });
      await tx.platformFee.deleteMany({ where: { id: { in: fees.map((row) => row.id) } } });
      await tx.paymentAudit.deleteMany({ where: { actorUserId: { in: users } } });
      await tx.courierCompanyEntry.deleteMany({ where: { orderId: { in: orders } } });
      // Avis reçus par les livreurs et leurs sociétés pour ces commandes.
      for (const orderId of orders) {
        const about = { data: { path: ["orderId"], equals: orderId } };
        await tx.appNotice.deleteMany({ where: about });
        await tx.notificationJob.deleteMany({ where: about });
      }
      await tx.order.deleteMany({ where: { id: { in: orders } } });
      await tx.deliveryMission.deleteMany({ where: { buyerId: { in: users } } });
      await tx.product.deleteMany({ where: { shopId: { in: shops } } });
      await tx.shop.deleteMany({ where: { id: { in: shops } } });
      await tx.user.deleteMany({ where: { id: { in: users } } });
    },
    { timeout: 60_000, maxWait: 15_000 },
  );
  console.log(`Retirés : ${users.length} comptes, ${shops.length} Business, ${orders.length} commandes.`);
}

const removing = process.argv.includes("--remove");
(removing ? remove() : seed())
  .then(() => {
    if (!removing) console.log(`Mot de passe de tous les comptes : ${PASSWORD} · code PIN des acheteurs : ${PIN}`);
    if (blocked.size) console.log(`Connexions extérieures refusées : ${[...blocked].join(", ")}`);
    process.exit(0);
  })
  .catch((error) => {
    console.error(error);
    if (blocked.size) console.log(`Connexions extérieures refusées : ${[...blocked].join(", ")}`);
    process.exit(1);
  });
