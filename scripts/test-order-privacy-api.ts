/**
 * Parcours par la vraie API : ce que l'acheteur, le vendeur et le livreur
 * reçoivent sur une commande. Base de TEST et serveur lancé sur cette base.
 *
 *   DATABASE_URL=<base de test> BASE_URL=http://localhost:3100 \
 *     node --import tsx scripts/test-order-privacy-api.ts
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

/** Jamais chez l'acheteur ni chez le livreur. */
const FORBIDDEN = [
  "saleFeeCents",
  "saleFeeBps",
  "creatorFeeCents",
  "shippingFeeCents",
  "creatorCommissionBps",
  "suspendedReason",
  "contactEmail",
  "passportPhotoUrl",
  "idFrontUrl",
  "idBackUrl",
  "settlement",
];

function assertClean(body: unknown, where: string) {
  const json = JSON.stringify(body);
  const found = FORBIDDEN.filter((key) => json.includes(`"${key}"`));
  assert.deepEqual(found, [], `${where} : ${found.join(", ")}`);
}

/** Livreur joint à une commande sans course en cours : son nom et son téléphone, rien d'autre. */
function assertCourierPrivate(body: unknown, where: string) {
  let seen = 0;
  const walk = (value: unknown) => {
    if (Array.isArray(value)) return value.forEach(walk);
    if (!value || typeof value !== "object") return;
    for (const [key, child] of Object.entries(value)) {
      if (key === "courier" && child && typeof child === "object") {
        seen += 1;
        const extra = Object.entries(child).filter(
          ([field, data]) => !["id", "name", "firstName", "phone"].includes(field) && data != null,
        );
        assert.deepEqual(extra.map(([field]) => field), [], `${where} : livreur trop détaillé`);
      }
      walk(child);
    }
  };
  walk(body);
  assert.ok(seen > 0, `${where} : aucun livreur dans la réponse, cas non vérifié`);
}

async function main() {
  const { prisma } = await import("../src/lib/prisma");
  const tag = `opa-${Date.now().toString(36)}`;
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

  let phoneSeq = Math.floor(Math.random() * 9_000_000);
  async function mkUser(role: string, cents: number) {
    const res = await fetch(`${BASE}/api/auth/sign-up/email`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: BASE },
      body: JSON.stringify({ name: `${tag} ${role}`, email: `${tag}-${role}@test.local`, password: "Test-only-9x!kv" }),
    });
    assert.ok(res.ok, `inscription ${role} : ${res.status} ${await res.clone().text()}`);
    const cookie = res.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
    const { user } = (await res.json()) as { user: { id: string } };
    phoneSeq += 1;
    await prisma.user.update({
      where: { id: user.id },
      data: { emailVerified: true, phone: `+24397${String(phoneSeq).padStart(7, "0")}` },
    });
    const wallet = { currency: "USD", balanceCents: cents, usdCents: cents, buyerUsdCents: cents };
    await prisma.wallet.upsert({ where: { userId: user.id }, create: { userId: user.id, ...wallet }, update: wallet });
    const call = async (method: string, path: string, body?: unknown) => {
      if (paidPath(method, path)) {
        const paid = await payCart(BASE, { cookie }, user.id, body as object, path);
        assert.ok(paid.status < 300, `${path} : ${paid.status} ${paid.data?.error ?? ""}`);
        return paid.data;
      }
      const response = await fetch(`${BASE}${path}`, {
        method,
        headers: { cookie, origin: BASE, ...(body ? { "content-type": "application/json" } : {}) },
        body: body ? JSON.stringify(body) : undefined,
      });
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const data = (await response.json().catch(() => ({}))) as any;
      assert.ok(response.ok, `${method} ${path} : ${response.status} ${data?.error ?? ""}`);
      return data;
    };
    return { id: user.id, call };
  }

  console.log(`Confidentialité des commandes — base ${dbName}, serveur ${BASE}, tag ${tag}`);
  const seller = await mkUser("seller", 0);
  const buyer = await mkUser("buyer", 1_000_000);
  const rider = await mkUser("courier", 0);

  const kin = { lat: -4.3217, lng: 15.3125 };
  const KIN = "CD-KINSHASA";
  const zone = { commune: "Gombe", cityId: KIN, kind: "CENTER" as const, baseCents: 200, ratePerKmCents: 50, isActive: true };
  await prisma.deliveryZone.upsert({
    where: { cityId_commune: { cityId: KIN, commune: "Gombe" } },
    create: { ...zone, name: "Gombe (test)", centerLat: kin.lat, centerLng: kin.lng },
    update: zone,
  });
  const org = await prisma.organization.create({ data: { name: tag, slug: tag } });
  await prisma.member.create({ data: { userId: seller.id, organizationId: org.id, role: "owner" } });
  const shop = await prisma.shop.create({
    data: {
      organizationId: org.id,
      name: `${tag} shop`,
      slug: `${tag}-shop`,
      ownerUserId: seller.id,
      contactEmail: "prive@test.local",
      suspendedReason: "note interne",
      alwaysOpen: true,
      cityId: KIN,
      ...kin,
    },
  });
  const product = await prisma.product.create({
    data: {
      shopId: shop.id,
      title: `${tag} sac`,
      priceCents: 5000,
      currency: "USD",
      category: "mode",
      quantity: 20,
      status: "ACTIVE",
      creatorCommissionBps: 300,
    },
  });
  const courier = await prisma.courier.create({
    data: {
      name: `${tag} livreur`,
      phone: "+243970000001",
      userId: rider.id,
      shopId: shop.id,
      isAvailable: true,
      idFrontUrl: "/secret/id-front.jpg",
      address: "12 avenue Privée, Limete",
      lastSeenAt: new Date(),
      lastLat: kin.lat,
      lastLng: kin.lng,
      ...kin,
    },
  });

  const buy = (extra: Record<string, unknown>) =>
    buyer.call("POST", "/api/orders", {
      productId: product.id,
      contactPhone: "+243810000009",
      fulfillmentType: "PICKUP",
      ...extra,
    });

  let orderId = "";
  let handoverId = "";
  await step("création de commande (et rejouée)", async () => {
    const key = `${tag}-pickup-key`;
    const first = await buy({ idempotencyKey: key });
    assertClean(first, "POST /api/orders");
    assertClean(await buy({ idempotencyKey: key }), "POST rejoué");
    orderId = first.order.id;
    handoverId = first.order.handoverId;
  });

  await step("liste, détail et QR groupé côté acheteur", async () => {
    assertClean(await buyer.call("GET", "/api/orders"), "GET /api/orders");
    assertClean(await buyer.call("GET", `/api/orders/${orderId}`), "GET détail");
    assertClean(await buyer.call("GET", `/api/handovers/${handoverId}`), "GET QR groupé");
  });

  await step("le vendeur garde commission et montants", async () => {
    const list = await seller.call("GET", `/api/orders?shopId=${shop.id}`);
    assert.ok(list.orders[0].saleFeeCents !== undefined, "liste vendeur sans commission");
    const detail = await seller.call("GET", `/api/orders/${orderId}`);
    assert.ok(detail.order.saleFeeCents !== undefined, "détail vendeur sans commission");
  });

  await step("scan du QR puis confirmation : statuts à jour chez l'acheteur", async () => {
    const before = await buyer.call("GET", `/api/orders/${orderId}`);
    assert.equal(before.order.status, "READY_FOR_PICKUP");
    await seller.call("POST", "/api/orders/confirm-handover", {
      orderId,
      qrPayload: before.order.pickupReceipt.qrPayload,
    });
    const scanned = await buyer.call("GET", `/api/orders/${orderId}`);
    assert.equal(scanned.order.status, "AWAITING_CONFIRM");
    assert.ok(scanned.order.pickupReceipt.scannedAt, "scan non daté");
    const done = await buyer.call("POST", `/api/orders/${orderId}/confirm-receipt`, {});
    assertClean(done, "confirm-receipt");
    assert.equal(done.status, "PICKED_UP");
  });

  await step("annulation par l'acheteur", async () => {
    const next = await buy({ idempotencyKey: `${tag}-cancel-key` });
    assertClean(await buyer.call("DELETE", `/api/orders/${next.order.id}`), "DELETE");
  });

  await step("livraison : ni papiers du livreur, ni commission chez acheteur et livreur", async () => {
    const placed = await buy({
      idempotencyKey: `${tag}-delivery-key`,
      fulfillmentType: "DELIVERY",
      deliveryCityId: KIN,
      deliveryCity: "Kinshasa",
      deliveryCommune: "Gombe",
      deliveryAddress: "Avenue du Test 1",
      deliveryLat: -4.31,
      deliveryLng: 15.3,
    });
    assertClean(placed, "POST livraison");
    assert.equal(placed.order.courierId, courier.id, "aucun livreur attribué : réponse non vérifiée");
    assertCourierPrivate(placed, "POST livraison");
    assertCourierPrivate(await buyer.call("GET", "/api/orders"), "liste acheteur");
    const detail = await buyer.call("GET", `/api/orders/${placed.order.id}`);
    assertClean(detail, "détail acheteur");
    assertCourierPrivate(detail, "détail acheteur");
    const tracking = await buyer.call("GET", `/api/orders/${placed.order.id}/tracking`);
    for (const [where, body] of Object.entries({ paiement: placed, détail: detail, suivi: tracking })) {
      const text = JSON.stringify(body);
      assert.ok(!text.includes("avenue Privée"), `${where} : adresse du livreur visible`);
      assert.ok(!/\((FREE|SAME_AREA|NEAREST_BUSY)\)/.test(text), `${where} : code interne visible`);
    }
    assertClean(await rider.call("GET", `/api/orders/${placed.order.id}`), "détail livreur");
  });

  await step("devis de transport sans compte : ni nom, ni téléphone, ni position du livreur", async () => {
    const res = await fetch(`${BASE}/api/shipping/quote`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: BASE },
      body: JSON.stringify({ shopId: shop.id, cityId: KIN, city: "Kinshasa", commune: "Gombe", lat: -4.31, lng: 15.3 }),
    });
    const body = (await res.json()) as { quote: { shippingCents: number }; courier: object | null };
    assert.equal(res.status, 200);
    assert.ok(body.quote.shippingCents > 0);
    assert.ok(body.courier, "aucun livreur proposé : cas non vérifié");
    assert.deepEqual(Object.keys(body.courier).sort(), ["etaMinutes", "etaText"]);
  });

  await step("portefeuille et assistant : taux de commission jamais donné à un client", async () => {
    for (const who of [buyer, seller]) {
      const { fees } = await who.call("GET", "/api/wallet");
      assert.ok(fees.depositFeePct >= 0);
      assert.deepEqual(Object.keys(fees).filter((key) => /^(sale|shipping)/.test(key)), []);
    }
    for (const message of ["Comment vendre sur Kuetu Shop ?", "Que veut dire ShopBoost ?", "Quelle commission ?"]) {
      const { reply } = await buyer.call("POST", "/api/ai/chat", { message });
      assert.ok(!/commission\s*:?\s*\d/i.test(reply), `client « ${message} » : ${reply}`);
    }
    const { reply } = await seller.call("POST", "/api/ai/chat", { message: "Quelle commission ?" });
    assert.match(reply, /commission \d/i);
  });

  await step("QR du panier : retiré dès que l'article est scanné", async () => {
    await buyer.call("POST", "/api/cart", { productId: product.id, quantity: 1 });
    const cart = await buyer.call("POST", "/api/cart/checkout", {
      contactPhone: "+243810000009",
      fulfillmentType: "PICKUP",
      idempotencyKey: `${tag}-cart-key`,
    });
    assertClean(cart, "POST /api/cart/checkout");
    const orderIdInCart = cart.orders[0].id;
    const checkoutId = (await buyer.call("GET", `/api/orders/${orderIdInCart}`)).order.checkoutId;
    assert.ok(checkoutId, "pas de numéro de paiement : cas non vérifié");
    const path = `/api/checkouts/${encodeURIComponent(checkoutId)}`;
    const before = (await buyer.call("GET", path)).checkout;
    assert.ok(before.qrPayload, "QR absent avant le scan");
    await seller.call("POST", "/api/orders/confirm-handover", {
      orderId: orderIdInCart,
      qrPayload: before.qrPayload,
    });
    assert.equal((await buyer.call("GET", path)).checkout.qrPayload, "");
  });

  await step("vendeur : montant annoncé avant la remise = montant versé", async () => {
    const placed = await buy({ idempotencyKey: `${tag}-settle-key` });
    const id = placed.order.id as string;
    const mine = async () =>
      (await seller.call("GET", `/api/orders?shopId=${shop.id}`)).orders.find((o: { id: string }) => o.id === id);
    const before = await mine();
    assert.equal(before.settlement.status, "pending");
    assert.equal(before.settlement.estimated, true);
    assert.equal(before.settlement.grossCents, 5000);
    assert.ok(before.settlement.commissionCents > 0, "commission absente avant la remise");
    assert.equal(before.settlement.netCents, 5000 - before.settlement.commissionCents);
    // Anciennes apps : le champ historique n'est plus à zéro.
    assert.equal(before.saleFeeCents, before.settlement.commissionCents);

    const code = (await buyer.call("GET", `/api/orders/${id}`)).order.pickupReceipt.qrPayload;
    await seller.call("POST", "/api/orders/confirm-handover", { orderId: id, qrPayload: code });
    await buyer.call("POST", `/api/orders/${id}/confirm-receipt`, {});

    const after = await mine();
    assert.equal(after.settlement.status, "available");
    assert.equal(after.settlement.estimated, false);
    assert.equal(after.settlement.netCents, before.settlement.netCents);
    const credit = await prisma.walletTransaction.findFirstOrThrow({ where: { reference: `ESC-${id.slice(0, 8)}` } });
    assert.equal(credit.amountCents, after.settlement.netCents, "portefeuille différent de l'affichage");
    const detail = await seller.call("GET", `/api/orders/${id}`);
    assert.deepEqual(detail.order.settlement, after.settlement);
  });

  await step("vendeur : une commande annulée n'annonce aucun gain", async () => {
    const list = (await seller.call("GET", `/api/orders?shopId=${shop.id}`)).orders;
    const cancelled = list.find((o: { status: string }) => o.status === "CANCELLED");
    assert.ok(cancelled, "aucune commande annulée à vérifier");
    assert.equal(cancelled.settlement.status, "refunded");
    assert.equal(cancelled.settlement.netCents, 0);
  });

  await step("taux de commission : la boutique seule", async () => {
    const rate = await seller.call("GET", `/api/shops/fee-rate?shopId=${shop.id}`);
    assert.ok(rate.feeBps > 0);
    await assert.rejects(buyer.call("GET", `/api/shops/fee-rate?shopId=${shop.id}`), /403/);
  });

  await prisma.$disconnect();
  console.log(failed ? `${failed} échec(s)` : "tout passe");
  process.exit(failed ? 1 : 0);
}

void main().catch((error) => {
  console.error(error);
  process.exit(1);
});
