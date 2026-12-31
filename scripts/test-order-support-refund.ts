/**
 * Remboursement après remise, décidé par le support — test d'intégration,
 * base de TEST uniquement (voir src/lib/order-refund.ts).
 *
 * Règles vérifiées : article remboursé en entier ; livraison remboursée
 * seulement si le livreur n'a jamais récupéré l'article ; le vendeur rend
 * exactement ce qu'il a reçu ; sinon attente, blocage, suspension puis
 * réactivation ; jamais deux remboursements ; la somme portefeuilles +
 * trésorerie ne change pas.
 *
 *   DATABASE_URL=<base de test> node --import tsx scripts/test-order-support-refund.ts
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

type Cur = "USD" | "CDF";

async function main() {
  const { prisma } = await import("../src/lib/prisma");
  const checkout = await import("../src/lib/checkout");
  const refunds = await import("../src/lib/order-refund");
  const { runRefundDueJob } = await import("../src/lib/shipdeal-preorder/refund-due-job");
  const refundDue = await import("../src/lib/shipdeal-preorder/refund-due");
  const { getDeletionTodos } = await import("../src/lib/account-deletion");
  const { walletCents } = await import("../src/lib/money");
  const { applyBucketDelta, drainBucketsData } = await import("../src/lib/wallet-buckets");

  const tag = `osr-${Date.now().toString(36)}`;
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
  async function expectCode(p: Promise<unknown>, code: string) {
    await assert.rejects(p, (error: unknown) => {
      assert.equal((error as { code?: string }).code, code, String(error));
      return true;
    });
  }

  // ─── Données ───────────────────────────────────────────────────────
  let seq = Math.floor(Math.random() * 9_000_000);
  const people: string[] = [];
  const mkUser = async (role: string, cents = 0) => {
    seq += 1;
    const user = await prisma.user.create({
      data: {
        name: `${tag} ${role}`,
        email: `${tag}-${role}@test.local`,
        emailVerified: true,
        phone: `+24398${String(seq).padStart(7, "0")}`,
      },
    });
    await prisma.wallet.create({
      data: {
        userId: user.id,
        currency: "USD",
        balanceCents: cents,
        usdCents: cents,
        buyerUsdCents: cents,
        cdfCents: cents * 2000,
        buyerCdfCents: cents * 2000,
      },
    });
    people.push(user.id);
    return user;
  };
  const buyer = await mkUser("buyer", 100_000);
  const support = await mkUser("support");
  const creator = await mkUser("creator");
  const courierUser = await mkUser("courier");
  const org = await prisma.organization.create({ data: { name: tag, slug: tag } });
  const courier = await prisma.courier.create({
    data: { name: `${tag} livreur`, phone: "+243980000001", lat: -4.3, lng: 15.3, userId: courierUser.id },
  });
  let shopSeq = 0;
  const mkShop = async () => {
    shopSeq += 1;
    const seller = await mkUser(`seller${shopSeq}`);
    const shop = await prisma.shop.create({
      data: { organizationId: org.id, name: `${tag} shop${shopSeq}`, slug: `${tag}-shop${shopSeq}`, ownerUserId: seller.id },
    });
    return { seller, shop };
  };
  const main = await mkShop();
  const mkProduct = (shopId: string, currency: Cur = "USD", creatorCommissionBps = 0) =>
    prisma.product.create({
      data: {
        shopId,
        title: `${tag} sac`,
        priceCents: currency === "USD" ? 5000 : 10_000_000,
        currency,
        category: "mode",
        quantity: 50,
        status: "ACTIVE",
        creatorCommissionBps,
      },
    });
  const product = await mkProduct(main.shop.id);

  const wallet = (userId: string) => prisma.wallet.findUniqueOrThrow({ where: { userId } });
  const bal = async (userId: string, cur: Cur = "USD") => walletCents(await wallet(userId), cur);
  const treasury = async (cur: Cur) => {
    const t = await prisma.platformTreasury.findUnique({ where: { id: "chipshop" } });
    return cur === "USD" ? (t?.usdCents ?? 0) : (t?.cdfCents ?? 0);
  };
  /** Tout l'argent du test : portefeuilles + trésorerie. */
  const money = async (cur: Cur = "USD") => {
    let sum = await treasury(cur);
    for (const id of people) sum += await bal(id, cur);
    return sum;
  };
  const noNegative = async () => {
    for (const id of people) {
      const w = await wallet(id);
      for (const [key, value] of Object.entries(w)) {
        if (key.endsWith("Cents")) assert.ok(Number(value) >= 0, `${key} négatif : ${value}`);
      }
    }
  };
  const drain = (userId: string, cents: number) =>
    tx(async (t) => {
      const w = await t.wallet.findUniqueOrThrow({ where: { userId } });
      await t.wallet.update({ where: { id: w.id }, data: drainBucketsData(w, "USD", cents) });
    });
  const credit = (userId: string, cents: number) =>
    tx(async (t) => {
      const w = await t.wallet.findUniqueOrThrow({ where: { userId } });
      await t.wallet.update({ where: { id: w.id }, data: applyBucketDelta(w, "USD", cents, "BUYER") });
    });

  const SHIPPING = 300;
  /** Achat ; `delivery` ajoute un transport payé par l'acheteur. */
  const buy = async (
    opts: {
      productId?: string;
      delivery?: boolean;
      courier?: boolean;
      data?: Prisma.OrderUncheckedUpdateInput;
    } = {},
  ) => {
    const r = await tx((t) =>
      checkout.purchaseProduct(t, buyer.id, opts.productId ?? product.id, {
        fulfillmentType: "PICKUP",
        contactPhone: "+243810000009",
      }),
    );
    if (opts.delivery) {
      await drain(buyer.id, SHIPPING);
      await prisma.order.update({
        where: { id: r.order.id },
        data: {
          fulfillmentType: "DELIVERY",
          shippingCents: SHIPPING,
          totalCents: { increment: SHIPPING },
          ...(opts.courier ? { courierId: courier.id, status: "ASSIGNED" } : {}),
        },
      });
    }
    if (opts.data) await prisma.order.update({ where: { id: r.order.id }, data: opts.data });
    return r.order.id;
  };
  const handOver = (orderId: string) =>
    tx(async (t) => {
      const o = await t.order.findUniqueOrThrow({ where: { id: orderId } });
      await t.pickupReceipt.update({ where: { orderId }, data: { scannedAt: new Date(), redeemedAt: new Date() } });
      await t.order.update({
        where: { id: orderId },
        data: { status: o.fulfillmentType === "DELIVERY" ? "DELIVERED" : "PICKED_UP" },
      });
      await checkout.releaseEscrowToSeller(t, orderId);
    });
  const report = async (orderId: string, status: "OPEN" | "REJECTED" = "OPEN") => {
    const o = await prisma.order.findUniqueOrThrow({ where: { id: orderId } });
    return prisma.orderIssue.create({
      data: { orderId, buyerId: o.buyerId, shopId: o.shopId, type: "DEFECT", description: "Article cassé à l'arrivée", status },
    });
  };
  const decide = (issueId: string, extra: { expectedRefundCents?: number; supportUserId?: string } = {}) =>
    tx((t) =>
      refunds.decideOrderRefund(t, {
        issueId,
        supportUserId: extra.supportUserId ?? support.id,
        note: "Photo reçue, article cassé",
        expectedRefundCents: extra.expectedRefundCents,
      }),
    );
  const order = (id: string) => prisma.order.findUniqueOrThrow({ where: { id }, include: { supportRefund: true } });
  const refundTxns = (orderId: string) =>
    prisma.walletTransaction.count({ where: { type: "REFUND", reference: `REF-${orderId.slice(0, 8)}` } });

  console.log(`Remboursement après remise — base ${dbName}, tag ${tag}`);

  // ─── Retrait en boutique ───────────────────────────────────────────
  for (const cur of ["USD", "CDF"] as Cur[]) {
    await step(`retrait (${cur}) : tout le monde revient au solde d'avant l'achat, stock non remis`, async () => {
      const p = cur === "USD" ? product : await mkProduct(main.shop.id, "CDF");
      const before = { buyer: await bal(buyer.id, cur), seller: await bal(main.seller.id, cur), treasury: await treasury(cur), sum: await money(cur) };
      const id = await buy({ productId: p.id });
      const stock = (await prisma.product.findUniqueOrThrow({ where: { id: p.id } })).quantity;
      await handOver(id);
      assert.ok((await bal(main.seller.id, cur)) > before.seller, "vendeur payé");
      const r = await decide((await report(id)).id);
      assert.equal(r.status, "refunded");
      assert.equal(r.plan.shippingRefundCents, 0);
      assert.equal(await bal(buyer.id, cur), before.buyer);
      assert.equal(await bal(main.seller.id, cur), before.seller);
      assert.equal(await treasury(cur), before.treasury);
      assert.equal(await money(cur), before.sum);
      const o = await order(id);
      assert.equal(o.status, "REFUNDED");
      assert.equal(o.supportRefund?.status, "REFUNDED");
      assert.equal((await prisma.product.findUniqueOrThrow({ where: { id: p.id } })).quantity, stock, "stock inchangé");
      const fee = await prisma.platformFee.findUniqueOrThrow({ where: { orderId_kind: { orderId: id, kind: "SALE" } } });
      assert.ok(fee.reversedAt, "commission annulée");
    });
  }

  // ─── Livraison ─────────────────────────────────────────────────────
  await step("livraison, colis scanné par le livreur : transport gardé, livreur payé", async () => {
    const before = { buyer: await bal(buyer.id), courier: await bal(courierUser.id), sum: await money() };
    const id = await buy({ delivery: true, courier: true, data: { courierPickedUpAt: new Date() } });
    await handOver(id);
    const paid = (await bal(courierUser.id)) - before.courier;
    assert.ok(paid > 0);
    const r = await decide((await report(id)).id);
    assert.equal(r.plan.pickupProof, "COURIER_PICKUP");
    assert.equal(r.plan.refundCents, 5000);
    assert.equal(await bal(buyer.id), before.buyer - SHIPPING);
    assert.equal((await bal(courierUser.id)) - before.courier, paid, "livreur non repris");
    assert.equal(await money(), before.sum);
  });

  await step("livraison validée par le livreur lui-même : même règle", async () => {
    const id = await buy({ delivery: true, courier: true });
    await prisma.deliveryEvent.create({ data: { orderId: id, status: "AWAITING_CONFIRM", actorUserId: courierUser.id } });
    await handOver(id);
    const r = await decide((await report(id)).id);
    assert.equal(r.plan.pickupProof, "COURIER_DELIVERY");
    assert.equal(r.plan.shippingRefundCents, 0);
  });

  await step("statut « en livraison » posé par la boutique ≠ preuve : tout est remboursé, livreur repris", async () => {
    const before = { buyer: await bal(buyer.id), seller: await bal(main.seller.id), courier: await bal(courierUser.id), treasury: await treasury("USD") };
    const id = await buy({ delivery: true, courier: true });
    await prisma.deliveryEvent.create({ data: { orderId: id, status: "OUT_FOR_DELIVERY", actorUserId: main.seller.id } });
    await handOver(id);
    assert.ok((await bal(courierUser.id)) > before.courier, "livreur payé à la remise");
    const r = await decide((await report(id)).id);
    assert.equal(r.plan.pickupProof, null);
    assert.equal(r.plan.refundCents, 5000 + SHIPPING);
    assert.equal(await bal(buyer.id), before.buyer);
    assert.equal(await bal(main.seller.id), before.seller);
    assert.equal(await bal(courierUser.id), before.courier);
    assert.equal(await treasury("USD"), before.treasury);
    const fee = await prisma.platformFee.findUniqueOrThrow({ where: { orderId_kind: { orderId: id, kind: "SHIPPING" } } });
    assert.ok(fee.reversedAt, "commission transport annulée");
  });

  await step("aucun livreur : transport rendu, et plus jamais versé à un livreur ajouté après", async () => {
    const before = { buyer: await bal(buyer.id), courier: await bal(courierUser.id) };
    const id = await buy({ delivery: true });
    await handOver(id);
    assert.equal((await order(id)).shippingFeePending, true);
    await decide((await report(id)).id);
    assert.equal(await bal(buyer.id), before.buyer);
    assert.equal((await order(id)).shippingFeePending, false);
    await prisma.order.update({ where: { id }, data: { courierId: courier.id } });
    await tx((t) => checkout.releaseShippingToCourier(t, id));
    assert.equal(await bal(courierUser.id), before.courier);
  });

  await step("livreur payé sans course et argent déjà dépensé : Kuetu Shop absorbe, aucun solde négatif", async () => {
    const start = await bal(courierUser.id);
    if (start) await drain(courierUser.id, start);
    const before = { buyer: await bal(buyer.id), treasury: await treasury("USD") };
    const id = await buy({ delivery: true, courier: true });
    await handOver(id);
    const net = await bal(courierUser.id);
    await drain(courierUser.id, net - 20);
    const sum = await money();
    await decide((await report(id)).id);
    assert.equal(await bal(buyer.id), before.buyer);
    assert.equal(await bal(courierUser.id), 0, "repris dans la limite du disponible");
    assert.equal(await treasury("USD"), before.treasury - (net - 20), "écart absorbé, tracé");
    assert.equal(await money(), sum, "rien n'apparaît ni ne disparaît");
    const audit = await prisma.paymentAudit.findFirst({ where: { action: "ORDER_REFUND_ABSORBED", detail: { path: ["orderId"], equals: id } } });
    assert.ok(audit);
    await noNegative();
  });

  // ─── ShipCash et créateur ──────────────────────────────────────────
  await step("promo + créateur : ShopCash et commission créateur repris, montants exacts", async () => {
    const p = await mkProduct(main.shop.id, "USD", 1000);
    const before = { buyer: await bal(buyer.id), seller: await bal(main.seller.id), creator: await bal(creator.id), treasury: await treasury("USD") };
    const id = await buy({ productId: p.id, data: { attributedCreatorId: creator.id, compareAtCents: 8000, promoPercent: 38 } });
    await handOver(id);
    assert.equal(await bal(creator.id), before.creator + 500);
    const r = await decide((await report(id)).id);
    assert.ok(r.plan.shipCashCents > 0, "ShopCash versé");
    assert.equal(await bal(buyer.id), before.buyer);
    assert.equal(await bal(main.seller.id), before.seller);
    assert.equal(await bal(creator.id), before.creator);
    assert.equal(await treasury("USD"), before.treasury);
    assert.equal(await prisma.shipPointLedger.count({ where: { orderId: id, reason: "SHIPCASH_CLAWBACK" } }), 1);
  });

  // ─── Refus ─────────────────────────────────────────────────────────
  await step("refus : avant la remise, montant changé, support = acheteur, déjà décidé", async () => {
    const id = await buy();
    const issue = await report(id);
    await expectCode(decide(issue.id), "NOT_HANDED_OVER");
    await handOver(id);
    const before = await money();
    await expectCode(decide(issue.id, { expectedRefundCents: 4999 }), "AMOUNT_CHANGED");
    await expectCode(decide(issue.id, { supportUserId: buyer.id }), "CONFLICT_OF_INTEREST");
    assert.equal(await prisma.orderRefund.count({ where: { orderId: id } }), 0);
    assert.equal(await money(), before);
    await decide(issue.id, { expectedRefundCents: 5000 });
    await expectCode(decide(issue.id), "ALREADY_DECIDED");
    assert.equal(await refundTxns(id), 1);
  });

  await step("signalement refusé par la boutique : le support peut quand même rembourser", async () => {
    const id = await buy();
    await handOver(id);
    const r = await decide((await report(id, "REJECTED")).id);
    assert.equal(r.status, "refunded");
  });

  await step("deux décisions et deux exécutions en même temps → un seul remboursement", async () => {
    const id = await buy();
    await handOver(id);
    const before = await bal(buyer.id);
    const [a, b] = [await report(id), await report(id)];
    const settled = await Promise.allSettled([decide(a.id), decide(b.id), decide(a.id)]);
    assert.equal(settled.filter((s) => s.status === "fulfilled").length, 1);
    assert.equal(await bal(buyer.id), before + 5000);
    const refundId = (await order(id)).supportRefund!.id;
    const again = await Promise.all([1, 2].map(() => tx((t) => refunds.settleOrderRefund(t, { refundId }))));
    assert.ok(again.every((r) => r.status === "noop"));
    assert.equal(await bal(buyer.id), before + 5000);
    assert.equal(await refundTxns(id), 1);
    assert.equal(await prisma.orderIssue.count({ where: { orderId: id, status: { not: "RESOLVED" } } }), 0, "tous les signalements clos");
  });

  await step("commande remboursée remise en route : le vendeur n'est pas payé une seconde fois", async () => {
    const id = await buy();
    await tx((t) => checkout.cancelOrder(t, buyer.id, id));
    const before = { seller: await bal(main.seller.id), sum: await money() };
    await prisma.order.update({ where: { id }, data: { status: "READY_FOR_PICKUP" } });
    await assert.rejects(handOver(id), /déjà remboursée/);
    assert.equal(await bal(main.seller.id), before.seller);
    assert.equal(await money(), before.sum);
  });

  // ─── Vendeur sans argent ───────────────────────────────────────────
  await step("vendeur à court : attente, retraits bloqués, suspension une fois, puis remboursement et réactivation", async () => {
    const { seller, shop } = await mkShop();
    const p = await mkProduct(shop.id);
    const id = await buy({ productId: p.id });
    await handOver(id);
    const net = await bal(seller.id);
    await drain(seller.id, net - 1);
    const before = { buyer: await bal(buyer.id), sum: await money() };
    const r = await decide((await report(id)).id);
    assert.equal(r.status, "waiting");
    assert.deepEqual(r.notices.map((n) => `${n.kind}:${n.to}`), ["pending:buyer", "due:seller"]);
    assert.equal(await bal(buyer.id), before.buyer, "rien versé");
    assert.equal(await bal(seller.id), 1, "rien repris en partie");
    assert.equal(await money(), before.sum);
    assert.notEqual((await order(id)).status, "REFUNDED");
    assert.match((await refundDue.refundDueBlockMessage(prisma, seller.id)) ?? "", /Remboursement client en attente/);
    const due = await refundDue.loadRefundDue(prisma, seller.id);
    assert.deepEqual(due.amounts, [{ currency: "USD", cents: net }]);

    const payments = async (userId: string) =>
      (await getDeletionTodos(userId)).find((todo) => todo.code === "payments")?.count ?? 0;
    assert.equal(await payments(seller.id), 1, "suppression du compte vendeur bloquée");

    const wait = await runRefundDueJob({ shopIds: [shop.id] });
    assert.equal(wait.orders.waiting, 1);
    assert.equal((await prisma.shop.findUniqueOrThrow({ where: { id: shop.id } })).isActive, true);

    await prisma.orderRefund.update({ where: { orderId: id }, data: { dueDeadline: new Date(Date.now() - 60_000) } });
    const first = await runRefundDueJob({ shopIds: [shop.id] });
    assert.equal(first.orders.suspended, 1);
    const closed = await prisma.shop.findUniqueOrThrow({ where: { id: shop.id } });
    assert.equal(closed.isActive, false);
    assert.equal(closed.suspendedReason, refundDue.REFUND_OVERDUE_REASON);
    assert.equal((await prisma.shop.findUniqueOrThrow({ where: { id: main.shop.id } })).isActive, true, "autre vendeur intact");
    const second = await runRefundDueJob({ shopIds: [shop.id] });
    assert.deepEqual([second.orders.suspended, second.orders.waiting], [0, 1]);

    await credit(seller.id, net - 1);
    const paid = await Promise.all([runRefundDueJob({ shopIds: [shop.id] }), runRefundDueJob({ shopIds: [shop.id] })]);
    assert.equal(paid.reduce((n, s) => n + s.orders.refunded, 0), 1, "une seule exécution");
    assert.equal(await bal(buyer.id), before.buyer + 5000);
    assert.equal(await bal(seller.id), 0);
    const open = await prisma.shop.findUniqueOrThrow({ where: { id: shop.id } });
    assert.equal(open.isActive, true, "boutique réactivée");
    assert.equal(await refundDue.refundDueBlockMessage(prisma, seller.id), null);
    assert.equal(await payments(seller.id), 0);
    const kinds = await prisma.notificationJob.findMany({
      where: { dedupeKey: { startsWith: `order-refund:${(await order(id)).supportRefund!.id}:` } },
      select: { dedupeKey: true },
    });
    for (const kind of ["suspended", "overdue", "done", "reclaimed", "reactivated"]) {
      assert.equal(kinds.filter((k) => k.dedupeKey?.includes(`:${kind}:`)).length, 1, `notification ${kind}`);
    }
  });

  await step("panne pendant le remboursement : tout est annulé, puis rejouable", async () => {
    const id = await buy();
    await handOver(id);
    const issue = await report(id);
    const before = { buyer: await bal(buyer.id), seller: await bal(main.seller.id), treasury: await treasury("USD") };
    await assert.rejects(
      tx(async (t) => {
        await refunds.decideOrderRefund(t, { issueId: issue.id, supportUserId: support.id, note: "panne" });
        throw new Error("panne simulée");
      }),
      /panne simulée/,
    );
    assert.deepEqual({ buyer: await bal(buyer.id), seller: await bal(main.seller.id), treasury: await treasury("USD") }, before);
    assert.equal(await prisma.orderRefund.count({ where: { orderId: id } }), 0);
    assert.equal((await decide(issue.id)).status, "refunded");
  });

  await step("aucun solde négatif sur tout le parcours", noNegative);

  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} scénarios OK`);
  await prisma.$disconnect();
  if (failed.length) process.exit(1);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
