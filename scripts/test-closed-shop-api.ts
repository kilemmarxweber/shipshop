/**
 * Un article a toujours une boutique, et une boutique fermée (désactivée ou
 * suspendue) ne publie, n'affiche et ne vend plus.
 * Base de TEST et serveur lancé sur cette base.
 *
 *   DATABASE_URL=<base de test> BASE_URL=http://localhost:3000 \
 *     node --import tsx scripts/test-closed-shop-api.ts
 */
import assert from "node:assert/strict";
import { paidPath, payCart } from "./pay-cart";

const BASE = process.env.BASE_URL ?? "http://localhost:3100";
const dbName = (() => {
  try {
    return new URL(process.env.DATABASE_URL ?? "").pathname.replace(/^\//, "");
  } catch {
    return "";
  }
})();
if (!/test|_check$/i.test(dbName)) {
  console.error("Refus : ce test écrit des données, il faut une base de test (nom *_check ou *test*).");
  process.exit(2);
}

async function main() {
  const { prisma } = await import("../src/lib/prisma");
  const { ensureOccasionShop } = await import("../src/lib/occasion-shop");
  const tag = `ferme-${Date.now().toString(36)}`;
  let failed = 0;
  async function step(name: string, fn: () => Promise<void>) {
    try {
      await fn();
      console.log(`  ✓ ${name}`);
    } catch (error) {
      failed += 1;
      console.log(`  ✗ ${name}\n      ${error instanceof Error ? error.message : error}`);
    }
  }

  async function request(cookie: string, method: string, path: string, body?: unknown) {
    const response = await fetch(`${BASE}${path}`, {
      method,
      headers: { cookie, origin: BASE, ...(body ? { "content-type": "application/json" } : {}) },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(120_000),
    });
    const text = await response.text();
    let data: unknown = {};
    try {
      data = JSON.parse(text);
    } catch {
      /* page HTML ou XML */
    }
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return { status: response.status, data: data as any, text };
  }

  async function mkUser(role: string) {
    const res = await fetch(`${BASE}/api/auth/sign-up/email`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: BASE },
      body: JSON.stringify({ name: `${tag} ${role}`, email: `${tag}-${role}@test.local`, password: "Test-only-9x!kv" }),
    });
    assert.ok(res.ok, `inscription ${role} : ${res.status}`);
    const cookie = res.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
    const { user } = (await res.json()) as { user: { id: string } };
    await prisma.user.update({ where: { id: user.id }, data: { emailVerified: true } });
    const wallet = { currency: "USD", balanceCents: 100_000, usdCents: 100_000, buyerUsdCents: 100_000 };
    await prisma.wallet.upsert({ where: { userId: user.id }, create: { userId: user.id, ...wallet }, update: wallet });
    return { id: user.id, raw: (method: string, path: string, body?: unknown) =>
        paidPath(method, path)
          ? payCart(BASE, { cookie }, user.id, body as object, path)
          : request(cookie, method, path, body) };
  }
  const anon = (path: string) => request("", "GET", path);

  console.log(`Boutiques fermées — base ${dbName}, serveur ${BASE}`);
  const seller = await mkUser("seller");
  const buyer = await mkUser("buyer");
  const org = await prisma.organization.create({ data: { name: tag, slug: tag } });
  await prisma.member.create({ data: { userId: seller.id, organizationId: org.id, role: "owner" } });
  const shop = await prisma.shop.create({
    data: { organizationId: org.id, name: `${tag} shop`, slug: `${tag}-shop`, ownerUserId: seller.id, alwaysOpen: true },
  });
  const draft = { title: `${tag} robe`, priceCents: 1000, category: "mode", status: "ACTIVE", quantity: 5 };
  const setShop = (data: { isActive: boolean; suspendedAt: Date | null }) =>
    prisma.shop.update({ where: { id: shop.id }, data });
  const inFeed = async (path: string, id: string) =>
    ((await anon(path)).data.products as { id: string }[]).some((p) => p.id === id);
  let productId = "";
  let hiddenId = "";

  await step("la base refuse un article sans boutique", async () => {
    await assert.rejects(
      prisma.product.create({ data: { shopId: "boutique-inconnue", title: tag, priceCents: 100, category: "mode" } }),
    );
  });

  await step("création sans boutique : refusée avec un message lisible", async () => {
    const res = await seller.raw("POST", "/api/products", draft);
    assert.equal(res.status, 400);
    assert.equal(res.data.error, "Choisissez la boutique de l’article");
  });

  await step("boutique inconnue : refusée", async () => {
    const res = await seller.raw("POST", "/api/products", { ...draft, shopId: "boutique-inconnue" });
    assert.equal(res.status, 404);
    assert.equal(res.data.error, "Boutique introuvable");
  });

  await step("boutique ouverte : publication, fil et panier fonctionnent", async () => {
    const res = await seller.raw("POST", "/api/products", { ...draft, shopId: shop.id });
    assert.equal(res.status, 201, res.data.error);
    productId = res.data.product.id;
    const other = await seller.raw("POST", "/api/products", { ...draft, shopId: shop.id, title: `${tag} sac`, status: "DRAFT" });
    hiddenId = other.data.product.id;
    assert.ok(await inFeed(`/api/products?q=${tag}`, productId), "absent de la recherche");
    assert.ok(await inFeed("/api/products/latest", productId), "absent des nouveautés");
    assert.equal((await buyer.raw("POST", "/api/cart", { productId, quantity: 1 })).status, 201);
  });

  await setShop({ isActive: false, suspendedAt: new Date() });

  await step("suspendue : rien dans le fil, la recherche, les nouveautés ni la fiche", async () => {
    assert.ok(!(await inFeed(`/api/products?q=${tag}`, productId)), "encore dans la recherche");
    assert.ok(!(await inFeed(`/api/products?shopId=${shop.id}&limit=20`, productId)), "encore dans la boutique");
    assert.ok(!(await inFeed("/api/products/latest", productId)), "encore dans les nouveautés");
    assert.equal((await anon(`/api/products/${productId}`)).status, 404);
    assert.equal((await anon(`/api/stories?shopId=${shop.id}`)).status, 404);
    assert.ok(!(await anon("/sitemap.xml")).text.includes(productId), "encore dans le sitemap");
    const page = (await anon(`/product/${productId}`)).text;
    assert.ok(!page.includes(`${tag} robe`), "titre encore dans l'aperçu de partage");
  });

  await step("suspendue : le vendeur voit toujours sa fiche", async () => {
    assert.equal((await seller.raw("GET", `/api/products/${productId}`)).status, 200);
  });

  await step("suspendue : ni nouvel article, ni remise en vente", async () => {
    const create = await seller.raw("POST", "/api/products", { ...draft, shopId: shop.id });
    assert.equal(create.status, 409);
    assert.equal(create.data.code, "SHOP_CLOSED");
    assert.match(create.data.error, /suspendue/);
    const one = await seller.raw("PATCH", `/api/products/${hiddenId}`, { status: "ACTIVE" });
    assert.equal(one.status, 409, one.data.error);
    const bulk = await seller.raw("PATCH", "/api/products", { action: "activate_products", productIds: [hiddenId] });
    assert.equal(bulk.status, 409, bulk.data.error);
    const row = await prisma.product.findUniqueOrThrow({ where: { id: hiddenId }, select: { status: true } });
    assert.equal(row.status, "DRAFT");
  });

  await step("suspendue : ni ajout au panier, ni paiement, ni commande directe", async () => {
    const before = (await prisma.wallet.findUniqueOrThrow({ where: { userId: buyer.id } })).balanceCents;
    assert.equal((await buyer.raw("POST", "/api/cart", { productId, quantity: 1 })).status, 400);
    const buy = { fulfillmentType: "PICKUP", contactPhone: "+243970000001" };
    const cart = await buyer.raw("POST", "/api/cart/checkout", { ...buy, idempotencyKey: `${tag}-panier` });
    assert.equal(cart.status, 400);
    assert.match(cart.data.error, /n’accepte pas d’achat/);
    const direct = await buyer.raw("POST", "/api/orders", { ...buy, productId, idempotencyKey: `${tag}-direct` });
    assert.equal(direct.status, 400, direct.data.error);
    const after = (await prisma.wallet.findUniqueOrThrow({ where: { userId: buyer.id } })).balanceCents;
    assert.equal(after, before);
    assert.equal(await prisma.order.count({ where: { buyerId: buyer.id } }), 0);
  });

  await step("suspendue : impossible d'ouvrir une autre boutique pour contourner", async () => {
    for (const [path, body] of [
      ["/api/shops", { name: `${tag} bis` }],
      ["/api/seller/onboard", { shopName: `${tag} ter` }],
    ] as const) {
      const res = await seller.raw("POST", path, body);
      assert.equal(res.status, 403, `${path} : ${res.status} ${res.data.error ?? ""}`);
      assert.equal(res.data.code, "SHOP_CLOSED");
    }
    await assert.rejects(ensureOccasionShop(seller.id, "Test"), /suspendue/);
    assert.equal(await prisma.shop.count({ where: { ownerUserId: seller.id } }), 1);
  });

  await setShop({ isActive: false, suspendedAt: null });

  await step("désactivée : le message le dit", async () => {
    const res = await seller.raw("POST", "/api/products", { ...draft, shopId: shop.id });
    assert.equal(res.status, 409);
    assert.match(res.data.error, /désactivée/);
  });

  await step("désactivée : le vendeur ne peut pas en ouvrir une autre", async () => {
    for (const [path, body] of [
      ["/api/shops", { name: `${tag} bis` }],
      ["/api/seller/onboard", { shopName: `${tag} ter` }],
    ] as const) {
      const res = await seller.raw("POST", path, body);
      assert.equal(res.status, 403, `${path} : ${res.status} ${res.data.error ?? ""}`);
      assert.match(res.data.error, /désactivée : tu ne peux pas en ouvrir une autre/);
    }
    await assert.rejects(ensureOccasionShop(seller.id, "Test"), /désactivée/);
    assert.equal(await prisma.shop.count({ where: { ownerUserId: seller.id } }), 1);
  });

  await step("un autre vendeur, sans boutique fermée, n'est pas bloqué", async () => {
    const res = await buyer.raw("POST", "/api/seller/onboard", { shopName: `${tag} libre` });
    assert.notEqual(res.status, 403, res.data.error);
  });

  // La réactivation par l'équipe ne vide pas suspendedAt : seul isActive compte.
  await setShop({ isActive: true, suspendedAt: new Date() });

  await step("réactivée : l'article revient et la publication reprend", async () => {
    assert.ok(await inFeed(`/api/products?q=${tag}`, productId), "absent de la recherche");
    assert.equal((await anon(`/api/products/${productId}`)).status, 200);
    assert.ok((await anon("/sitemap.xml")).text.includes(productId), "absent du sitemap");
    assert.equal((await seller.raw("PATCH", `/api/products/${hiddenId}`, { status: "ACTIVE" })).status, 200);
  });

  await step("réactivée : le vendeur peut de nouveau ouvrir une boutique", async () => {
    const res = await seller.raw("POST", "/api/seller/onboard", { shopName: `${tag} quater` });
    assert.notEqual(res.status, 403, res.data.error);
  });

  await prisma.$disconnect();
  console.log(failed ? `${failed} échec(s)` : "Tout est bon.");
  process.exit(failed ? 1 : 0);
}

void main();
