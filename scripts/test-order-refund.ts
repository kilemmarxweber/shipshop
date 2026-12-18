/**
 * Remboursement d'une commande classique — test d'intégration, base de TEST.
 *
 * Règle : une fois la réception confirmée (QR remis, vendeur payé), plus
 * aucune annulation ni aucun remboursement par l'app, ni par l'acheteur, ni
 * par le vendeur. Avant, `escrowReleasedAt` débloquait le remboursement :
 * l'acheteur gardait l'article, était remboursé, le stock remontait et la
 * reprise sur le vendeur échouait en « Solde du pot insuffisant » ou prenait
 * un montant recalculé faux.
 * Avant la remise, l'annulation reste possible et rien ne change.
 *
 *   DATABASE_URL=<base de test> node --import tsx scripts/test-order-refund.ts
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

async function main() {
  const { prisma } = await import("../src/lib/prisma");
  const checkout = await import("../src/lib/checkout");
  const { walletCents } = await import("../src/lib/money");

  const tag = `ort-${Date.now().toString(36)}`;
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
  const tx = <T,>(fn: (t: Prisma.TransactionClient) => Promise<T>) =>
    prisma.$transaction(fn, { timeout: 30_000, maxWait: 15_000 });

  // ─── Données ───────────────────────────────────────────────────────
  let phoneSeq = Math.floor(Math.random() * 9_000_000);
  const mkUser = async (role: string, cents: number) => {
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
    return user;
  };
  const seller = await mkUser("seller", 0);
  const buyer = await mkUser("buyer", 100_000);
  const org = await prisma.organization.create({ data: { name: tag, slug: tag } });
  await prisma.member.create({ data: { userId: seller.id, organizationId: org.id, role: "owner" } });
  const shop = await prisma.shop.create({
    data: { organizationId: org.id, name: `${tag} shop`, slug: `${tag}-shop`, ownerUserId: seller.id },
  });
  const product = await prisma.product.create({
    data: { shopId: shop.id, title: `${tag} sac`, priceCents: 5000, currency: "USD", category: "mode", quantity: 10, status: "ACTIVE" },
  });

  const usd = async (userId: string) => walletCents(await prisma.wallet.findUniqueOrThrow({ where: { userId } }), "USD");
  const stock = async () => (await prisma.product.findUniqueOrThrow({ where: { id: product.id } })).quantity;
  const order = (id: string) => prisma.order.findUniqueOrThrow({ where: { id } });
  const buy = () =>
    tx((t) =>
      checkout.purchaseProduct(t, buyer.id, product.id, { fulfillmentType: "PICKUP", contactPhone: "+243810000009" }),
    );
  /** Remise : QR scanné, réception confirmée, vendeur payé (comme confirm-receipt). */
  const handOver = (orderId: string) =>
    tx(async (t) => {
      await t.pickupReceipt.update({ where: { orderId }, data: { scannedAt: new Date(), redeemedAt: new Date() } });
      await t.order.update({ where: { id: orderId }, data: { status: "PICKED_UP" } });
      await checkout.releaseEscrowToSeller(t, orderId);
    });
  /** Instantané de tout ce qu'un remboursement fautif modifierait. */
  const snapshot = async (orderId: string) => {
    const o = await order(orderId);
    return {
      buyer: await usd(buyer.id),
      seller: await usd(seller.id),
      stock: await stock(),
      status: o.status,
      fee: (await prisma.platformFee.findUnique({ where: { orderId_kind: { orderId, kind: "SALE" } } }))?.reversedAt ?? null,
      refunds: await prisma.walletTransaction.count({ where: { reference: `REF-${orderId.slice(0, 8)}` } }),
    };
  };
  const SETTLED = /Remise confirmée/;

  console.log(`Remboursements — base ${dbName}, tag ${tag}`);

  // ─── Avant la remise : inchangé ────────────────────────────────────
  await step("avant la remise : l'acheteur annule → remboursé, stock remis", async () => {
    const before = { buyer: await usd(buyer.id), stock: await stock() };
    const r = await buy();
    assert.equal(await usd(buyer.id), before.buyer - 5000);
    await tx((t) => checkout.cancelOrder(t, buyer.id, r.order.id));
    assert.equal(await usd(buyer.id), before.buyer);
    assert.equal(await stock(), before.stock);
    assert.equal((await order(r.order.id)).status, "CANCELLED");
  });

  await step("avant la remise : le vendeur annule → client remboursé", async () => {
    const before = await usd(buyer.id);
    const r = await buy();
    await tx((t) => checkout.cancelOrderByVendor(t, seller.id, r.order.id, "LOGISTICS"));
    assert.equal(await usd(buyer.id), before);
    assert.equal((await order(r.order.id)).status, "CANCELLED");
  });

  // ─── Après la remise : fermé ───────────────────────────────────────
  const settled = await buy();
  await handOver(settled.order.id);
  const paid = await usd(seller.id);

  await step("remise : le vendeur est payé (net crédité, commande retirée)", async () => {
    assert.ok(paid > 0 && paid < 5000, `net vendeur ${paid}`);
    assert.ok((await order(settled.order.id)).escrowReleasedAt);
  });

  await step("après la remise : l'acheteur ne peut plus annuler (avant : remboursé en gardant l'article)", async () => {
    const before = await snapshot(settled.order.id);
    await assert.rejects(tx((t) => checkout.cancelOrder(t, buyer.id, settled.order.id)), SETTLED);
    assert.deepEqual(await snapshot(settled.order.id), before);
  });

  await step("après la remise : « colis non livré » refusé", async () => {
    const before = await snapshot(settled.order.id);
    await assert.rejects(tx((t) => checkout.refundUndeliveredOrder(t, buyer.id, settled.order.id)), SETTLED);
    assert.deepEqual(await snapshot(settled.order.id), before);
  });

  await step("après la remise : annulation vendeur refusée (route : « interdit si déjà livré »)", async () => {
    const before = await snapshot(settled.order.id);
    await assert.rejects(
      tx((t) => checkout.cancelOrderByVendor(t, seller.id, settled.order.id, "DEFECTIVE")),
      SETTLED,
    );
    assert.deepEqual(await snapshot(settled.order.id), before);
  });

  await step("après la remise : vendeur qui a déjà retiré son argent → refus propre, pas d'erreur de pot", async () => {
    // le vendeur vide son pot Ventes (retrait) : avant, l'acheteur tombait sur
    // « Solde du pot insuffisant » (erreur 500)
    const w = await prisma.wallet.findUniqueOrThrow({ where: { userId: seller.id } });
    await prisma.wallet.update({
      where: { id: w.id },
      data: { usdCents: 0, balanceCents: 0, vendorUsdCents: 0, buyerUsdCents: 0, courierUsdCents: 0 },
    });
    try {
      await assert.rejects(tx((t) => checkout.cancelOrder(t, buyer.id, settled.order.id)), SETTLED);
    } finally {
      await prisma.wallet.update({ where: { id: w.id }, data: { usdCents: paid, balanceCents: paid, vendorUsdCents: paid } });
    }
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
