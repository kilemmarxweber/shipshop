/**
 * ShopCreator — vraies routes appelées sans serveur, vrai paiement et vraie
 * remise, sur une base de TEST :
 * ouvertures de liens (refus, doublons), attribution au paiement (dernier
 * lien, 7 jours, lien falsifié ignoré), taux figé jusqu'à la remise, gains,
 * accord du Business pour les lives, live d'un promoteur.
 *
 * Refuse de tourner si le nom de la base ne contient pas « test ».
 *
 *   DATABASE_URL=<base de test> node --import tsx scripts/test-creator.ts
 */
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { createRequire } from "node:module";
import type { Prisma } from "../src/generated/prisma/client";

const dbName = (() => {
  try {
    return new URL(process.env.DATABASE_URL ?? "").pathname.replace(/^\//, "");
  } catch {
    return "";
  }
})();
if (!/test/i.test(dbName)) {
  console.error("Refus : ce test écrit des données, il faut une base de test (nom *test*).");
  process.exit(2);
}
process.env.BETTER_AUTH_SECRET ||= randomBytes(32).toString("hex");
// Une adresse privée par passage : la limite anti-abus ne se cumule pas.
process.env.TRUST_PROXY = "1";
const clientIp = `10.${[...randomBytes(3)].join(".")}`;

const testState = { headers: new Headers() };
const require = createRequire(import.meta.url);
const stub = (name: string, exports: Record<string, unknown>) => {
  const path = require.resolve(name);
  require.cache[path] = { id: path, filename: path, loaded: true, exports } as NodeJS.Module;
};
stub("next/headers", {
  headers: async () => testState.headers,
  cookies: async () => ({ get: () => undefined, getAll: () => [], has: () => false, set() {}, delete() {} }),
});
stub("next/cache", { revalidatePath() {}, revalidateTag() {}, unstable_cache: (fn: unknown) => fn });

async function main() {
  const { prisma } = await import("../src/lib/prisma");
  const checkout = await import("../src/lib/checkout");
  const { walletCents } = await import("../src/lib/money");
  const { resolveLiveShop } = await import("../src/lib/growth/live-shop");
  const visits = await import("../src/app/api/growth/creator/visits/route");
  const products = await import("../src/app/api/growth/creator/products/route");
  const earnings = await import("../src/app/api/growth/creator/earnings/route");
  const promoShops = await import("../src/app/api/growth/creator/shops/route");
  const promoShop = await import("../src/app/api/growth/creator/shops/[shopId]/route");
  const promoters = await import("../src/app/api/shops/[slug]/promoters/route");
  const promoter = await import("../src/app/api/shops/[slug]/promoters/[id]/route");
  const lives = await import("../src/app/api/growth/lives/route");
  const livePromo = await import("../src/app/api/growth/lives/[id]/promo/route");
  const growthMe = await import("../src/app/api/growth/me/route");
  const profile = await import("../src/app/api/profile/route");

  const tag = `cre${Date.now().toString(36)}`;
  const results: { name: string; ok: boolean }[] = [];
  async function step(name: string, fn: () => Promise<void>) {
    try {
      await fn();
      results.push({ name, ok: true });
      console.log(`  ✓ ${name}`);
    } catch (error) {
      results.push({ name, ok: false });
      console.log(`  ✗ ${name}\n      ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  const tx = <T,>(fn: (t: Prisma.TransactionClient) => Promise<T>) =>
    prisma.$transaction(fn, { timeout: 30_000, maxWait: 15_000 });

  // ─── Données ───────────────────────────────────────────────────────
  let phoneSeq = Math.floor(Math.random() * 9_000_000);
  const mkUser = async (role: string, cents = 0) => {
    phoneSeq += 1;
    const user = await prisma.user.create({
      data: {
        name: `${tag} ${role}`,
        email: `${tag}-${role}@test.local`,
        emailVerified: true,
        phone: `+24397${String(phoneSeq).padStart(7, "0")}`,
      },
    });
    await prisma.wallet.create({
      data: { userId: user.id, currency: "USD", balanceCents: cents, usdCents: cents, buyerUsdCents: cents },
    });
    const token = randomBytes(24).toString("hex");
    await prisma.session.create({ data: { userId: user.id, token, expiresAt: new Date(Date.now() + 3_600_000) } });
    return { ...user, token };
  };
  const mkShop = async (owner: { id: string }, name: string) => {
    const org = await prisma.organization.create({ data: { name: `${tag}-${name}`, slug: `${tag}-${name}` } });
    await prisma.member.create({ data: { userId: owner.id, organizationId: org.id, role: "owner" } });
    return prisma.shop.create({
      data: { organizationId: org.id, ownerUserId: owner.id, name: `${tag} ${name}`, slug: `${tag}-${name}`, isActive: true },
    });
  };
  const seller = await mkUser("seller");
  const manager = await mkUser("manager");
  const promoterX = await mkUser("promoX");
  const promoterY = await mkUser("promoY");
  const buyer = await mkUser("buyer", 1_000_000);
  const outsider = await mkUser("outsider");
  const seller2 = await mkUser("seller2");
  const shop = await mkShop(seller, "a");
  const otherShop = await mkShop(seller2, "b");
  await prisma.shopMember.create({
    data: { shopId: shop.id, userId: manager.id, role: "MANAGER", status: "ACTIVE", acceptedAt: new Date() },
  });
  const mkProduct = (shopId: string, title: string, bps: number) =>
    prisma.product.create({
      data: {
        shopId,
        title: `${tag} ${title}`,
        priceCents: 5000,
        currency: "USD",
        category: "mode",
        quantity: 50,
        status: "ACTIVE",
        creatorCommissionBps: bps,
      },
    });
  const bag = await mkProduct(shop.id, "sac", 1000); // 10 %
  const plain = await mkProduct(shop.id, "sans commission", 0);
  const shoe = await mkProduct(otherShop.id, "chaussure", 2000);

  type Json = Record<string, unknown>;
  async function call(
    handler: (req: Request, ctx: { params: Promise<Record<string, string>> }) => Promise<Response>,
    { method = "GET", path = "/", body, token, params = {} }: { method?: string; path?: string; body?: unknown; token?: string; params?: Record<string, string> },
  ) {
    testState.headers = new Headers({
      "x-forwarded-for": clientIp,
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...(body !== undefined ? { "content-type": "application/json" } : {}),
    });
    const req = new Request(`http://localhost${path}`, {
      method,
      headers: testState.headers,
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
    const res = await handler(req, { params: Promise.resolve(params) });
    return { status: res.status, json: (await res.json()) as Json };
  }
  const visit = (token: string, body: Json) =>
    call(visits.POST as never, { method: "POST", path: "/api/growth/creator/visits", token, body });
  const buy = (productId: string, attributedCreatorId?: string) =>
    tx((t) =>
      checkout.purchaseProduct(
        t,
        buyer.id,
        productId,
        { fulfillmentType: "PICKUP", contactPhone: "+243810000009" },
        // Ce qu'un client falsifié enverrait : le serveur ne le lit pas.
        attributedCreatorId ? { attributedCreatorId } : undefined,
      ),
    );
  const orderOf = (result: unknown) => {
    const id = (result as { order?: { id: string }; id?: string }).order?.id ?? (result as { id?: string }).id;
    assert.ok(id, "commande créée");
    return prisma.order.findUniqueOrThrow({ where: { id } });
  };
  const handOver = (orderId: string) =>
    tx(async (t) => {
      await t.pickupReceipt.update({ where: { orderId }, data: { scannedAt: new Date(), redeemedAt: new Date() } });
      await t.order.update({ where: { id: orderId }, data: { status: "PICKED_UP" } });
      await checkout.releaseEscrowToSeller(t, orderId);
    });
  const usd = async (userId: string) => walletCents(await prisma.wallet.findUniqueOrThrow({ where: { userId } }), "USD");
  const code = (user: { id: string }) => user.id;

  // ─── Ouvertures de liens ───────────────────────────────────────────
  await step("ouverture sans compte : 401", async () => {
    const res = await visit("", { productId: bag.id, code: code(promoterX) });
    assert.equal(res.status, 401);
  });

  await step("corps invalide (code ET live) : 400", async () => {
    const res = await visit(buyer.token, { productId: bag.id, code: code(promoterX), liveId: "x" });
    assert.equal(res.status, 400);
  });

  await step("lien refusé : code inconnu, sans commission, soi-même, vendeur, équipier", async () => {
    const cases: [string, Json, string][] = [
      [buyer.token, { productId: bag.id, code: "inconnu_123" }, "UNKNOWN_CODE"],
      [buyer.token, { productId: plain.id, code: code(promoterX) }, "NO_COMMISSION"],
      [buyer.token, { productId: "absent", code: code(promoterX) }, "PRODUCT_UNKNOWN"],
      [promoterX.token, { productId: bag.id, code: code(promoterX) }, "SELF"],
      [buyer.token, { productId: bag.id, code: code(seller) }, "PROMOTER_IN_SHOP"],
      [buyer.token, { productId: bag.id, code: code(manager) }, "PROMOTER_IN_SHOP"],
    ];
    for (const [token, body, expected] of cases) {
      const res = await visit(token, body);
      assert.equal(res.status, 422, `${expected} : ${res.status}`);
      assert.equal(res.json.code, expected);
    }
    assert.equal(await prisma.creatorVisit.count({ where: { productId: { in: [bag.id, plain.id] } } }), 0);
  });

  await step("ouverture comptée une fois (renvoi dans les 30 min)", async () => {
    const first = await visit(buyer.token, { productId: bag.id, code: code(promoterX), ageMs: 60_000 });
    assert.equal(first.status, 200);
    assert.equal(first.json.counted, true);
    const again = await visit(buyer.token, { productId: bag.id, code: code(promoterX), ageMs: 61_000 });
    assert.equal(again.json.counted, false);
    const row = await prisma.creatorVisit.findFirstOrThrow({ where: { buyerId: buyer.id, productId: bag.id, promoterId: promoterX.id } });
    assert.equal(row.opens, 1);
    assert.equal(row.source, "LINK");
  });

  // ─── Attribution au paiement ───────────────────────────────────────
  let firstOrderId = "";
  await step("vente au promoteur du lien ; identifiant envoyé par le client ignoré", async () => {
    const order = await orderOf(await buy(bag.id, manager.id));
    firstOrderId = order.id;
    assert.equal(order.attributedCreatorId, promoterX.id);
    assert.equal(order.creatorBps, 1000);
    assert.equal(order.creatorSource, "LINK");
    assert.equal(order.creatorLiveId, null);
  });

  await step("lien falsifié sans ouverture : vente à personne", async () => {
    const order = await orderOf(await buy(shoe.id, promoterY.id));
    assert.equal(order.attributedCreatorId, null);
    assert.equal(order.creatorBps, null);
  });

  let secondOrderId = "";
  await step("dernier lien ouvert gagne", async () => {
    const res = await visit(buyer.token, { productId: bag.id, code: code(promoterY), ageMs: 0 });
    assert.equal(res.json.counted, true);
    const order = await orderOf(await buy(bag.id));
    secondOrderId = order.id;
    assert.equal(order.attributedCreatorId, promoterY.id);
  });

  await step("ouverture de plus de 7 jours : plus d'attribution", async () => {
    await prisma.creatorVisit.updateMany({
      where: { buyerId: buyer.id, productId: bag.id },
      data: { openedAt: new Date(Date.now() - 8 * 86_400_000) },
    });
    const order = await orderOf(await buy(bag.id));
    assert.equal(order.attributedCreatorId, null);
    // Rouvrir le lien relance les 7 jours et compte une ouverture de plus.
    const res = await visit(buyer.token, { productId: bag.id, code: code(promoterX), ageMs: 0 });
    assert.equal(res.json.counted, true);
    const row = await prisma.creatorVisit.findFirstOrThrow({ where: { buyerId: buyer.id, productId: bag.id, promoterId: promoterX.id } });
    assert.equal(row.opens, 2);
  });

  await step("équipier devenu promoteur ensuite : pas de commission sur sa boutique", async () => {
    // Ouverture enregistrée quand il n'était pas encore équipier…
    await prisma.creatorVisit.create({
      data: { buyerId: buyer.id, productId: shoe.id, promoterId: promoterY.id, source: "LINK", openedAt: new Date() },
    });
    await prisma.shopMember.create({
      data: { shopId: otherShop.id, userId: promoterY.id, role: "MANAGER", status: "ACTIVE", acceptedAt: new Date() },
    });
    // …il est vérifié encore au paiement.
    const order = await orderOf(await buy(shoe.id));
    assert.equal(order.attributedCreatorId, null);
    await prisma.shopMember.deleteMany({ where: { shopId: otherShop.id, userId: promoterY.id } });
  });

  await step("taux figé : le vendeur passe à 30 %, la remise paie 10 %", async () => {
    await prisma.product.update({ where: { id: bag.id }, data: { creatorCommissionBps: 3000 } });
    const before = await usd(promoterX.id);
    await handOver(firstOrderId);
    const order = await prisma.order.findUniqueOrThrow({ where: { id: firstOrderId } });
    assert.equal(order.creatorFeeCents, 500);
    assert.equal((await usd(promoterX.id)) - before, 500);
    const credit = await prisma.walletTransaction.count({ where: { reference: `CRE-${firstOrderId.slice(0, 8)}` } });
    assert.equal(credit, 1);
    await prisma.product.update({ where: { id: bag.id }, data: { creatorCommissionBps: 1000 } });
  });

  await step("gains du promoteur : ouvertures, versé, en attente", async () => {
    const res = await call(earnings.GET as never, { path: "/api/growth/creator/earnings", token: promoterX.token });
    assert.equal(res.status, 200);
    assert.equal(res.json.opens, 2);
    assert.equal(res.json.orders, 1);
    const totals = res.json.totals as { currency: string; confirmedCents: number; pendingCents: number }[];
    assert.deepEqual(totals, [{ currency: "USD", confirmedCents: 500, pendingCents: 0 }]);
    const resY = await call(earnings.GET as never, { path: "/api/growth/creator/earnings", token: promoterY.token });
    const totalsY = resY.json.totals as { pendingCents: number }[];
    assert.equal(totalsY[0]?.pendingCents, 500, "commande non remise : en attente");
    const sales = resY.json.sales as { id: string; status: string }[];
    assert.equal(sales.find((row) => row.id === secondOrderId)?.status, "PENDING");
  });

  await step("produits à promouvoir : avec commission, hors de mes Business ; code renvoyé", async () => {
    const mine = await call(products.GET as never, { path: "/api/growth/creator/products", token: promoterX.token });
    assert.equal(mine.status, 200);
    assert.equal(mine.json.code, promoterX.id);
    const ids = (mine.json.products as { id: string }[]).map((row) => row.id);
    assert.ok(ids.includes(bag.id) && ids.includes(shoe.id));
    assert.ok(!ids.includes(plain.id));
    const team = await call(products.GET as never, { path: "/api/growth/creator/products", token: manager.token });
    const teamIds = (team.json.products as { id: string }[]).map((row) => row.id);
    assert.ok(!teamIds.includes(bag.id), "équipier : pas sa boutique");
    assert.ok(teamIds.includes(shoe.id));
    const me = await call(profile.GET as never, { path: "/api/profile", token: promoterX.token });
    assert.equal((me.json.user as { creatorCode?: string }).creatorCode, promoterX.id);
  });

  // ─── Lives : le Business accepte chaque promoteur ──────────────────
  await step("live refusé avant l'accord du Business", async () => {
    const res = await call(lives.POST as never, { method: "POST", path: "/api/growth/lives", token: promoterX.token, body: { title: "Mon live", shopId: shop.id } });
    assert.equal(res.status, 403);
  });

  let requestId = "";
  await step("demande du promoteur, visible du propriétaire et de l'équipier, pas des autres", async () => {
    const res = await call(promoShops.POST as never, { method: "POST", path: "/api/growth/creator/shops", token: promoterX.token, body: { shopId: shop.id } });
    assert.equal(res.status, 200);
    assert.equal(res.json.status, "PENDING");
    const again = await call(promoShops.POST as never, { method: "POST", path: "/api/growth/creator/shops", token: promoterX.token, body: { shopId: shop.id } });
    assert.equal(again.json.status, "PENDING", "redemander ne crée rien");
    const list = await call(promoShops.GET as never, { path: "/api/growth/creator/shops", token: promoterX.token });
    const row = (list.json.shops as { id: string; status: string | null }[]).find((item) => item.id === shop.id);
    assert.equal(row?.status, "PENDING");
    const owner = await call(promoters.GET as never, { path: `/api/shops/${shop.slug}/promoters`, token: seller.token, params: { slug: shop.slug } });
    assert.equal(owner.status, 200);
    const pending = owner.json.promoters as { id: string; status: string; user: { id: string } }[];
    assert.equal(pending.length, 1);
    assert.equal(pending[0].user.id, promoterX.id);
    requestId = pending[0].id;
    const byManager = await call(promoters.GET as never, { path: `/api/shops/${shop.id}/promoters`, token: manager.token, params: { slug: shop.id } });
    assert.equal(byManager.status, 200);
    const byOutsider = await call(promoters.GET as never, { path: `/api/shops/${shop.slug}/promoters`, token: outsider.token, params: { slug: shop.slug } });
    assert.equal(byOutsider.status, 403);
    const notice = await prisma.appNotice.count({ where: { userId: seller.id, href: { contains: "/shops/promoters" } } });
    assert.ok(notice >= 1, "propriétaire prévenu");
  });

  await step("un autre compte ne peut pas répondre à la demande", async () => {
    const res = await call(promoter.PATCH as never, {
      method: "PATCH",
      path: `/api/shops/${shop.slug}/promoters/${requestId}`,
      token: outsider.token,
      body: { decision: "ACCEPTED" },
      params: { slug: shop.slug, id: requestId },
    });
    assert.equal(res.status, 403);
    // Demande d'une autre boutique : introuvable par celle-ci.
    const wrong = await call(promoter.PATCH as never, {
      method: "PATCH",
      path: `/api/shops/${otherShop.slug}/promoters/${requestId}`,
      token: seller2.token,
      body: { decision: "ACCEPTED" },
      params: { slug: otherShop.slug, id: requestId },
    });
    assert.equal(wrong.status, 404);
  });

  let promoLiveId = "";
  await step("accepté : live du promoteur pour ce Business, marqué creatorPromo", async () => {
    const res = await call(promoter.PATCH as never, {
      method: "PATCH",
      path: `/api/shops/${shop.slug}/promoters/${requestId}`,
      token: seller.token,
      body: { decision: "ACCEPTED" },
      params: { slug: shop.slug, id: requestId },
    });
    assert.equal(res.status, 200);
    const twice = await call(promoter.PATCH as never, {
      method: "PATCH",
      path: `/api/shops/${shop.slug}/promoters/${requestId}`,
      token: seller.token,
      body: { decision: "REFUSED" },
      params: { slug: shop.slug, id: requestId },
    });
    assert.equal(twice.status, 409, "déjà répondu");
    const me = await call(growthMe.GET as never, { path: "/api/growth/me", token: promoterX.token });
    assert.deepEqual(me.json.creatorShops, [{ id: shop.id, name: shop.name }]);
    const live = await call(lives.POST as never, { method: "POST", path: "/api/growth/lives", token: promoterX.token, body: { title: "Mon live", shopId: shop.id } });
    assert.equal(live.status, 200, JSON.stringify(live.json));
    const row = live.json.live as { id: string; creatorPromo: boolean };
    assert.equal(row.creatorPromo, true);
    promoLiveId = row.id;
    const resolved = await resolveLiveShop(await prisma.creatorLive.findUniqueOrThrow({ where: { id: promoLiveId } }));
    assert.equal(resolved?.id, shop.id);
    const other = await call(lives.POST as never, { method: "POST", path: "/api/growth/lives", token: promoterX.token, body: { title: "Autre", shopId: otherShop.id } });
    assert.equal(other.status, 403, "Business qui n'a pas accepté");
    // Le propriétaire, lui, reste un live normal.
    const own = await call(lives.POST as never, { method: "POST", path: "/api/growth/lives", token: seller.token, body: { title: "Live vendeur" } });
    assert.equal((own.json.live as { creatorPromo: boolean }).creatorPromo, false);
  });

  await step("produit choisi dans le live du promoteur : vente au promoteur, source LIVE", async () => {
    const sellerLive = await prisma.creatorLive.findFirstOrThrow({ where: { userId: seller.id, status: "LIVE" } });
    const notPromo = await visit(buyer.token, { productId: bag.id, liveId: sellerLive.id });
    assert.equal(notPromo.json.code, "NOT_PROMOTER_LIVE");
    const wrongShop = await visit(buyer.token, { productId: shoe.id, liveId: promoLiveId });
    assert.equal(wrongShop.json.code, "PRODUCT_NOT_IN_LIVE");
    const ok = await visit(buyer.token, { productId: bag.id, liveId: promoLiveId });
    assert.equal(ok.status, 200);
    const order = await orderOf(await buy(bag.id));
    assert.equal(order.attributedCreatorId, promoterX.id);
    assert.equal(order.creatorSource, "LIVE");
    assert.equal(order.creatorLiveId, promoLiveId);
  });

  const promoOf = (token: string | undefined, liveId: string) =>
    call(livePromo.GET as never, { path: `/api/growth/lives/${liveId}/promo`, token, params: { id: liveId } });

  await step("écran du direct : réservé au promoteur, ses ventes et sa part par article", async () => {
    assert.equal((await promoOf(undefined, promoLiveId)).status, 401);
    assert.equal((await promoOf(seller.token, promoLiveId)).status, 404, "le propriétaire n'est pas le diffuseur");
    const sellerLive = await prisma.creatorLive.findFirstOrThrow({ where: { userId: seller.id, status: "LIVE" } });
    assert.equal((await promoOf(seller.token, sellerLive.id)).status, 404, "live normal");
    const mine = await promoOf(promoterX.token, promoLiveId);
    assert.equal(mine.status, 200, JSON.stringify(mine.json));
    assert.equal(mine.json.orders, 1);
    const pending = mine.json.pending as { cents: number }[];
    assert.ok(pending.length === 1 && pending[0].cents > 0);
    const rows = mine.json.products as { id: string; creatorCommissionBps: number }[];
    assert.ok(rows.some((row) => row.id === bag.id && row.creatorCommissionBps > 0));
    assert.ok(!rows.some((row) => row.id === shoe.id), "rien d'un autre Business");
  });

  await step("accord retiré : live arrêté, plus de live ni d'ouverture par ce live", async () => {
    const res = await call(promoter.PATCH as never, {
      method: "PATCH",
      path: `/api/shops/${shop.slug}/promoters/${requestId}`,
      token: seller.token,
      body: { decision: "REVOKED" },
      params: { slug: shop.slug, id: requestId },
    });
    assert.equal(res.status, 200);
    const live = await prisma.creatorLive.findUniqueOrThrow({ where: { id: promoLiveId } });
    assert.equal(live.status, "ENDED");
    const again = await call(lives.POST as never, { method: "POST", path: "/api/growth/lives", token: promoterX.token, body: { title: "Encore", shopId: shop.id } });
    assert.equal(again.status, 403);
    const late = await visit(outsider.token, { productId: bag.id, liveId: promoLiveId });
    assert.equal(late.json.code, "PROMOTER_NOT_ACCEPTED");
    assert.equal(await resolveLiveShop(live).then((row) => row?.id ?? null), null, "plus la boutique de ce live");
  });

  await step("refus : nouvelle demande seulement après 7 jours ; retirer une demande", async () => {
    const ask = await call(promoShops.POST as never, { method: "POST", path: "/api/growth/creator/shops", token: promoterY.token, body: { shopId: shop.id } });
    assert.equal(ask.json.status, "PENDING");
    const row = await prisma.shopPromoter.findUniqueOrThrow({ where: { shopId_userId: { shopId: shop.id, userId: promoterY.id } } });
    const refuse = await call(promoter.PATCH as never, {
      method: "PATCH",
      path: `/api/shops/${shop.slug}/promoters/${row.id}`,
      token: manager.token,
      body: { decision: "REFUSED" },
      params: { slug: shop.slug, id: row.id },
    });
    assert.equal(refuse.status, 200, "un gérant (promo.manage) répond aussi");
    const retry = await call(promoShops.POST as never, { method: "POST", path: "/api/growth/creator/shops", token: promoterY.token, body: { shopId: shop.id } });
    assert.equal(retry.status, 409);
    assert.equal(retry.json.code, "RETRY_LATER");
    const other = await call(promoShops.POST as never, { method: "POST", path: "/api/growth/creator/shops", token: promoterY.token, body: { shopId: otherShop.id } });
    assert.equal(other.json.status, "PENDING");
    const del = await call(promoShop.DELETE as never, {
      method: "DELETE",
      path: `/api/growth/creator/shops/${otherShop.id}`,
      token: promoterY.token,
      params: { shopId: otherShop.id },
    });
    assert.equal(del.status, 200);
    assert.equal(await prisma.shopPromoter.count({ where: { shopId: otherShop.id, userId: promoterY.id } }), 0);
  });

  await step("prix négocié (« Je cherche ») : pas de commission de lien", async () => {
    await visit(buyer.token, { productId: bag.id, code: code(promoterX), ageMs: 0 });
    const result = await tx((t) =>
      checkout.purchaseProduct(
        t,
        buyer.id,
        bag.id,
        { fulfillmentType: "PICKUP", contactPhone: "+243810000009" },
        { productCentsOverride: 4000, skipOptions: true },
      ),
    );
    const order = await orderOf(result);
    assert.equal(order.productCents, 4000, "prix convenu appliqué");
    assert.equal(order.attributedCreatorId, null);
  });

  const failed = results.filter((row) => !row.ok).length;
  console.log(`\n${results.length - failed}/${results.length} réussis`);
  await prisma.$disconnect();
  process.exit(failed ? 1 : 0);
}

void main().catch((error) => {
  console.error(error);
  process.exit(1);
});
