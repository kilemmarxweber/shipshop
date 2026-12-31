/**
 * Type de Business désactivé — vraies routes appelées sans serveur, sur une
 * base de TEST : ses Business et leurs articles disparaissent et ne se vendent
 * plus, les Business sans type ne bougent pas, les commandes en cours
 * continuent, et tout revient à la réactivation.
 *
 * Refuse de tourner si le nom de la base ne contient pas « test ».
 *
 *   DATABASE_URL=<base de test> node --import tsx scripts/test-type-disable.ts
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
process.env.WALLET_PIN_PEPPER ||= randomBytes(32).toString("hex");

// ─── Next hors serveur : en-têtes de la requête en cours, cache sans effet ──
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
stub("next/cache", {
  revalidatePath() {},
  revalidateTag() {},
  unstable_cache: (fn: unknown) => fn,
});

type Json = Record<string, unknown>;
type Handler = (req: Request, ctx: { params: Promise<Record<string, string>> }) => Promise<Response>;

async function main() {
  const { prisma } = await import("../src/lib/prisma");
  const checkout = await import("../src/lib/checkout");
  const shipdeal = await import("../src/lib/shipdeal");
  const business = await import("../src/lib/business/business.server");
  const { OPEN_SHOP } = await import("../src/lib/shop-open");
  const { ensureSystemOrganization } = await import("../src/lib/system-org");
  const products = await import("../src/app/api/products/route");
  const product = await import("../src/app/api/products/[id]/route");
  const boost = await import("../src/app/api/products/[id]/boost/route");
  const cart = await import("../src/app/api/cart/route");
  const shopRoute = await import("../src/app/api/shops/[slug]/route");
  const follow = await import("../src/app/api/shops/[slug]/follow/route");
  const nearby = await import("../src/app/api/feed/nearby/route");
  const adminTypes = await import("../src/app/api/admin/business-types/route");
  const adminType = await import("../src/app/api/admin/business-types/[id]/route");
  const orderRoute = await import("../src/app/api/orders/[id]/route");
  const orderEvents = await import("../src/app/api/orders/[id]/events/route");
  const assign = await import("../src/app/api/admin/business-type-shops/route");

  const tag = `off-${Date.now().toString(36)}`;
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

  async function call(
    handler: unknown,
    {
      method = "GET",
      path = "/",
      body,
      token,
      params = {},
    }: { method?: string; path?: string; body?: unknown; token?: string; params?: Record<string, string> } = {},
  ) {
    testState.headers = new Headers({
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...(body !== undefined ? { "content-type": "application/json" } : {}),
    });
    const req = new Request(`http://localhost${path}`, {
      method,
      headers: testState.headers,
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
    const res = await (handler as Handler)(req, { params: Promise.resolve(params) });
    return { status: res.status, json: (await res.json()) as Json };
  }

  // ─── Données : un restaurant, un Business sans type, un de l'équipe ──────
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
    return { user, token };
  };
  const seller = await mkUser("seller");
  const buyer = await mkUser("buyer", 200_000);
  const admin = await mkUser("admin");
  const system = await ensureSystemOrganization();
  await prisma.member.create({ data: { userId: admin.user.id, organizationId: system.id, role: "admin" } });
  const org = await prisma.organization.create({ data: { name: tag, slug: tag } });
  const { isAllowedProductMediaUrl } = await import("../src/lib/upload-file.server");
  const media = ["/uploads/products/test.jpg", "/api/media/test.jpg", "/uploads/test.jpg"].find(isAllowedProductMediaUrl)!;

  const mkShop = async (key: string, businessTypeId: string | null) => {
    const shop = await prisma.shop.create({
      data: {
        organizationId: org.id,
        ownerUserId: seller.user.id,
        name: `${tag} ${key}`,
        slug: `${tag}-${key}`,
        isActive: true,
        businessTypeId,
      },
    });
    const item = await prisma.product.create({
      data: {
        shopId: shop.id,
        title: `${tag} article ${key}`,
        priceCents: 1000,
        currency: "USD",
        quantity: 20,
        category: "Autre",
        images: [media],
        status: "ACTIVE",
      },
    });
    return { shop, item };
  };
  const resto = await mkShop("resto", "restaurant");
  const untyped = await mkShop("sans", null);
  const other = await mkShop("general", "boutique");

  const buy = (productId: string) =>
    tx((t) =>
      checkout.purchaseProduct(
        t,
        buyer.user.id,
        productId,
        { fulfillmentType: "PICKUP", contactPhone: "+243810000009" },
        { quantity: 1 },
      ),
    );
  const toggle = (isActive: boolean, token = admin.token) =>
    call(adminType.PATCH, { method: "PATCH", path: "/api/admin/business-types/restaurant", token, body: { isActive }, params: { id: "restaurant" } });
  const searched = async () => {
    const res = await call(products.GET, { path: `/api/products?q=${tag}&take=20` });
    assert.equal(res.status, 200, JSON.stringify(res.json));
    return (res.json.products as { id: string }[]).map((row) => row.id).sort();
  };
  const page = (slug: string, token?: string) =>
    call(shopRoute.GET, { path: `/api/shops/${slug}`, token, params: { slug } });
  const sheet = (id: string, token?: string) => call(product.GET, { path: `/api/products/${id}`, token, params: { id } });
  const openShops = () => prisma.shop.count({ where: { AND: [OPEN_SHOP, { organizationId: org.id }] } });
  const balance = async () =>
    (await prisma.wallet.findFirstOrThrow({ where: { userId: seller.user.id } })).balanceCents;

  console.log(`Type désactivé — ${tag}`);
  let orderId = "";
  let secondOrderId = "";
  let dealToken = "";
  let conversationId = "";

  await step("avant : les trois Business sont visibles, deux commandes et une offre passées", async () => {
    assert.equal(await openShops(), 3);
    assert.deepEqual(await searched(), [resto.item.id, untyped.item.id, other.item.id].sort());
    orderId = (await buy(resto.item.id)).order.id;
    secondOrderId = (await buy(resto.item.id)).order.id;
    conversationId = (
      await prisma.conversation.create({ data: { buyerId: buyer.user.id, shopId: resto.shop.id, productId: resto.item.id } })
    ).id;
    const offer = await tx((t) =>
      shipdeal.createSellerOffer(t, {
        conversationId,
        sellerUserId: seller.user.id,
        productId: resto.item.id,
        negotiatedCents: 900,
        send: true,
      }),
    );
    dealToken = (offer as unknown as { token?: string; deal?: { token: string } }).token ?? (offer as unknown as { deal: { token: string } }).deal.token;
    assert.ok(dealToken);
  });

  await step("désactiver est réservé à l'owner ou à un admin", async () => {
    assert.equal((await toggle(false, seller.token)).status, 403);
    assert.equal((await toggle(false, "")).status, 401);
  });

  await step("l'équipe voit combien de Business, d'articles et de Business sans type", async () => {
    const res = await call(adminTypes.GET, { path: "/api/admin/business-types", token: admin.token });
    assert.equal(res.status, 200, JSON.stringify(res.json));
    const row = (res.json.types as { id: string; shopCount: number; productCount: number }[]).find((t) => t.id === "restaurant")!;
    assert.ok(row.shopCount >= 1 && row.productCount >= 1, JSON.stringify(row));
    assert.ok((res.json.untypedShops as number) >= 1);
  });

  await step("désactivé : le restaurant et son article disparaissent, le sans-type reste", async () => {
    assert.equal((await toggle(false)).status, 200);
    assert.equal(await openShops(), 2);
    assert.deepEqual(await searched(), [untyped.item.id, other.item.id].sort());
    assert.equal((await page(resto.shop.slug)).status, 404);
    assert.equal((await page(untyped.shop.slug)).status, 200);
    assert.equal((await sheet(resto.item.id)).status, 404);
    assert.equal((await sheet(untyped.item.id)).status, 200);
    assert.equal((await call(follow.POST, { method: "POST", token: buyer.token, params: { slug: resto.shop.slug } })).status, 404);
    const around = await call(nearby.GET, { path: "/api/feed/nearby?lat=-4.305&lng=15.311", token: buyer.token });
    const near = (around.json.shops as { id: string }[]).map((row) => row.id);
    assert.ok(!near.includes(resto.shop.id), "restaurant encore proposé à proximité");
  });

  await step("désactivé : ni panier, ni achat, ni offre, ni paiement d'offre, ni boost", async () => {
    const added = await call(cart.POST, { method: "POST", path: "/api/cart", token: buyer.token, body: { productId: resto.item.id } });
    assert.equal(added.status, 400, JSON.stringify(added.json));
    await assert.rejects(buy(resto.item.id), /n’accepte pas d’achat/);
    await assert.rejects(
      tx((t) =>
        shipdeal.createSellerOffer(t, {
          conversationId,
          sellerUserId: seller.user.id,
          productId: resto.item.id,
          negotiatedCents: 800,
          send: true,
        }),
      ),
      (error: unknown) => (error as { code?: string }).code === "SHOP_CLOSED",
    );
    await assert.rejects(
      tx((t) =>
        shipdeal.checkoutShipDeal(t, { token: dealToken, buyerId: buyer.user.id, fulfillmentType: "PICKUP", contactPhone: "+243810000009" }),
      ),
      (error: unknown) => (error as { code?: string }).code === "SHOP_CLOSED",
    );
    const before = await balance();
    const paid = await call(boost.POST, {
      method: "POST",
      path: `/api/products/${resto.item.id}/boost`,
      token: seller.token,
      body: { days: 3 },
      params: { id: resto.item.id },
    });
    assert.equal(paid.status, 409, JSON.stringify(paid.json));
    assert.equal(paid.json.code, "SHOP_CLOSED");
    assert.equal(await balance(), before, "rien n'est débité");
  });

  await step("désactivé : le vendeur voit toujours son Business, avec la raison, sans pouvoir publier", async () => {
    const own = await page(resto.shop.slug, seller.token);
    assert.equal(own.status, 200);
    const view = own.json.shop as { typeDisabled?: boolean; businessStatus?: string };
    assert.equal(view.typeDisabled, true);
    assert.equal(view.businessStatus, "SUSPENDED");
    assert.equal((await sheet(resto.item.id, seller.token)).status, 200);
    const created = await call(products.POST, {
      method: "POST",
      path: "/api/products",
      token: seller.token,
      body: { shopId: resto.shop.id, title: `${tag} nouveau plat`, priceCents: 500, quantity: 1, category: "Autre", images: [media], status: "ACTIVE" },
    });
    assert.equal(created.status, 409, JSON.stringify(created.json));
    assert.match(String(created.json.error), /type de commerce est désactivé/);
    await assert.rejects(
      business.businessUpdateData(
        { id: resto.shop.id, businessTypeId: "restaurant", businessInfo: {}, verification: "NOT_REQUIRED" },
        { businessTypeId: "boutique" },
      ),
      (error: unknown) => error instanceof business.BusinessInputError && error.code === "BUSINESS_TYPE_DISABLED",
    );
  });

  await step("désactivé : les commandes déjà passées continuent (suivi, préparation, annulation)", async () => {
    for (const token of [buyer.token, seller.token]) {
      const seen = await call(orderRoute.GET, { path: `/api/orders/${orderId}`, token, params: { id: orderId } });
      assert.equal(seen.status, 200, JSON.stringify(seen.json));
    }
    const moved = await call(orderEvents.POST, {
      method: "POST",
      path: `/api/orders/${orderId}/events`,
      token: seller.token,
      body: { status: "FULFILLING" },
      params: { id: orderId },
    });
    assert.ok(moved.status < 300, JSON.stringify(moved.json));
    const cancelled = await tx((t) => checkout.cancelOrder(t, buyer.user.id, secondOrderId));
    assert.ok(cancelled.refundCents > 0, "remboursement");
  });

  await step("réactivé : tout revient, rien n'a été modifié sur le Business", async () => {
    assert.equal((await toggle(true)).status, 200);
    assert.equal(await openShops(), 3);
    assert.deepEqual(await searched(), [resto.item.id, untyped.item.id, other.item.id].sort());
    assert.equal((await page(resto.shop.slug)).status, 200);
    assert.equal((await sheet(resto.item.id)).status, 200);
    const row = await prisma.shop.findUniqueOrThrow({ where: { id: resto.shop.id } });
    assert.equal(row.isActive, true);
    assert.equal(row.suspendedAt, null);
    assert.ok((await buy(resto.item.id)).order.id);
  });

  // ─── Business créés avant les types : l'équipe leur en attribue un ──────
  const post = (body: Json, token = admin.token) =>
    call(assign.POST, { method: "POST", path: "/api/admin/business-type-shops", token, body });
  const list = async (from: string, q = tag) => {
    const res = await call(assign.GET, { path: `/api/admin/business-type-shops?from=${from}&q=${q}`, token: admin.token });
    assert.equal(res.status, 200, JSON.stringify(res.json));
    return res.json as { total: number; shops: { id: string; productCount: number; categories: string[] }[] };
  };
  const typeOf = async (id: string) => (await prisma.shop.findUniqueOrThrow({ where: { id } })).businessTypeId;
  const stall = await mkShop("occasion", null);
  await prisma.shop.update({ where: { id: stall.shop.id }, data: { isOccasionStall: true } });
  const waiting = await mkShop("dossier", null);
  await prisma.shop.update({ where: { id: waiting.shop.id }, data: { verification: "REJECTED", isActive: false } });
  const second = await mkShop("sans2", null);

  await step("attribution : réservée à l'équipe ; ni vitrine d'occasion ni dossier dans la liste", async () => {
    assert.equal((await post({ typeId: "boutique", from: "none", shopIds: [untyped.shop.id] }, seller.token)).status, 403);
    assert.equal((await call(assign.GET, { path: "/api/admin/business-type-shops", token: buyer.token })).status, 403);
    const found = await list("none");
    assert.deepEqual(found.shops.map((row) => row.id).sort(), [untyped.shop.id, second.shop.id].sort());
    assert.equal(found.total, 2);
    const row = found.shops.find((shop) => shop.id === untyped.shop.id)!;
    assert.equal(row.productCount, 1);
    assert.deepEqual(row.categories, ["Autre"]);
  });

  await step("attribution : un type vérifié est refusé, une liste qui a changé aussi (rien n'est modifié)", async () => {
    const verified = await post({ typeId: "pharmacie", from: "none", shopIds: [untyped.shop.id] });
    assert.equal(verified.status, 409, JSON.stringify(verified.json));
    assert.equal(verified.json.code, "BUSINESS_VERIFY_NEW");
    const changed = await post({ typeId: "boutique", from: "none", q: tag, expected: 9 });
    assert.equal(changed.status, 409, JSON.stringify(changed.json));
    assert.equal(changed.json.code, "ASSIGN_CHANGED");
    assert.equal(await typeOf(untyped.shop.id), null);
    assert.equal(await typeOf(second.shop.id), null);
  });

  await step("attribution cochée puis « tous » : l'interrupteur atteint enfin ces Business", async () => {
    const one = await post({ typeId: "restaurant", from: "none", shopIds: [untyped.shop.id, stall.shop.id, waiting.shop.id] });
    assert.equal(one.status, 200, JSON.stringify(one.json));
    assert.equal(one.json.updated, 1, "vitrine et dossier non touchés");
    const all = await post({ typeId: "restaurant", from: "none", q: tag, expected: 1 });
    assert.equal(all.json.updated, 1, JSON.stringify(all.json));
    assert.equal(await typeOf(stall.shop.id), null);
    assert.equal((await toggle(false)).status, 200);
    assert.equal((await page(untyped.shop.slug)).status, 404);
    assert.equal((await page(second.shop.slug)).status, 404);
  });

  await step("type retiré : le Business redevient visible même si le type reste désactivé", async () => {
    const back = await post({ typeId: null, from: "restaurant", shopIds: [untyped.shop.id] });
    assert.equal(back.json.updated, 1, JSON.stringify(back.json));
    assert.equal((await page(untyped.shop.slug)).status, 200);
    assert.equal((await toggle(true)).status, 200);
    const events = await prisma.securityEvent.findMany({
      where: { userId: admin.user.id, type: { in: ["business_type_assigned", "business_type_toggled"] } },
    });
    assert.ok(events.length >= 5, `décisions tracées : ${events.length}`);
    // « Tous » aussi : la trace dit quel Business a changé.
    const traced = events.map((event) => event.detail as { q?: string; shopIds?: string[] });
    assert.ok(traced.some((detail) => detail.q === tag && detail.shopIds?.join() === second.shop.id), JSON.stringify(traced));
  });

  await prisma.$disconnect();
  const failed = results.filter((row) => !row.ok);
  console.log(`\n${results.length - failed.length}/${results.length}`);
  if (failed.length) process.exit(1);
  process.exit(0);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
