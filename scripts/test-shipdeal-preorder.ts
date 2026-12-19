/**
 * ShipDeal 2.0 — test d'intégration de la précommande, sur une base de TEST.
 *
 * Crée ses propres utilisateurs / boutique / produits (préfixe sd2t-…) et
 * déroule le cycle complet : offre, paiement (avance au vendeur vérifié),
 * approvisionnement, retard,
 * réception partielle / contrôle, attribution (FIFO, variante, concurrence),
 * colis prêt, retrait, livraison payée à part, annulation, indisponible,
 * surplus vers le stock libre, permissions, achat classique inchangé.
 *
 * Refuse de tourner si le nom de la base ne contient pas « test » ou ne
 * finit pas par « _check ».
 *
 *   DATABASE_URL=<base de test> SHIPDEAL_PREORDER_ENABLED=1 \
 *     node --import tsx scripts/test-shipdeal-preorder.ts
 */
import assert from "node:assert/strict";
import type { Prisma } from "../src/generated/prisma/client";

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
process.env.SHIPDEAL_PREORDER_ENABLED = "1";

type Coded = { code?: string; message?: string };

async function main() {
  const { prisma } = await import("../src/lib/prisma");
  const checkout = await import("../src/lib/checkout");
  const shipdeal = await import("../src/lib/shipdeal");
  const svc = await import("../src/lib/shipdeal-preorder/service");
  const { sendPreorderNotices } = await import("../src/lib/shipdeal-preorder/notify");
  const { assertCanManageShop } = await import("../src/lib/shop-access");
  const refundDue = await import("../src/lib/shipdeal-preorder/refund-due");
  const { runRefundDueJob } = await import("../src/lib/shipdeal-preorder/refund-due-job");
  const orderRefund = await import("../src/lib/order-refund");

  const tag = `sd2t-${Date.now().toString(36)}`;
  const results: { name: string; ok: boolean; error?: string }[] = [];
  async function step(name: string, fn: () => Promise<void>) {
    try {
      await fn();
      results.push({ name, ok: true });
      console.log(`  ✓ ${name}`);
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      results.push({ name, ok: false, error: msg });
      console.log(`  ✗ ${name}\n      ${msg}`);
    }
  }
  function noRejection(settled: PromiseSettledResult<unknown>[]) {
    const errors = settled
      .filter((s): s is PromiseRejectedResult => s.status === "rejected")
      .map((s) => (s.reason as Coded).code ?? (s.reason as Coded).message);
    assert.deepEqual(errors, [], `erreurs inattendues : ${errors.join(" | ")}`);
  }
  async function expectCode(promise: Promise<unknown>, code: string) {
    try {
      await promise;
    } catch (error) {
      assert.equal((error as Coded).code, code, `code attendu ${code}, reçu ${(error as Coded).code} (${(error as Coded).message})`);
      return;
    }
    assert.fail(`erreur ${code} attendue, aucune levée`);
  }
  const tx = <T,>(fn: (t: Prisma.TransactionClient) => Promise<T>) =>
    prisma.$transaction(fn, { timeout: 30_000, maxWait: 15_000 });
  const usd = async (userId: string) =>
    (await prisma.wallet.findUniqueOrThrow({ where: { userId } })).usdCents;
  const deal = (id: string) => prisma.shipDeal.findUniqueOrThrow({ where: { id } });

  // ─── Données de test ───────────────────────────────────────────────
  let phoneSeq = Math.floor(Math.random() * 9_000_000);
  const mkUser = async (role: string, cents: number) => {
    phoneSeq += 1;
    const user = await prisma.user.create({
      data: {
        name: `${tag} ${role}`,
        email: `${tag}-${role}@test.local`,
        emailVerified: true,
        phone: `+24399${String(phoneSeq).padStart(7, "0")}`,
      },
    });
    await prisma.wallet.create({
      data: {
        userId: user.id,
        currency: "USD",
        balanceCents: cents,
        usdCents: cents,
        buyerUsdCents: cents,
      },
    });
    return user;
  };
  const seller = await mkUser("seller", 0);
  const other = await mkUser("other-seller", 0);
  const b1 = await mkUser("b1", 100_000);
  const b2 = await mkUser("b2", 100_000);
  const b3 = await mkUser("b3", 100_000);
  const b4 = await mkUser("b4", 100_000);
  const poor = await mkUser("poor", 100);
  const org = await prisma.organization.create({ data: { name: tag, slug: tag } });
  const shop = await prisma.shop.create({
    data: {
      organizationId: org.id,
      name: `${tag} shop`,
      slug: `${tag}-shop`,
      ownerUserId: seller.id,
      shipDealPreorderEnabled: true,
    },
  });
  const otherShop = await prisma.shop.create({
    data: { organizationId: org.id, name: `${tag} other`, slug: `${tag}-other`, ownerUserId: other.id },
  });
  const product = await prisma.product.create({
    data: {
      shopId: shop.id,
      title: `${tag} veste`,
      priceCents: 5000,
      currency: "USD",
      category: "mode",
      colors: ["Rouge", "Noir"],
      quantity: 0,
      status: "ACTIVE",
    },
  });
  const conv = async (buyerId: string) =>
    prisma.conversation.create({ data: { buyerId, shopId: shop.id } });
  const c1 = await conv(b1.id);
  const c2 = await conv(b2.id);
  const c3 = await conv(b3.id);
  const c4 = await conv(b4.id);
  const cp = await conv(poor.id);
  const eta = new Date(Date.now() + 7 * 24 * 3600 * 1000);
  const offer = (conversationId: string, color: string | null, quantity = 1, extra: Record<string, unknown> = {}) =>
    tx((t) =>
      shipdeal.createSellerOffer(t, {
        conversationId,
        sellerUserId: seller.id,
        productId: product.id,
        negotiatedCents: 4500,
        quantity,
        mode: "PREORDER",
        optionColor: color,
        estimatedReadyAt: eta,
        ...extra,
      }),
    );
  const pay = (token: string, buyerId: string) =>
    tx((t) =>
      shipdeal.checkoutShipDeal(t, { token, buyerId, fulfillmentType: "PICKUP", contactPhone: "+243810000001" }),
    );

  console.log(`ShipDeal 2.0 — test d'intégration (${tag})`);

  // ─── 1. Création de l'offre ────────────────────────────────────────
  await step("offre : flag serveur coupé → PREORDER_DISABLED", async () => {
    process.env.SHIPDEAL_PREORDER_ENABLED = "0";
    try {
      await expectCode(offer(c1.id, "Rouge"), "PREORDER_DISABLED");
    } finally {
      process.env.SHIPDEAL_PREORDER_ENABLED = "1";
    }
  });
  await step("offre : boutique non vérifiée (KYC absent) → SHOP_NOT_VERIFIED", async () => {
    await expectCode(offer(c1.id, "Rouge"), "SHOP_NOT_VERIFIED");
  });
  // Précommande réservée aux boutiques vérifiées : KYC vendeur approuvé.
  await prisma.sellerKyc.create({ data: { userId: seller.id, status: "APPROVED" } });
  await step("offre : variante obligatoire / inconnue / livraison / date passée", async () => {
    await expectCode(offer(c1.id, null), "VARIANT_REQUIRED");
    await expectCode(offer(c1.id, "Vert"), "BAD_VARIANT");
    await expectCode(offer(c1.id, "Rouge", 1, { shippingCents: 500 }), "SHIPPING_NOT_ALLOWED");
    await expectCode(offer(c1.id, "Rouge", 1, { estimatedReadyAt: new Date(Date.now() - 1000) }), "BAD_ETA");
  });

  const d1 = await offer(c1.id, "rouge", 2); // orthographe normalisée
  const d2 = await offer(c2.id, "Rouge", 1);
  const d3 = await offer(c3.id, "Noir", 1);
  const d4 = await offer(c4.id, "Rouge", 1);
  const d6 = await offer(c2.id, "Noir", 1);
  const dp = await offer(cp.id, "Rouge", 1);

  await step("offre : précommande créée sans stock, variante au format catalogue", async () => {
    assert.equal(d1.mode, "PREORDER");
    assert.equal(d1.status, "PENDING");
    assert.equal(d1.optionColor, "Rouge");
    assert.equal(d1.stage, null);
    assert.equal(d1.totalCents, 9000);
  });

  // ─── 2. Paiement ───────────────────────────────────────────────────
  await step("paiement : vérification retirée depuis l'offre → SHOP_NOT_VERIFIED, rien débité", async () => {
    const before = await usd(b1.id);
    await prisma.sellerKyc.update({ where: { userId: seller.id }, data: { status: "PENDING" } });
    try {
      await expectCode(pay(d1.token, b1.id), "SHOP_NOT_VERIFIED");
    } finally {
      await prisma.sellerKyc.update({ where: { userId: seller.id }, data: { status: "APPROVED" } });
    }
    assert.equal(await usd(b1.id), before);
    assert.equal((await deal(d1.id)).status, "PENDING");
  });
  await step("paiement : prix net versé tout de suite au vendeur vérifié, aucune commande, stock libre inchangé", async () => {
    const before = await usd(b1.id);
    const sellerBefore = await usd(seller.id);
    const r = await pay(d1.token, b1.id);
    assert.equal(r.order, null);
    assert.ok(r.notices.length >= 2);
    const row = await deal(d1.id);
    assert.equal(row.status, "PAID");
    assert.equal(row.stage, "SUPPLY_PENDING");
    assert.equal(row.orderId, null);
    assert.equal(await usd(b1.id), before - 9000);
    assert.ok(row.sellerAdvancedAt, "avance versée au paiement");
    assert.ok((row.sellerAdvanceCents ?? 0) > 0, "avance positive");
    assert.equal(
      (row.sellerAdvanceCents ?? 0) + (row.sellerAdvanceFeeCents ?? 0),
      9000,
      "prix net + commission = prix payé",
    );
    assert.equal(await usd(seller.id), sellerBefore + (row.sellerAdvanceCents ?? 0), "vendeur crédité du net");
    const payments = await prisma.shipDealPayment.findMany({ where: { shipDealId: d1.id } });
    assert.equal(payments.length, 1);
    assert.equal(payments[0].kind, "PRODUCT");
    assert.equal(payments[0].status, "SUCCESS");
    assert.equal((await prisma.product.findUniqueOrThrow({ where: { id: product.id } })).quantity, 0);
    assert.equal(await prisma.order.count({ where: { productId: product.id } }), 0);
  });
  await step("double paiement (à la suite) → ALREADY_PAID, un seul débit", async () => {
    const before = await usd(b1.id);
    await expectCode(pay(d1.token, b1.id), "ALREADY_PAID");
    assert.equal(await usd(b1.id), before);
  });
  await step("double paiement (simultané) → un seul succès, un seul débit", async () => {
    const before = await usd(b2.id);
    const settled = await Promise.allSettled([pay(d6.token, b2.id), pay(d6.token, b2.id)]);
    const ok = settled.filter((s) => s.status === "fulfilled").length;
    assert.equal(ok, 1, `succès : ${ok} — ${settled.map((s) => (s.status === "rejected" ? (s.reason as Coded).code ?? (s.reason as Coded).message : "ok")).join(", ")}`);
    const failed = settled.find((s) => s.status === "rejected") as PromiseRejectedResult;
    assert.equal((failed.reason as Coded).code, "ALREADY_PAID");
    assert.equal(await usd(b2.id), before - 4500);
    assert.equal(
      await prisma.shipDealPayment.count({ where: { shipDealId: d6.id, status: "SUCCESS" } }),
      1,
    );
    assert.equal(
      await prisma.walletTransaction.count({ where: { reference: `ADV-SD-${d6.id.slice(0, 8)}` } }),
      1,
      "une seule avance au vendeur",
    );
  });
  await step("paiement échoué (solde insuffisant) → rien débité, offre payable, trace FAILED", async () => {
    let caught: unknown;
    try {
      await pay(dp.token, poor.id);
    } catch (error) {
      caught = error;
    }
    assert.ok(checkout.isInsufficientFunds(caught), "solde insuffisant attendu");
    await shipdeal.recordFailedShipDealPayment({ token: dp.token, buyerId: poor.id, reason: "INSUFFICIENT_FUNDS" });
    const row = await deal(dp.id);
    assert.equal(row.status, "PENDING");
    assert.equal(row.stage, null);
    assert.equal(await usd(poor.id), 100);
    const payments = await prisma.shipDealPayment.findMany({ where: { shipDealId: dp.id } });
    assert.equal(payments.length, 1);
    assert.equal(payments[0].status, "FAILED");
  });
  await pay(d2.token, b2.id);
  await pay(d3.token, b3.id);
  await pay(d4.token, b4.id);

  // ─── 3. Approvisionnement + retard ─────────────────────────────────
  let rouge = "";
  await step("approvisionnement : FIFO par date de paiement, même variante seulement", async () => {
    const r = await tx((t) =>
      svc.createSupply(t, {
        shopId: shop.id,
        actorUserId: seller.id,
        productId: product.id,
        optionColor: "Rouge",
        expectedQty: 3,
        estimatedAt: eta,
      }),
    );
    rouge = r.supply.id;
    assert.deepEqual(r.linkedDealIds, [d1.id, d2.id]); // 2 + 1 = 3 unités couvertes
    assert.equal((await deal(d1.id)).stage, "SUPPLYING");
    assert.equal((await deal(d4.id)).stage, "SUPPLY_PENDING");
    assert.equal((await deal(d3.id)).stage, "SUPPLY_PENDING");
  });
  await step("retard : nouvelle date + motif sur les précommandes du lot", async () => {
    const later = new Date(eta.getTime() + 5 * 24 * 3600 * 1000);
    const r = await tx((t) =>
      svc.updateSupply(t, {
        supplyId: rouge,
        shopId: shop.id,
        actorUserId: seller.id,
        status: "IN_TRANSIT",
        estimatedAt: later,
        delayReason: "Retard fournisseur",
      }),
    );
    assert.equal(r.notices.filter((n) => n.kind === "delay").length, 2);
    const row = await deal(d1.id);
    assert.ok(row.delayedAt);
    assert.equal(row.delayReason, "Retard fournisseur");
    assert.equal(row.estimatedReadyAt?.getTime(), later.getTime());
    assert.equal(await prisma.shipDealEvent.count({ where: { shipDealId: d1.id, type: "SUPPLY_DELAYED" } }), 1);
  });

  // ─── 4. Réception partielle, double réception, contrôle ───────────
  let receipt1 = "";
  await step("réception partielle non contrôlée → aucune attribution", async () => {
    const r = await tx((t) =>
      svc.recordReceipt(t, {
        supplyId: rouge,
        shopId: shop.id,
        actorUserId: seller.id,
        idempotencyKey: `${tag}-r1`,
        receivedQty: 2,
      }),
    );
    receipt1 = r.receipt.id;
    assert.equal(r.receipt.status, "PENDING_CHECK");
    assert.equal(r.allocated, 0);
    assert.equal((await deal(d1.id)).allocatedQty, 0);
  });
  await step("double réception (même clé) → une seule ligne, cumul inchangé", async () => {
    const r = await tx((t) =>
      svc.recordReceipt(t, {
        supplyId: rouge,
        shopId: shop.id,
        actorUserId: seller.id,
        idempotencyKey: `${tag}-r1`,
        receivedQty: 2,
      }),
    );
    assert.equal(r.replayed, true);
    const supply = await prisma.shipDealSupply.findUniqueOrThrow({ where: { id: rouge } });
    assert.equal(supply.receivedQty, 2);
    assert.equal(await prisma.shipDealReceipt.count({ where: { supplyId: rouge } }), 1);
  });
  await step("contrôle : 1 acceptée + 1 endommagée → 1 unité attribuée (FIFO)", async () => {
    const r = await tx((t) =>
      svc.verifyReceipt(t, {
        receiptId: receipt1,
        shopId: shop.id,
        actorUserId: seller.id,
        acceptedQty: 1,
        damagedQty: 1,
      }),
    );
    assert.equal(r.allocated, 1);
    const row = await deal(d1.id);
    assert.equal(row.allocatedQty, 1);
    assert.equal(row.stage, "PARTIALLY_RECEIVED");
    const moves = await prisma.stockMovement.findMany({ where: { supplyId: rouge } });
    assert.equal(moves.find((m) => m.pool === "RESERVED")?.quantity, 1);
    assert.equal(moves.find((m) => m.pool === "DAMAGED")?.quantity, 1);
    assert.equal((await prisma.product.findUniqueOrThrow({ where: { id: product.id } })).quantity, 0);
    await expectCode(
      tx((t) => svc.verifyReceipt(t, { receiptId: receipt1, shopId: shop.id, actorUserId: seller.id, acceptedQty: 1 })),
      "ALREADY_VERIFIED",
    );
  });
  await step("pas de « prêt » tant que tout n'est pas reçu", async () => {
    const r = await tx((t) => svc.markReady(t, { dealIds: [d1.id], shopIds: [shop.id], actorUserId: seller.id }));
    assert.deepEqual(r.ready, []);
    assert.equal(r.skipped[0]?.code, "NOT_READY");
    assert.equal((await deal(d1.id)).readyAt, null);
  });
  await step("mauvaise variante → VARIANT_MISMATCH", async () => {
    await expectCode(
      tx((t) => svc.allocateSupply(t, { supplyId: rouge, actorUserId: seller.id, dealIds: [d3.id] })),
      "VARIANT_MISMATCH",
    );
  });
  await step("2e réception contrôlée : les 2 unités vont à d1 puis d2", async () => {
    const r = await tx((t) =>
      svc.recordReceipt(t, {
        supplyId: rouge,
        shopId: shop.id,
        actorUserId: seller.id,
        idempotencyKey: `${tag}-r2`,
        receivedQty: 2,
        acceptedQty: 2,
      }),
    );
    assert.equal(r.allocated, 2);
    const [x1, x2] = [await deal(d1.id), await deal(d2.id)];
    assert.equal(x1.stage, "RECEIVED");
    assert.equal(x1.allocatedQty, 2);
    assert.equal(x2.stage, "RECEIVED");
    const supply = await prisma.shipDealSupply.findUniqueOrThrow({ where: { id: rouge } });
    assert.equal(supply.acceptedQty, 3);
    assert.equal(supply.allocatedQty, 3);
    assert.equal(supply.status, "RECEIVED");
  });
  await step("contrainte SQL : impossible d'attribuer plus que les unités acceptées", async () => {
    let failed = false;
    try {
      await prisma.$executeRaw`UPDATE ship_deal_supply SET "allocatedQty" = "acceptedQty" + 1 WHERE id = ${rouge}`;
    } catch {
      failed = true;
    }
    assert.ok(failed, "la base aurait dû refuser");
  });

  // ─── 5. Concurrence sur l'attribution (lot Noir) ───────────────────
  let noir = "";
  await step("attribution simultanée : jamais plus d'unités que reçues", async () => {
    const created = await tx((t) =>
      svc.createSupply(t, { shopId: shop.id, actorUserId: seller.id, productId: product.id, optionColor: "Noir", expectedQty: 1 }),
    );
    noir = created.supply.id;
    const rec = await tx((t) =>
      svc.recordReceipt(t, { supplyId: noir, shopId: shop.id, actorUserId: seller.id, idempotencyKey: `${tag}-n1`, receivedQty: 1 }),
    );
    const settled = await Promise.allSettled([
      tx((t) => svc.verifyReceipt(t, { receiptId: rec.receipt.id, shopId: shop.id, actorUserId: seller.id, acceptedQty: 1 })),
      tx((t) => svc.allocateSupply(t, { supplyId: noir, actorUserId: seller.id })),
      tx((t) => svc.allocateSupply(t, { supplyId: noir, actorUserId: seller.id })),
    ]);
    noRejection(settled);
    const supply = await prisma.shipDealSupply.findUniqueOrThrow({ where: { id: noir } });
    const active = await prisma.shipDealAllocation.aggregate({
      where: { supplyId: noir, status: "ACTIVE" },
      _sum: { quantity: true },
    });
    assert.equal(supply.allocatedQty, 1);
    assert.equal(active._sum.quantity, 1);
    // d6 payée avant d3 et rattachée au lot : elle passe en premier
    assert.equal((await deal(d6.id)).allocatedQty, 1);
    assert.equal((await deal(d3.id)).allocatedQty, 0);
  });
  await step("correction : retrait d'une attribution complète (RECEIVED → SUPPLYING) puis réattribution concurrente", async () => {
    const alloc = await prisma.shipDealAllocation.findFirstOrThrow({ where: { supplyId: noir, status: "ACTIVE" } });
    assert.equal(alloc.shipDealId, d6.id);
    await tx((t) => svc.releaseAllocation(t, { allocationId: alloc.id, shopId: shop.id, actorUserId: seller.id, reason: "Erreur de colis" }));
    assert.equal((await deal(d6.id)).stage, "SUPPLYING");
    assert.equal((await deal(d6.id)).allocatedQty, 0);
    const settled = await Promise.allSettled([
      tx((t) => svc.allocateSupply(t, { supplyId: noir, actorUserId: seller.id, dealIds: [d6.id] })),
      tx((t) => svc.allocateSupply(t, { supplyId: noir, actorUserId: seller.id })),
    ]);
    noRejection(settled);
    const supply = await prisma.shipDealSupply.findUniqueOrThrow({ where: { id: noir } });
    assert.equal(supply.allocatedQty, 1);
    assert.equal((await deal(d6.id)).stage, "RECEIVED");
    assert.equal((await deal(d3.id)).allocatedQty, 0);
  });

  // ─── 6. Colis prêt + notification dédupliquée ──────────────────────
  await step("prêt → une seule notification « prêt » même envoyée deux fois", async () => {
    const r = await tx((t) => svc.markReady(t, { dealIds: [d1.id, d2.id, d3.id, d6.id], shopIds: [shop.id], actorUserId: seller.id }));
    assert.deepEqual([...r.ready].sort(), [d1.id, d2.id, d6.id].sort());
    assert.deepEqual(r.skipped, [{ id: d3.id, code: "NOT_READY" }]);
    const n1 = r.notices.filter((n) => n.dealId === d1.id);
    await sendPreorderNotices(n1);
    await sendPreorderNotices(n1);
    const jobs = await prisma.notificationJob.count({
      where: { userId: b1.id, dedupeKey: { startsWith: `shipdeal:${d1.id}:ready:` } },
    });
    assert.equal(jobs, 1);
    assert.equal(await prisma.shipDealEvent.count({ where: { shipDealId: d1.id, type: "READY_NOTIFIED" } }), 1);
    const again = await tx((t) => svc.markReady(t, { dealIds: [d1.id], shopIds: [shop.id], actorUserId: seller.id }));
    assert.deepEqual(again.ready, []);
  });
  await step("retrait impossible avant « prêt » (d4 non reçu)", async () => {
    await expectCode(tx((t) => svc.choosePickup(t, { dealId: d4.id, buyerId: b4.id, contactPhone: "+243810000004" })), "NOT_READY");
  });

  // ─── 7. Permissions ────────────────────────────────────────────────
  await step("permissions : autre acheteur, autre boutique, acheteur non vendeur", async () => {
    await expectCode(tx((t) => svc.choosePickup(t, { dealId: d1.id, buyerId: b2.id, contactPhone: "+243810000002" })), "FORBIDDEN_BUYER");
    await expectCode(tx((t) => svc.updateSupply(t, { supplyId: rouge, shopId: otherShop.id, actorUserId: other.id, note: "x" })), "NOT_FOUND");
    const r = await tx((t) => svc.markReady(t, { dealIds: [d4.id], shopIds: [otherShop.id], actorUserId: other.id }));
    assert.equal(r.skipped[0]?.code, "NOT_FOUND");
    const access = await assertCanManageShop(b1.id, shop.id);
    assert.equal(access.ok, false);
    const otherAccess = await assertCanManageShop(other.id, shop.id);
    assert.equal(otherAccess.ok, false);
  });

  // ─── 8. Retrait en boutique → remise → vendeur payé ───────────────
  await step("retrait : commande SHIPDEAL créée à ce moment, QR, double envoi sans doublon", async () => {
    const r = await tx((t) => svc.choosePickup(t, { dealId: d1.id, buyerId: b1.id, contactPhone: "+243810000001" }));
    const again = await tx((t) => svc.choosePickup(t, { dealId: d1.id, buyerId: b1.id, contactPhone: "+243810000001" }));
    assert.equal(again.replayed, true);
    assert.equal(again.orderId, r.orderId);
    const order = await prisma.order.findUniqueOrThrow({ where: { id: r.orderId }, include: { pickupReceipt: true } });
    assert.equal(order.purchaseType, "SHIPDEAL");
    assert.equal(order.quantity, 2);
    assert.equal(order.productCents, 9000);
    assert.equal(order.shippingCents, 0);
    assert.equal(order.status, "READY_FOR_PICKUP");
    assert.ok(order.pickupReceipt?.qrPayload);
    assert.equal(await prisma.order.count({ where: { productId: product.id } }), 1);
    assert.equal((await deal(d1.id)).stage, "FULFILLMENT_SELECTED");
  });
  await step("remise confirmée → précommande terminée, sortie de stock réservé, pas de second versement au vendeur", async () => {
    const row = await deal(d1.id);
    const sellerBefore = await usd(seller.id);
    const buyerBefore = await usd(b1.id);
    await tx(async (t) => {
      await t.pickupReceipt.update({ where: { orderId: row.orderId! }, data: { scannedAt: new Date(), redeemedAt: new Date() } });
      await t.order.update({ where: { id: row.orderId! }, data: { status: "PICKED_UP" } });
      await checkout.releaseEscrowToSeller(t, row.orderId!);
    });
    const done = await deal(d1.id);
    assert.equal(done.stage, "COMPLETED");
    assert.ok(done.completedAt);
    const handover = await prisma.stockMovement.aggregate({
      where: { shipDealId: d1.id, kind: "PREORDER_HANDOVER" },
      _sum: { quantity: true },
    });
    assert.equal(handover._sum.quantity, -2);
    assert.equal(await usd(seller.id), sellerBefore, "avance déjà versée : aucun second crédit");
    assert.equal(await usd(b1.id), buyerBefore, "l'acheteur ne repaie rien");
    const settledOrder = await prisma.order.findUniqueOrThrow({ where: { id: row.orderId! } });
    assert.ok(settledOrder.escrowReleasedAt, "commande soldée");
    assert.equal(settledOrder.saleFeeCents, row.sellerAdvanceFeeCents, "commission figée au paiement");
    if ((row.sellerAdvanceFeeCents ?? 0) > 0) {
      const fee = await prisma.platformFee.findUnique({
        where: { orderId_kind: { orderId: row.orderId!, kind: "SALE" } },
      });
      assert.ok(fee, "commission enregistrée à la remise");
    }
    assert.equal((await prisma.product.findUniqueOrThrow({ where: { id: product.id } })).quantity, 0);
  });
  await step("souci après remise → le support rembourse : avance reprise en entier, précommande « remboursée »", async () => {
    const row = await deal(d1.id);
    const before = { seller: await usd(seller.id), buyer: await usd(b1.id) };
    const issue = await prisma.orderIssue.create({
      data: { orderId: row.orderId!, buyerId: b1.id, shopId: shop.id, type: "DEFECT", description: "Article cassé à l'arrivée" },
    });
    const r = await tx((t) => orderRefund.decideOrderRefund(t, { issueId: issue.id, supportUserId: other.id, note: "Photo reçue" }));
    assert.equal(r.status, "refunded");
    assert.equal(r.plan.sellerNetCents, row.sellerAdvanceCents);
    assert.equal(await usd(b1.id), before.buyer + 9000);
    assert.equal(await usd(seller.id), before.seller - r.plan.sellerDueCents);
    const after = await deal(d1.id);
    assert.equal(after.stage, "REFUNDED");
    assert.ok(after.sellerAdvanceReclaimedAt);
    assert.equal((await prisma.product.findUniqueOrThrow({ where: { id: product.id } })).quantity, 0, "stock inchangé");
    // remise dans l'état attendu par la suite : le vendeur garde son solde
    await prisma.$transaction(async (t) => {
      const { applyBucketDelta } = await import("../src/lib/wallet-buckets");
      const w = await t.wallet.findUniqueOrThrow({ where: { userId: seller.id } });
      await t.wallet.update({ where: { id: w.id }, data: applyBucketDelta(w, "USD", r.plan.sellerDueCents, "VENDOR") });
    });
  });

  // ─── 9. Livraison payée à part ─────────────────────────────────────
  await step("livraison : rien facturé avant acceptation des frais, frais modifiés refusés", async () => {
    const before = await usd(b2.id);
    await tx((t) =>
      svc.requestDelivery(t, {
        dealId: d2.id,
        buyerId: b2.id,
        contactPhone: "+243810000002",
        address: { city: "Kinshasa", commune: "Gombe", avenue: "Av. du Test" },
      }),
    );
    const q = await tx((t) => svc.quoteDelivery(t, { dealId: d2.id, actorUserId: seller.id, feeCents: 300 }));
    assert.equal((await deal(d2.id)).stage, "DELIVERY_FEE_PENDING");
    assert.equal(await usd(b2.id), before);
    assert.equal(await prisma.order.count({ where: { productId: product.id, buyerId: b2.id } }), 0);
    await expectCode(
      tx((t) => svc.acceptDeliveryFee(t, { dealId: d2.id, buyerId: b2.id, fulfillmentId: q.fulfillmentId, expectedFeeCents: 250 })),
      "FEE_CHANGED",
    );
    assert.equal(await usd(b2.id), before);
  });
  await step("frais acceptés : débit des frais seuls, commande livraison, double envoi sans redébit", async () => {
    const before = await usd(b2.id);
    const f = await prisma.shipDealFulfillment.findFirstOrThrow({ where: { shipDealId: d2.id, status: "QUOTED" } });
    const r = await tx((t) => svc.acceptDeliveryFee(t, { dealId: d2.id, buyerId: b2.id, fulfillmentId: f.id, expectedFeeCents: 300 }));
    const again = await tx((t) => svc.acceptDeliveryFee(t, { dealId: d2.id, buyerId: b2.id, fulfillmentId: f.id, expectedFeeCents: 300 }));
    assert.equal(again.replayed, true);
    assert.equal(await usd(b2.id), before - 300);
    const order = await prisma.order.findUniqueOrThrow({ where: { id: r.orderId } });
    assert.equal(order.purchaseType, "SHIPDEAL");
    assert.equal(order.fulfillmentType, "DELIVERY");
    assert.equal(order.shippingCents, 300);
    assert.equal(order.totalCents, 4500 + 300);
    const payments = await prisma.shipDealPayment.findMany({ where: { shipDealId: d2.id, status: "SUCCESS" } });
    assert.deepEqual(payments.map((p) => p.kind).sort(), ["DELIVERY", "PRODUCT"]);
  });
  await step("commande de remise annulée → avance reprise au vendeur, produit + livraison remboursés, précommande REFUNDED", async () => {
    const row = await deal(d2.id);
    const buyerBefore = await usd(b2.id);
    const sellerBefore = await usd(seller.id);
    await tx((t) => checkout.cancelOrder(t, b2.id, row.orderId!));
    const done = await deal(d2.id);
    assert.equal(done.stage, "REFUNDED");
    assert.equal(await usd(b2.id), buyerBefore + 4800);
    assert.ok(done.sellerAdvanceReclaimedAt, "avance reprise");
    assert.equal(await usd(seller.id), sellerBefore - (row.sellerAdvanceCents ?? 0), "vendeur débité de l'avance");
    assert.equal(await prisma.shipDealPayment.count({ where: { shipDealId: d2.id, status: "SUCCESS" } }), 0);
    assert.equal(await prisma.shipDealAllocation.count({ where: { shipDealId: d2.id, status: "ACTIVE" } }), 0);
    assert.equal((await prisma.product.findUniqueOrThrow({ where: { id: product.id } })).quantity, 0, "pas de remise en stock libre");
  });

  // ─── 10. Indisponible → remboursement intégral ─────────────────────
  const drainSeller = async () => {
    const w = await prisma.wallet.findUniqueOrThrow({ where: { userId: seller.id } });
    // le vendeur a dépensé l'avance (retrait) : il ne reste que 1,00 $
    await prisma.wallet.update({
      where: { id: w.id },
      data: { usdCents: 100, balanceCents: 100, buyerUsdCents: 0, vendorUsdCents: 100, courierUsdCents: 0 },
    });
    return w;
  };
  const restoreSeller = (w: Awaited<ReturnType<typeof drainSeller>>) =>
    prisma.wallet.update({
      where: { id: w.id },
      data: {
        usdCents: w.usdCents,
        balanceCents: w.balanceCents,
        buyerUsdCents: w.buyerUsdCents,
        vendorUsdCents: w.vendorUsdCents,
        courierUsdCents: w.courierUsdCents,
      },
    });
  let d3Advance = 0;
  await step("portefeuille vendeur insuffisant → annulation enregistrée, remboursement en attente, retraits et précommandes bloqués", async () => {
    const before = await usd(b3.id);
    d3Advance = (await deal(d3.id)).sellerAdvanceCents ?? 0;
    const w = await drainSeller();
    try {
      const r = await tx((t) => svc.cancelPreorderBySeller(t, { dealId: d3.id, actorUserId: seller.id, reason: "Rupture fournisseur", unavailable: true }));
      assert.equal(r.refundCents, 0);
      assert.ok(r.refundDue, "remboursement en attente");
      const days = (r.refundDue!.deadline.getTime() - Date.now()) / 86_400_000;
      assert.ok(days > 6.9 && days < 7.1, `délai de 7 jours (${days.toFixed(2)})`);
      assert.deepEqual(r.notices.map((n) => `${n.kind}:${n.to}`).sort(), ["refundDue:seller", "refundPending:buyer"]);
      assert.equal(await usd(b3.id), before, "acheteur pas encore remboursé");
      assert.equal(await usd(seller.id), 100, "vendeur non débité");
      const row = await deal(d3.id);
      assert.equal(row.stage, "UNAVAILABLE");
      assert.ok(row.refundDueAt && row.refundDueDeadline);
      assert.equal(row.sellerAdvanceReclaimedAt, null);
      assert.equal(await prisma.shipDealAllocation.count({ where: { shipDealId: d3.id, status: "ACTIVE" } }), 0);
      assert.ok(await refundDue.refundDueBlockMessage(prisma, seller.id), "retraits et transferts bloqués");
      await expectCode(offer(c3.id, "Noir"), "REFUND_DUE");
      // portefeuille toujours vide : la relance attend
      const wait = await tx((t) => svc.settleDueRefund(t, { dealId: d3.id }));
      assert.equal(wait.status, "waiting");
      assert.equal(await usd(b3.id), before);
    } finally {
      await restoreSeller(w);
    }
  });
  await step("fonds revenus → acheteur remboursé automatiquement, avance reprise une fois", async () => {
    const before = await usd(b3.id);
    const sellerBefore = await usd(seller.id);
    const r = await runRefundDueJob({ shopIds: [shop.id] });
    assert.equal(r.refunded, 1, JSON.stringify(r));
    assert.equal(await usd(b3.id), before + 4500);
    assert.equal(await usd(seller.id), sellerBefore - d3Advance, "avance reprise");
    const row = await deal(d3.id);
    assert.equal(row.stage, "REFUNDED");
    assert.equal(row.refundedCents, 4500);
    assert.equal(await refundDue.refundDueBlockMessage(prisma, seller.id), null, "plus rien de bloqué");
    const again = await runRefundDueJob({ shopIds: [shop.id] });
    assert.equal(again.checked, 0);
    await expectCode(
      tx((t) => svc.cancelPreorderBySeller(t, { dealId: d3.id, actorUserId: seller.id, reason: "x", unavailable: true })),
      "NOT_CANCELLABLE",
    );
    assert.equal(await usd(b3.id), before + 4500);
    assert.equal(await usd(seller.id), sellerBefore - d3Advance, "pas de seconde reprise");
    assert.equal(await prisma.shipDealPayment.count({ where: { shipDealId: d3.id, status: "REFUNDED" } }), 1);
  });

  // ─── 11. Demande d'annulation + surplus vers le stock libre ───────
  await step("annulation demandée : refusée → étape précédente ; unités dues non versées au stock", async () => {
    await tx((t) => svc.requestCancel(t, { dealId: d4.id, buyerId: b4.id, reason: "Je n'en ai plus besoin" }));
    assert.equal((await deal(d4.id)).stage, "CANCEL_REQUESTED");
    // unité reçue pendant la demande : pas attribuée, mais pas libérable non plus
    const rec = await tx((t) =>
      svc.recordReceipt(t, { supplyId: rouge, shopId: shop.id, actorUserId: seller.id, idempotencyKey: `${tag}-r3`, receivedQty: 1, acceptedQty: 1 }),
    );
    assert.equal(rec.allocated, 0);
    await expectCode(
      tx((t) => svc.releaseSurplusToStock(t, { supplyId: rouge, shopId: shop.id, actorUserId: seller.id, quantity: 1 })),
      "PREORDERS_WAITING",
    );
    await tx((t) => svc.resolveCancelRequest(t, { dealId: d4.id, actorUserId: seller.id, accept: false, note: "Déjà en route" }));
    assert.equal((await deal(d4.id)).stage, "SUPPLY_PENDING");
  });
  await step("annulation acceptée → remboursement ; surplus versé au stock libre", async () => {
    await tx((t) => svc.allocateSupply(t, { supplyId: rouge, actorUserId: seller.id, dealIds: [d4.id] }));
    assert.equal((await deal(d4.id)).stage, "RECEIVED");
    const before = await usd(b4.id);
    const sellerBefore = await usd(seller.id);
    const advance = (await deal(d4.id)).sellerAdvanceCents ?? 0;
    await tx((t) => svc.requestCancel(t, { dealId: d4.id, buyerId: b4.id, reason: "Finalement non" }));
    const r = await tx((t) => svc.resolveCancelRequest(t, { dealId: d4.id, actorUserId: seller.id, accept: true }));
    assert.equal(r.refundCents, 4500);
    assert.equal(await usd(b4.id), before + 4500);
    assert.equal(await usd(seller.id), sellerBefore - advance, "avance reprise au vendeur");
    assert.equal((await deal(d4.id)).stage, "REFUNDED");
    await tx((t) => svc.releaseSurplusToStock(t, { supplyId: rouge, shopId: shop.id, actorUserId: seller.id, quantity: 1 }));
    const p = await prisma.product.findUniqueOrThrow({ where: { id: product.id } });
    assert.equal(p.quantity, 1);
    const moves = await prisma.stockMovement.findMany({ where: { supplyId: rouge, kind: "RELEASE_TO_FREE_STOCK" } });
    assert.deepEqual(moves.map((m) => `${m.pool}:${m.quantity}`).sort(), ["FREE:1", "RESERVED:-1"]);
  });

  // ─── 12. Achat classique (REAL_STOCK) inchangé ─────────────────────
  const classic = await prisma.product.create({
    data: { shopId: shop.id, title: `${tag} classique`, priceCents: 1000, currency: "USD", category: "mode", quantity: 1, status: "ACTIVE" },
  });
  const buy = (buyerId: string, productId: string, quantity = 1) =>
    tx((t) => checkout.purchaseProduct(t, buyerId, productId, { fulfillmentType: "PICKUP", contactPhone: "+243810000009" }, { quantity }));
  await step("achat classique : REAL_STOCK, stock décrémenté, produit SOLD", async () => {
    const r = await buy(b3.id, classic.id);
    assert.equal(r.order.purchaseType, "REAL_STOCK");
    assert.equal(r.order.quantity, 1);
    const p = await prisma.product.findUniqueOrThrow({ where: { id: classic.id } });
    assert.equal(p.quantity, 0);
    assert.equal(p.status, "SOLD");
  });
  await step("dernière unité achetée deux fois en même temps → une seule vente", async () => {
    const last = await prisma.product.create({
      data: { shopId: shop.id, title: `${tag} dernier`, priceCents: 1000, currency: "USD", category: "mode", quantity: 1, status: "ACTIVE" },
    });
    const settled = await Promise.allSettled([buy(b3.id, last.id), buy(b4.id, last.id)]);
    assert.equal(settled.filter((s) => s.status === "fulfilled").length, 1);
    const p = await prisma.product.findUniqueOrThrow({ where: { id: last.id } });
    assert.equal(p.quantity, 0);
    assert.equal(await prisma.order.count({ where: { productId: last.id } }), 1);
  });
  await step("annulation d'un achat de 3 unités → 3 unités remises en stock", async () => {
    const multi = await prisma.product.create({
      data: { shopId: shop.id, title: `${tag} multi`, priceCents: 1000, currency: "USD", category: "mode", quantity: 5, status: "ACTIVE" },
    });
    const r = await buy(b3.id, multi.id, 3);
    assert.equal(r.order.quantity, 3);
    assert.equal((await prisma.product.findUniqueOrThrow({ where: { id: multi.id } })).quantity, 2);
    await tx((t) => checkout.cancelOrder(t, b3.id, r.order.id));
    assert.equal((await prisma.product.findUniqueOrThrow({ where: { id: multi.id } })).quantity, 5);
  });

  // ─── 13. Avance non rendue à temps → suspension, puis réactivation ─
  await step("délai dépassé → boutiques du vendeur suspendues, une seule fois ; autre vendeur intact", async () => {
    const d8 = await offer(c3.id, "Noir");
    await pay(d8.token, b3.id);
    const before = await usd(b3.id);
    const w = await drainSeller();
    try {
      const r = await tx((t) => svc.cancelPreorderBySeller(t, { dealId: d8.id, actorUserId: seller.id, reason: "Fournisseur disparu", unavailable: true }));
      assert.ok(r.refundDue);
      await prisma.shipDeal.update({ where: { id: d8.id }, data: { refundDueDeadline: new Date(Date.now() - 60_000) } });
      const first = await runRefundDueJob({ shopIds: [shop.id] });
      assert.equal(first.suspended, 1, JSON.stringify(first));
      const s1 = await prisma.shop.findUniqueOrThrow({ where: { id: shop.id } });
      assert.equal(s1.isActive, false);
      assert.equal(s1.suspendedReason, refundDue.REFUND_OVERDUE_REASON);
      assert.ok((await deal(d8.id)).refundDueSuspendedAt);
      assert.equal((await prisma.shop.findUniqueOrThrow({ where: { id: otherShop.id } })).isActive, true);
      const second = await runRefundDueJob({ shopIds: [shop.id] });
      assert.equal(second.suspended, 0, "pas de seconde suspension");
      assert.equal(second.waiting, 1);
      assert.equal(await usd(b3.id), before, "toujours en attente");
    } finally {
      await restoreSeller(w);
    }
    const settled = await runRefundDueJob({ shopIds: [shop.id] });
    assert.equal(settled.refunded, 1, JSON.stringify(settled));
    assert.equal(await usd(b3.id), before + 4500, "remboursé dès le rechargement");
    const s2 = await prisma.shop.findUniqueOrThrow({ where: { id: shop.id } });
    assert.equal(s2.isActive, true, "boutique réactivée");
    assert.equal(s2.suspendedReason, null);
    assert.equal((await deal(d8.id)).stage, "REFUNDED");
  });

  // ─── Bilan ─────────────────────────────────────────────────────────
  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} scénarios OK`);
  await prisma.$disconnect();
  if (failed.length) process.exit(1);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
