/**
 * ShipPro — test d'intégration du débit, sur une base de TEST.
 *
 * Reproduit l'erreur de production « Solde du pot insuffisant » (argent dans
 * Recharges, pot Ventes vide), puis vérifie : solde suffisant / insuffisant /
 * exact, devise de la boutique, achats simultanés, requête répétée (clé
 * d'idempotence), annulation sur erreur, plusieurs boutiques et propriétaires,
 * et la cohérence du journal après chaque opération.
 *
 * Refuse de tourner si le nom de la base ne contient pas « test » ou ne
 * finit pas par « _check ».
 *
 *   DATABASE_URL=<base de test> node --import tsx scripts/test-shippro.ts
 */
import assert from "node:assert/strict";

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

type Coded = { code?: string; status?: number; message?: string; details?: Record<string, unknown> };

async function main() {
  const { prisma } = await import("../src/lib/prisma");
  const pro = await import("../src/lib/shippro");
  const buckets = await import("../src/lib/wallet-buckets");
  const { walletCents } = await import("../src/lib/money");

  const tag = `spt-${Date.now().toString(36)}`;
  const NOW = new Date("2026-12-18T10:00:00.000Z");
  const DAY = 86_400_000;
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

  // ─── Données de test ───────────────────────────────────────────────
  type Pots = { buyer?: number; vendor?: number; courier?: number; legacy?: number };
  let seq = 0;
  let phoneSeq = Math.floor(Math.random() * 9_000_000);
  const org = await prisma.organization.create({ data: { name: tag, slug: tag } });

  /** Vendeur + portefeuille ; le dépôt initial est écrit au journal. */
  async function mkUser(role: string, usd: Pots = {}, cdf: Pots = {}) {
    seq += 1;
    phoneSeq += 1;
    const user = await prisma.user.create({
      data: {
        name: `${tag} ${role}`,
        email: `${tag}-${seq}-${role}@test.local`,
        emailVerified: true,
        phone: `+24398${String(phoneSeq).padStart(7, "0")}`,
      },
    });
    const total = (p: Pots) => p.legacy ?? (p.buyer ?? 0) + (p.vendor ?? 0) + (p.courier ?? 0);
    const usdTotal = total(usd);
    const cdfTotal = total(cdf);
    const wallet = await prisma.wallet.create({
      data: {
        userId: user.id,
        currency: "USD",
        balanceCents: usdTotal,
        usdCents: usdTotal,
        buyerUsdCents: usd.legacy !== undefined ? 0 : (usd.buyer ?? 0),
        vendorUsdCents: usd.legacy !== undefined ? 0 : (usd.vendor ?? 0),
        courierUsdCents: usd.legacy !== undefined ? 0 : (usd.courier ?? 0),
        cdfCents: cdfTotal,
        buyerCdfCents: cdf.legacy !== undefined ? 0 : (cdf.buyer ?? 0),
        vendorCdfCents: cdf.legacy !== undefined ? 0 : (cdf.vendor ?? 0),
        courierCdfCents: cdf.legacy !== undefined ? 0 : (cdf.courier ?? 0),
      },
    });
    for (const [currency, cents] of [["USD", usdTotal], ["CDF", cdfTotal]] as const) {
      if (cents > 0) {
        await prisma.walletTransaction.create({
          data: {
            walletId: wallet.id,
            type: "DEPOSIT",
            amountCents: cents,
            currency,
            balanceAfterCents: cents,
            provider: "INTERNAL",
            status: "SUCCESS",
            reference: `${tag}-seed`,
          },
        });
      }
    }
    return user;
  }
  async function mkShop(ownerUserId: string, opts: { currency?: string; proUntil?: Date | null } = {}) {
    seq += 1;
    return prisma.shop.create({
      data: {
        organizationId: org.id,
        name: `${tag} shop ${seq}`,
        slug: `${tag}-shop-${seq}`,
        ownerUserId,
        currency: opts.currency ?? "USD",
        proUntil: opts.proUntil ?? null,
      },
    });
  }
  const wallet = (userId: string) => prisma.wallet.findUniqueOrThrow({ where: { userId } });
  const proTxs = async (userId: string) =>
    prisma.walletTransaction.findMany({
      where: { wallet: { userId }, reference: { startsWith: "PRO-" } },
      orderBy: { createdAt: "asc" },
    });
  const proUntil = async (shopId: string) =>
    (await prisma.shop.findUniqueOrThrow({ where: { id: shopId } })).proUntil?.getTime() ?? null;

  /**
   * Journal cohérent : solde = somme des écritures, pots = solde, aucun pot
   * négatif, dernière écriture = solde, pots débités = montant ShipPro.
   */
  async function ledgerOk(userId: string) {
    const w = await wallet(userId);
    for (const currency of ["USD", "CDF"] as const) {
      const total = walletCents(w, currency);
      const rows = await prisma.walletTransaction.findMany({
        where: { walletId: w.id, currency, status: "SUCCESS" },
        orderBy: { createdAt: "asc" },
      });
      const sum = rows.reduce((acc, r) => acc + r.amountCents, 0);
      assert.equal(sum, total, `${currency} : journal ${sum} ≠ solde ${total}`);
      assert.ok(total >= 0, `${currency} : solde négatif`);
      const pots = buckets.materializedBuckets(w, currency);
      for (const [name, cents] of Object.entries(pots)) {
        assert.ok(cents >= 0, `${currency} : pot ${name} négatif`);
      }
      assert.equal(pots.BUYER + pots.VENDOR + pots.COURIER, total, `${currency} : pots ≠ solde`);
      if (rows.length) {
        assert.equal(rows[rows.length - 1].balanceAfterCents, total, `${currency} : balanceAfter ≠ solde`);
      }
      for (const r of rows.filter((row) => row.reference?.startsWith("PRO-"))) {
        const taken = (r.metadata as { buckets?: Record<string, number> } | null)?.buckets ?? {};
        const takenSum = Object.values(taken).reduce((a, b) => a + b, 0);
        assert.equal(takenSum, -r.amountCents, "pots débités ≠ montant ShipPro");
      }
    }
  }
  async function expectRefusal(promise: Promise<unknown>, code: string) {
    try {
      await promise;
    } catch (error) {
      assert.ok(error instanceof pro.ShipProError, `refus métier attendu, reçu : ${(error as Error)?.message}`);
      assert.equal((error as Coded).code, code);
      return error as Coded;
    }
    assert.fail(`refus ${code} attendu`);
  }
  const buy = (shopId: string, actorUserId: string, idempotencyKey?: string) =>
    pro.purchaseShipPro({ shopId, actorUserId, idempotencyKey, now: NOW });

  console.log(`ShipPro — base ${dbName}, tag ${tag}`);

  // ─── 0. Cause de l'erreur de production ────────────────────────────
  await step("cause : argent dans Recharges, Ventes vide → l'ancien débit du seul pot Ventes échouait", async () => {
    const seller = await mkUser("prod-case", { buyer: 1500 });
    const shop = await mkShop(seller.id);
    const w = await wallet(seller.id);
    assert.ok(walletCents(w, "USD") >= 1000, "le total passait le contrôle");
    // ce que faisait la route en production
    assert.throws(
      () => buckets.applyBucketDelta(w, "USD", -1000, "VENDOR"),
      /Solde du pot insuffisant/,
    );
    const r = await buy(shop.id, seller.id);
    assert.equal(r.priceCents, 1000);
    assert.equal(r.currency, "USD");
    const after = await wallet(seller.id);
    assert.equal(after.usdCents, 500);
    assert.equal(after.buyerUsdCents, 500, "pris dans Recharges");
    assert.equal(await proUntil(shop.id), NOW.getTime() + 30 * DAY);
    await ledgerOk(seller.id);
  });

  await step("ancien portefeuille sans pots renseignés (solde seul) → débité", async () => {
    const seller = await mkUser("legacy", { legacy: 1200 });
    const shop = await mkShop(seller.id);
    await buy(shop.id, seller.id);
    assert.equal((await wallet(seller.id)).usdCents, 200);
    await ledgerOk(seller.id);
  });

  // ─── 1. Solde suffisant ────────────────────────────────────────────
  await step("1. solde suffisant → Ventes d'abord, puis Recharges, puis Livraisons", async () => {
    const seller = await mkUser("mixed", { vendor: 400, buyer: 300, courier: 500 });
    const shop = await mkShop(seller.id);
    const r = await buy(shop.id, seller.id);
    const w = await wallet(seller.id);
    assert.equal(w.vendorUsdCents, 0);
    assert.equal(w.buyerUsdCents, 0);
    assert.equal(w.courierUsdCents, 200);
    assert.equal(w.usdCents, 200);
    const [row] = await proTxs(seller.id);
    assert.equal(row.id, r.transactionId);
    assert.equal(row.amountCents, -1000);
    assert.equal(row.type, "PLATFORM_FEE");
    assert.deepEqual((row.metadata as { buckets: unknown }).buckets, { VENDOR: 400, BUYER: 300, COURIER: 300 });
    await ledgerOk(seller.id);
  });

  // ─── 2. Solde insuffisant ──────────────────────────────────────────
  await step("2. solde insuffisant → refus 400 lisible, rien n'est écrit", async () => {
    const seller = await mkUser("poor", { vendor: 600, buyer: 399 });
    const shop = await mkShop(seller.id);
    const before = await wallet(seller.id);
    const err = await expectRefusal(buy(shop.id, seller.id), "INSUFFICIENT_BALANCE");
    assert.equal(err.status, 400);
    assert.deepEqual(err.details, { priceCents: 1000, currency: "USD", availableCents: 999 });
    assert.match(err.message ?? "", /il faut 10,00 \$US.*en contient 9,99 \$US/);
    const after = await wallet(seller.id);
    assert.equal(after.usdCents, before.usdCents);
    assert.equal(after.vendorUsdCents, before.vendorUsdCents);
    assert.equal(after.buyerUsdCents, before.buyerUsdCents);
    assert.equal((await proTxs(seller.id)).length, 0);
    assert.equal(await proUntil(shop.id), null);
    await ledgerOk(seller.id);
  });

  // ─── 3. Solde exactement égal ──────────────────────────────────────
  await step("3. solde exactement égal → accepté, tout à zéro, jamais négatif", async () => {
    const seller = await mkUser("exact", { vendor: 250, buyer: 750 });
    const shop = await mkShop(seller.id);
    await buy(shop.id, seller.id);
    const w = await wallet(seller.id);
    assert.equal(w.usdCents, 0);
    assert.equal(w.balanceCents, 0);
    assert.equal(w.vendorUsdCents + w.buyerUsdCents + w.courierUsdCents, 0);
    await expectRefusal(buy(shop.id, seller.id), "INSUFFICIENT_BALANCE");
    assert.equal((await wallet(seller.id)).usdCents, 0);
    await ledgerOk(seller.id);
  });

  await step("devise de la boutique : 10 $US = 24 000 CDF, pot USD intact ; USD seul ne paie pas une boutique CDF", async () => {
    const seller = await mkUser("cdf", { vendor: 10_000 }, { buyer: 3_000_000 });
    const shop = await mkShop(seller.id, { currency: "CDF" });
    const r = await buy(shop.id, seller.id);
    assert.equal(r.currency, "CDF");
    assert.equal(r.priceCents, 2_400_000);
    const w = await wallet(seller.id);
    assert.equal(w.cdfCents, 600_000);
    assert.equal(w.usdCents, 10_000, "dollars non touchés");
    await ledgerOk(seller.id);
    const usdOnly = await mkUser("usd-only", { vendor: 100_000 });
    const cdfShop = await mkShop(usdOnly.id, { currency: "CDF" });
    const err = await expectRefusal(buy(cdfShop.id, usdOnly.id), "INSUFFICIENT_BALANCE");
    assert.match(err.message ?? "", /10 \$US en CDF/);
    await ledgerOk(usdOnly.id);
  });

  // ─── 4. Opérations simultanées ─────────────────────────────────────
  await step("4a. deux achats simultanés, assez pour deux → deux débits, +60 jours (pas +30)", async () => {
    const seller = await mkUser("race2", { vendor: 2000 });
    const shop = await mkShop(seller.id);
    const settled = await Promise.allSettled([buy(shop.id, seller.id), buy(shop.id, seller.id)]);
    assert.deepEqual(settled.map((s) => s.status), ["fulfilled", "fulfilled"]);
    assert.equal((await wallet(seller.id)).usdCents, 0);
    assert.equal((await proTxs(seller.id)).length, 2);
    assert.equal(await proUntil(shop.id), NOW.getTime() + 60 * DAY);
    await ledgerOk(seller.id);
  });

  await step("4b. deux achats simultanés, assez pour un seul → un accepté, un refusé, solde jamais négatif", async () => {
    const seller = await mkUser("race1", { vendor: 1500 });
    const shop = await mkShop(seller.id);
    const settled = await Promise.allSettled([buy(shop.id, seller.id), buy(shop.id, seller.id)]);
    const ok = settled.filter((s) => s.status === "fulfilled");
    const ko = settled.filter((s): s is PromiseRejectedResult => s.status === "rejected");
    assert.equal(ok.length, 1);
    assert.equal(ko.length, 1);
    assert.equal((ko[0].reason as Coded).code, "INSUFFICIENT_BALANCE");
    assert.equal((await wallet(seller.id)).usdCents, 500);
    assert.equal(await proUntil(shop.id), NOW.getTime() + 30 * DAY);
    await ledgerOk(seller.id);
  });

  // ─── 5. Répétition d'une même requête ──────────────────────────────
  await step("5a. même clé rejouée → un seul débit, même réponse", async () => {
    const seller = await mkUser("idem", { vendor: 5000 });
    const shop = await mkShop(seller.id);
    const key = `${tag}-idem-1`;
    const first = await buy(shop.id, seller.id, key);
    const again = await buy(shop.id, seller.id, key);
    assert.equal(again.replayed, true);
    assert.equal(again.transactionId, first.transactionId);
    assert.equal(again.proUntil, first.proUntil);
    assert.equal((await wallet(seller.id)).usdCents, 4000);
    assert.equal((await proTxs(seller.id)).length, 1);
    // nouvelle clé = vraie prolongation
    await buy(shop.id, seller.id, `${tag}-idem-2`);
    assert.equal((await wallet(seller.id)).usdCents, 3000);
    assert.equal(await proUntil(shop.id), NOW.getTime() + 60 * DAY);
    await ledgerOk(seller.id);
  });

  await step("5b. même clé envoyée trois fois en même temps (triple clic) → un seul débit", async () => {
    const seller = await mkUser("idem-race", { vendor: 5000 });
    const shop = await mkShop(seller.id);
    const key = `${tag}-idem-race`;
    const settled = await Promise.allSettled([
      buy(shop.id, seller.id, key),
      buy(shop.id, seller.id, key),
      buy(shop.id, seller.id, key),
    ]);
    for (const s of settled) {
      if (s.status === "rejected") assert.equal((s.reason as Coded).code, "IN_PROGRESS");
    }
    assert.ok(settled.some((s) => s.status === "fulfilled"));
    assert.equal((await wallet(seller.id)).usdCents, 4000);
    assert.equal((await proTxs(seller.id)).length, 1);
    assert.equal(await proUntil(shop.id), NOW.getTime() + 30 * DAY);
    await ledgerOk(seller.id);
  });

  await step("5c. clé réutilisée pour une autre boutique → 409 ; clé invalide → 400 ; rien débité", async () => {
    const seller = await mkUser("idem-reuse", { vendor: 5000 });
    const a = await mkShop(seller.id);
    const b = await mkShop(seller.id);
    const key = `${tag}-idem-reuse`;
    await buy(a.id, seller.id, key);
    const reused = await expectRefusal(buy(b.id, seller.id, key), "IDEMPOTENCY_KEY_REUSED");
    assert.equal(reused.status, 409);
    const bad = await expectRefusal(buy(b.id, seller.id, "x"), "IDEMPOTENCY_KEY_INVALID");
    assert.equal(bad.status, 400);
    assert.equal((await wallet(seller.id)).usdCents, 4000);
    assert.equal(await proUntil(b.id), null);
    await ledgerOk(seller.id);
  });

  // ─── 6. Annulation ─────────────────────────────────────────────────
  await step("6a. refus pour solde → la clé reste libre : après recharge, même clé = un débit", async () => {
    const seller = await mkUser("retry", { vendor: 500 });
    const shop = await mkShop(seller.id);
    const key = `${tag}-retry`;
    await expectRefusal(buy(shop.id, seller.id, key), "INSUFFICIENT_BALANCE");
    const w = await wallet(seller.id);
    await prisma.$transaction([
      prisma.wallet.update({
        where: { id: w.id },
        data: { usdCents: 1500, balanceCents: 1500, vendorUsdCents: 1500 },
      }),
      prisma.walletTransaction.create({
        data: {
          walletId: w.id,
          type: "DEPOSIT",
          amountCents: 1000,
          currency: "USD",
          balanceAfterCents: 1500,
          provider: "INTERNAL",
          status: "SUCCESS",
          reference: `${tag}-topup`,
        },
      }),
    ]);
    await buy(shop.id, seller.id, key);
    await buy(shop.id, seller.id, key);
    assert.equal((await wallet(seller.id)).usdCents, 500);
    assert.equal((await proTxs(seller.id)).length, 1);
    await ledgerOk(seller.id);
  });

  await step("6b. erreur technique après le débit → transaction annulée, rien débité, rien prolongé", async () => {
    const seller = await mkUser("crash", { vendor: 2000 });
    const shop = await mkShop(seller.id);
    // même base, mais la mise à jour de la boutique échoue au milieu
    const pass = (obj: object, key: PropertyKey) => {
      const value = Reflect.get(obj, key);
      return typeof value === "function" ? value.bind(obj) : value;
    };
    const failing = new Proxy(prisma, {
      get(target, prop) {
        if (prop !== "$transaction") return pass(target, prop);
        return (fn: (tx: unknown) => Promise<unknown>) =>
          target.$transaction((tx) =>
            fn(
              new Proxy(tx, {
                get(t, p) {
                  if (p !== "shop") return pass(t, p);
                  const real = Reflect.get(t, p) as object;
                  return new Proxy(real, {
                    get(s, q) {
                      if (q === "update") return () => Promise.reject(new Error("panne simulée"));
                      return pass(s, q);
                    },
                  });
                },
              }),
            ),
          );
      },
    });
    await assert.rejects(
      pro.purchaseShipPro({ shopId: shop.id, actorUserId: seller.id, now: NOW }, failing as typeof prisma),
      /panne simulée/,
    );
    assert.equal((await wallet(seller.id)).usdCents, 2000);
    assert.equal((await wallet(seller.id)).vendorUsdCents, 2000);
    assert.equal((await proTxs(seller.id)).length, 0);
    assert.equal(await proUntil(shop.id), null);
    await ledgerOk(seller.id);
  });

  // ─── 7. Plusieurs boutiques et propriétaires ───────────────────────
  await step("7. plusieurs boutiques / propriétaires : seul le propriétaire de la boutique est débité", async () => {
    const ownerA = await mkUser("owner-a", { vendor: 3000 });
    const ownerB = await mkUser("owner-b", { vendor: 3000 });
    const manager = await mkUser("manager", { vendor: 3000 });
    const a1 = await mkShop(ownerA.id);
    const a2 = await mkShop(ownerA.id, { proUntil: new Date(NOW.getTime() + 5 * DAY) });
    const b1 = await mkShop(ownerB.id);
    // le gérant achète pour une boutique de A : c'est A qui paie
    await buy(a2.id, manager.id);
    await Promise.all([buy(a1.id, ownerA.id), buy(b1.id, ownerB.id)]);
    assert.equal((await wallet(ownerA.id)).usdCents, 1000);
    assert.equal((await wallet(ownerB.id)).usdCents, 2000);
    assert.equal((await wallet(manager.id)).usdCents, 3000, "le gérant n'est pas débité");
    assert.equal(await proUntil(a2.id), NOW.getTime() + 35 * DAY, "prolongé depuis la fin actuelle");
    assert.equal(await proUntil(a1.id), NOW.getTime() + 30 * DAY);
    assert.equal(await proUntil(b1.id), NOW.getTime() + 30 * DAY);
    // refus vu par le gérant : pas le solde du propriétaire
    const poorOwner = await mkUser("owner-poor", { vendor: 100 });
    const p1 = await mkShop(poorOwner.id);
    const err = await expectRefusal(buy(p1.id, manager.id), "INSUFFICIENT_BALANCE");
    assert.equal(err.details?.availableCents, undefined, "solde du propriétaire non exposé");
    assert.match(err.message ?? "", /portefeuille du propriétaire/);
    for (const u of [ownerA, ownerB, manager, poorOwner]) await ledgerOk(u.id);
  });

  // ─── 8. Garde-fou de solde négatif ─────────────────────────────────
  await step("8. pots stockés incohérents (pots > solde) → jamais de solde négatif", async () => {
    const odd = { usdCents: 500, balanceCents: 500, vendorUsdCents: 2000, buyerUsdCents: 0, courierUsdCents: 0 };
    assert.throws(() => buckets.drainBucketsData(odd, "USD", 1000, ["VENDOR"]), /Solde insuffisant/);
    const data = buckets.drainBucketsData(odd, "USD", 500, ["VENDOR"]);
    assert.equal(data.usdCents, 0);
    assert.ok(Object.values(data).every((v) => v >= 0));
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
