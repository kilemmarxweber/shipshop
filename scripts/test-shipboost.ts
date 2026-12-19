/**
 * ShipBoost v2 — test d'intégration sur une base de TEST (13 scénarios du
 * cahier des charges + réglages versionnés). Crée ses propres données
 * (préfixe sbt-…) et utilise le vrai parcours d'achat (checkout) sans le
 * modifier.
 *
 * Refuse de tourner si le nom de la base ne contient pas « test ».
 *
 *   DATABASE_URL=<base de test> node --import tsx scripts/test-shipboost.ts
 */
import assert from "node:assert/strict";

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

async function main() {
  const { prisma } = await import("../src/lib/prisma");
  const checkout = await import("../src/lib/checkout");
  const { DEFAULT_BOOST_CONFIG, loadBoostConfig, resetBoostConfigCache, saveBoostConfig } =
    await import("../src/lib/boost/config");
  const { loadActiveCampaigns, serveBoosts } = await import("../src/lib/boost/serve");
  const { processTrackEvents } = await import("../src/lib/boost/track");
  const { attributeSheetTime, runBoostJob } = await import("../src/lib/boost/job");
  const { recordSheetTime } = await import("../src/lib/product-sheet");
  const { loadFavoriteInfo } = await import("../src/lib/product-favorites");
  const { viewerHashForInstall, viewerHashForUser, verifyServeToken } = await import(
    "../src/lib/boost/viewer"
  );

  const tag = `sbt-${Date.now().toString(36)}`;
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
  let seed = 7;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 2 ** 32;
  };

  // ─── Données ─────────────────────────────────────────────────────────
  let phoneSeq = Math.floor(Math.random() * 9_000_000);
  const mkUser = async (role: string, cents = 0) => {
    phoneSeq += 1;
    const user = await prisma.user.create({
      data: {
        name: `${tag} ${role}`,
        email: `${tag}-${role}@test.local`,
        emailVerified: true,
        phone: `+24398${String(phoneSeq).padStart(7, "0")}`,
      },
    });
    await prisma.wallet.create({
      data: { userId: user.id, currency: "USD", balanceCents: cents, usdCents: cents, buyerUsdCents: cents },
    });
    return user;
  };
  const seller = await mkUser("seller");
  const seller2 = await mkUser("seller2");
  const buyerN = await mkUser("ngaliema", 100_000);
  const buyerG = await mkUser("gombe", 100_000);
  const buyerX = await mkUser("organic", 100_000);
  const org = await prisma.organization.create({ data: { name: tag, slug: tag } });
  const shop = await prisma.shop.create({
    data: { organizationId: org.id, name: `${tag} chaussures`, slug: `${tag}-a`, ownerUserId: seller.id },
  });
  const shop2 = await prisma.shop.create({
    data: { organizationId: org.id, name: `${tag} sacs`, slug: `${tag}-b`, ownerUserId: seller2.id },
  });
  const fillerShop = await prisma.shop.create({
    data: { organizationId: org.id, name: `${tag} divers`, slug: `${tag}-c` },
  });
  const product = await prisma.product.create({
    data: { shopId: shop.id, title: `${tag} chaussure`, priceCents: 4000, currency: "USD", category: "chaussures", quantity: 20, status: "ACTIVE" },
  });
  const product2 = await prisma.product.create({
    data: { shopId: shop2.id, title: `${tag} sac`, priceCents: 3000, currency: "USD", category: "sacs", quantity: 20, status: "ACTIVE" },
  });
  const fillers = await Promise.all(
    Array.from({ length: 16 }, (_, i) =>
      prisma.product.create({
        data: { shopId: fillerShop.id, title: `${tag} article ${i}`, priceCents: 1000, currency: "USD", category: i % 2 ? "mode" : "maison", quantity: 5, status: "ACTIVE" },
      }),
    ),
  );
  const organic = fillers.map((p) => ({ id: p.id, shopId: p.shopId, category: p.category }));
  const NGALIEMA = { country: "CD", city: "Kinshasa", commune: "Ngaliema" };
  const GOMBE = { country: "CD", city: "Kinshasa", commune: "Gombe" };
  const userIdentity = (u: { id: string }) => ({
    viewer: viewerHashForUser(u.id),
    kind: "user" as const,
    userId: u.id,
    platform: "android" as const,
  });
  const installIdentity = (id: string) => ({
    viewer: viewerHashForInstall(id),
    kind: "install" as const,
    userId: null,
    platform: "ios" as const,
  });
  const HOUR = 3_600_000;
  resetBoostConfigCache();
  const cfg = await loadBoostConfig();

  // Les autres campagnes de la base de test ne doivent pas interférer.
  await prisma.shopBoost.updateMany({
    where: { status: "ACTIVE", NOT: { shopId: { in: [shop.id, shop2.id] } } },
    data: { status: "PAUSED" },
  });

  // ─── 1. Le vendeur booste à Ngaliema ─────────────────────────────────
  let boost = await prisma.shopBoost.create({
    data: {
      shopId: shop.id,
      productId: product.id,
      budgetCents: 2500,
      currency: "USD",
      days: 7,
      targetCountry: "CD",
      targetCity: "Kinshasa",
      targetCommune: "Ngaliema",
      goalImpressions: 10_000,
      startsAt: new Date(Date.now() - HOUR),
      endsAt: new Date(Date.now() + 7 * 24 * HOUR - HOUR),
    },
  });
  await step("1. boost Ngaliema créé et dans le cache des campagnes actives", async () => {
    const active = await loadActiveCampaigns(true);
    const row = active.find((c) => c.id === boost.id);
    assert.ok(row, "campagne absente du cache");
    assert.equal(row.targetCommune, "Ngaliema");
    assert.equal(boost.status, "ACTIVE");
  });

  const serveFor = async (
    identity: ReturnType<typeof userIdentity> | ReturnType<typeof installIdentity>,
    zone: object,
    persist = true,
  ) => {
    const r = await serveBoosts({ identity, zone, organic, category: null, rand, cfg });
    if (persist) await r.persist();
    return r;
  };

  // ─── 2. Un client de Ngaliema voit l'article ─────────────────────────
  let tokenN = "";
  await step("2. client de Ngaliema : article injecté avec jeton signé", async () => {
    const r = await serveFor(userIdentity(buyerN), NGALIEMA);
    const slot = r.inject.find((s) => s.productId === product.id);
    assert.ok(slot, "pas injecté");
    tokenN = slot.token;
    assert.ok(verifyServeToken(slot.token, viewerHashForUser(buyerN.id), { ttlHours: 24 }));
    const b = await prisma.shopBoost.findUniqueOrThrow({ where: { id: boost.id } });
    assert.equal(b.served, 1, "une opportunité");
    assert.equal(b.impressions, 0, "la réponse de l'API n'est pas une impression");
  });

  // ─── 3. Hors zone : rien, sauf secours explicite ────────────────────
  await step("3. client de Gombe : pas servi ; secours seulement si campagne en retard et non stricte", async () => {
    const r = await serveFor(userIdentity(buyerG), GOMBE, false);
    assert.equal(r.inject.some((s) => s.productId === product.id), false, "servi hors zone");
    // Campagne très en retard (40 % du temps, 0 impression) → secours explicite
    await prisma.shopBoost.update({
      where: { id: boost.id },
      data: { startsAt: new Date(Date.now() - 3 * 24 * HOUR), endsAt: new Date(Date.now() + 4 * 24 * HOUR) },
    });
    await loadActiveCampaigns(true);
    const late = await serveFor(userIdentity(buyerG), GOMBE, false);
    assert.equal(late.inject.some((s) => s.productId === product.id), true, "secours attendu");
    await prisma.shopBoost.update({ where: { id: boost.id }, data: { geoStrict: true } });
    await loadActiveCampaigns(true);
    const strict = await serveFor(userIdentity(buyerG), GOMBE, false);
    assert.equal(strict.inject.some((s) => s.productId === product.id), false, "zone stricte ignorée");
    await prisma.shopBoost.update({
      where: { id: boost.id },
      data: { geoStrict: false, startsAt: new Date(Date.now() - HOUR), endsAt: new Date(Date.now() + 7 * 24 * HOUR - HOUR) },
    });
    await loadActiveCampaigns(true);
  });

  // ─── 4–5. Réapparition après 5–10 contenus, plafonds ─────────────────
  await step("4. réapparition après 5 à 10 contenus parcourus (historique en base)", async () => {
    const viewer = installIdentity(`${tag}-scroll-1`);
    const positions: number[] = [];
    for (let page = 0; page < 6; page += 1) {
      const r = await serveFor(viewer, NGALIEMA);
      for (const s of r.inject) {
        if (s.productId !== product.id) continue;
        const v = verifyServeToken(s.token, viewer.viewer, { ttlHours: 24 })!;
        positions.push(v.position);
        if (v.since >= 0) {
          assert.ok(v.since >= cfg.reappearMin, `écart ${v.since} < ${cfg.reappearMin}`);
        }
      }
    }
    assert.ok(positions.length >= 2, `réapparitions : ${positions.length}`);
    const exp = await prisma.boostUserExposure.findUniqueOrThrow({
      where: { boostId_viewer: { boostId: boost.id, viewer: viewer.viewer } },
    });
    assert.equal(exp.served, positions.length);
    assert.ok(exp.nextGap >= cfg.reappearMin && exp.nextGap <= cfg.reappearMax, `nextGap ${exp.nextGap}`);
    assert.equal(exp.lastPosition, positions[positions.length - 1]);
  });

  await step("5. répétitions plafonnées par visiteur et par jour", async () => {
    const viewer = installIdentity(`${tag}-scroll-2`);
    let served = 0;
    for (let page = 0; page < 30; page += 1) {
      const r = await serveFor(viewer, NGALIEMA);
      served += r.inject.filter((s) => s.productId === product.id).length;
    }
    assert.equal(served, cfg.maxServedPerDay, `servi ${served} fois`);
    const exp = await prisma.boostUserExposure.findUniqueOrThrow({
      where: { boostId_viewer: { boostId: boost.id, viewer: viewer.viewer } },
    });
    assert.equal(exp.dayServed, cfg.maxServedPerDay);
  });

  // ─── 6. Deux campagnes concurrentes ──────────────────────────────────
  const boost2 = await prisma.shopBoost.create({
    data: {
      shopId: shop2.id, productId: product2.id, budgetCents: 2500, currency: "USD", days: 7,
      targetCountry: "CD", targetCity: "Kinshasa", targetCommune: "Ngaliema", goalImpressions: 10_000,
      startsAt: new Date(Date.now() - HOUR), endsAt: new Date(Date.now() + 7 * 24 * HOUR - HOUR),
    },
  });
  await step("6. deux campagnes concurrentes : distribution équitable, aucune ne monopolise", async () => {
    await loadActiveCampaigns(true);
    const tight = { ...cfg, maxPerPage: 1 };
    const count = { a: 0, b: 0 };
    for (let v = 0; v < 240; v += 1) {
      const r = await serveBoosts({
        identity: installIdentity(`${tag}-fair-${v}`), zone: NGALIEMA, organic, category: null, rand, cfg: tight,
      });
      for (const s of r.inject) {
        if (s.boostId === boost.id) count.a += 1;
        if (s.boostId === boost2.id) count.b += 1;
      }
    }
    const share = count.a / (count.a + count.b);
    assert.ok(count.a + count.b === 240, `placements ${count.a + count.b}`);
    assert.ok(share > 0.38 && share < 0.62, `part A ${(share * 100).toFixed(0)} %`);
  });

  // ─── 7. Seules les impressions visibles comptent ─────────────────────
  await step("7. impression comptée seulement si ≥ 50 % visible ≥ 1 s, une seule fois", async () => {
    const viewers = [viewerHashForUser(buyerN.id)];
    const now = new Date(Date.now() + 2000);
    const send = (k: "impression", ms: number, r: number, at = now) =>
      processTrackEvents({ events: [{ t: tokenN, k, ms, r, at: Date.now() }], viewers, userId: buyerN.id, platform: "android", cfg, now: at });
    assert.equal((await send("impression", 400, 90)).impressions, 0, "< 1 s");
    assert.equal((await send("impression", 1500, 30)).impressions, 0, "< 50 %");
    assert.equal((await send("impression", 1500, 80)).impressions, 1, "visible");
    assert.equal((await send("impression", 1500, 80)).impressions, 0, "renvoi du même placement");
    const b = await prisma.shopBoost.findUniqueOrThrow({ where: { id: boost.id } });
    assert.equal(b.impressions, 1);
    assert.equal(b.reach, 1);
    assert.equal(await prisma.boostImpression.count({ where: { boostId: boost.id } }), 1);
    // Trop tôt : la carte ne peut pas avoir été vue 1 s avant d'être servie
    const fresh = await serveFor(installIdentity(`${tag}-early`), NGALIEMA);
    const early = fresh.inject.find((s) => s.boostId === boost.id || s.boostId === boost2.id)!;
    const tooSoon = await processTrackEvents({
      events: [{ t: early.token, k: "impression", ms: 1500, r: 100 }],
      viewers: [viewerHashForInstall(`${tag}-early`)], userId: null, platform: "ios", cfg, now: new Date(),
    });
    assert.equal(tooSoon.impressions, 0, "impression avant 1 s refusée");
  });

  // ─── 8. Un like = une fois ───────────────────────────────────────────
  await step("8. like rattaché une seule fois (like / unlike / like), pas sans exposition", async () => {
    await prisma.productLike.create({ data: { userId: buyerN.id, productId: product.id } });
    await prisma.productLike.create({ data: { userId: buyerG.id, productId: product.id } }); // jamais exposé
    await runBoostJob();
    await runBoostJob();
    let b = await prisma.shopBoost.findUniqueOrThrow({ where: { id: boost.id } });
    assert.equal(b.likes, 1, `likes ${b.likes}`);
    await prisma.productLike.deleteMany({ where: { userId: buyerN.id, productId: product.id } });
    await prisma.productLike.create({ data: { userId: buyerN.id, productId: product.id } });
    await runBoostJob();
    b = await prisma.shopBoost.findUniqueOrThrow({ where: { id: boost.id } });
    assert.equal(b.likes, 1, "like répété non recompté");
  });

  // ─── Favoris, séparés des « J'aime » ─────────────────────────────────
  await step("favori : compté à part du like, une fois, sans message au vendeur", async () => {
    const before = await prisma.shopBoost.findUniqueOrThrow({ where: { id: boost.id } });
    const messages = await prisma.message.count({ where: { senderId: buyerN.id } });
    const add = (userId: string) =>
      prisma.productFavorite.createMany({ data: [{ userId, productId: product.id }], skipDuplicates: true });
    await add(buyerN.id);
    await add(buyerN.id); // double appui
    await add(buyerG.id); // jamais exposé au boost
    await add(seller.id); // son propre article
    await runBoostJob();
    await prisma.productFavorite.deleteMany({ where: { userId: buyerN.id } });
    await add(buyerN.id);
    await runBoostJob();
    const b = await prisma.shopBoost.findUniqueOrThrow({ where: { id: boost.id } });
    assert.equal(b.favorites, 1, `favoris ${b.favorites}`);
    assert.equal(b.likes, before.likes, "un favori n'est pas un like");
    assert.equal(await prisma.message.count({ where: { senderId: buyerN.id } }), messages);
    const info = await loadFavoriteInfo(buyerX.id, [product.id, product2.id]);
    assert.equal(info.counts.get(product.id), 3);
    assert.equal(info.mine.size, 0);
    assert.equal((await loadFavoriteInfo(buyerN.id, [product.id])).mine.has(product.id), true);
  });

  // ─── Temps passé sur la fiche ────────────────────────────────────────
  await step("temps sur la fiche : plafonné au temps réel, rattaché une fois par visite", async () => {
    const t0 = Date.now();
    const ping = (userId: string, deltaMs: number, atMs: number) =>
      recordSheetTime({ userId, productId: product.id, deltaMs, now: new Date(atMs) });
    assert.equal((await ping(buyerN.id, 10_000, t0 + 10_000)).newVisit, true);
    assert.equal((await ping(buyerN.id, 10_000, t0 + 20_000)).newVisit, false);
    assert.equal((await ping(buyerN.id, 20_000, t0 + 20_100)).creditMs, 1_600, "client qui triche");
    // Envois simultanés : une seule visite
    const burst = await Promise.all(Array.from({ length: 5 }, () => ping(buyerG.id, 10_000, t0 + 10_000)));
    assert.equal(burst.filter((r) => r.newVisit).length, 1);
    await ping(seller.id, 20_000, t0 + 20_000);
    const rows = await prisma.productSheetVisit.findMany({ where: { userId: buyerN.id, productId: product.id } });
    assert.equal(rows.length, 1);
    assert.equal(rows[0]!.durationMs, 21_600);
    // Visite encore ouverte : rien. Terminée : une fois, seulement pour le client exposé.
    assert.equal((await attributeSheetTime(new Date(t0 + 60_000), cfg)).visits, 0);
    const later = new Date(t0 + 45 * 60_000);
    assert.deepEqual(await attributeSheetTime(later, cfg), { visits: 1, seconds: 22 });
    assert.equal((await attributeSheetTime(later, cfg)).visits, 0);
    const b = await prisma.shopBoost.findUniqueOrThrow({ where: { id: boost.id } });
    assert.equal(b.sheetVisits, 1);
    assert.equal(b.sheetSec, 22);
    // Retour une heure plus tard = nouvelle visite
    assert.equal((await ping(buyerN.id, 5_000, t0 + 65 * 60_000)).newVisit, true);
  });

  // ─── 9. Achat confirmé attribué ──────────────────────────────────────
  let orderId = "";
  await step("9. achat après clic attribué (payé → confirmé), commande organique ignorée", async () => {
    const click = await processTrackEvents({
      events: [{ t: tokenN, k: "click" }], viewers: [viewerHashForUser(buyerN.id)],
      userId: buyerN.id, platform: "android", cfg,
    });
    assert.equal(click.clicks, 1);
    const bought = await prisma.$transaction(
      (t) => checkout.purchaseProduct(t, buyerN.id, product.id, { fulfillmentType: "PICKUP", contactPhone: "+243810000001" }),
      { timeout: 30_000, maxWait: 15_000 },
    );
    orderId = bought.order.id;
    // Achat sans aucune exposition : jamais attribué
    await prisma.$transaction(
      (t) => checkout.purchaseProduct(t, buyerX.id, product.id, { fulfillmentType: "PICKUP", contactPhone: "+243810000002" }),
      { timeout: 30_000, maxWait: 15_000 },
    );
    await runBoostJob();
    const conv = await prisma.boostConversion.findUniqueOrThrow({ where: { orderId } });
    assert.equal(conv.boostId, boost.id);
    assert.equal(conv.attribution, "CLICK");
    assert.equal(conv.status, "PENDING");
    assert.equal(await prisma.boostConversion.count({ where: { boostId: boost.id } }), 1, "commande organique attribuée");
    // Réception (test uniquement) → conversion confirmée, une seule fois
    await prisma.order.update({ where: { id: orderId }, data: { status: "PICKED_UP" } });
    await runBoostJob();
    await runBoostJob();
    const b = await prisma.shopBoost.findUniqueOrThrow({ where: { id: boost.id } });
    assert.equal(b.orders, 1);
    assert.equal(b.confirmedOrders, 1);
    assert.equal(b.revenueCents, bought.order.productCents);
    assert.equal((await prisma.boostConversion.findUniqueOrThrow({ where: { orderId } })).status, "CONFIRMED");
  });

  // ─── 11. Article indisponible exclu ──────────────────────────────────
  await step("11. article épuisé : campagne suspendue, plus servie, reprise au retour du stock", async () => {
    await prisma.product.update({ where: { id: product2.id }, data: { quantity: 0 } });
    await runBoostJob();
    assert.equal((await prisma.shopBoost.findUniqueOrThrow({ where: { id: boost2.id } })).status, "SUSPENDED");
    const r = await serveFor(installIdentity(`${tag}-stock`), NGALIEMA, false);
    assert.equal(r.inject.some((s) => s.boostId === boost2.id), false);
    await prisma.product.update({ where: { id: product2.id }, data: { quantity: 3 } });
    await runBoostJob();
    assert.equal((await prisma.shopBoost.findUniqueOrThrow({ where: { id: boost2.id } })).status, "ACTIVE");
  });

  // ─── 13. Statistiques non manipulables par le client ────────────────
  await step("13. jeton forgé / d'un autre / vendeur / rafale : rien n'est compté", async () => {
    const fresh = await serveFor(userIdentity(buyerN), NGALIEMA);
    const slot = fresh.inject[0] ?? fresh.labelled[0];
    assert.ok(slot, "aucun placement à tester");
    const later = new Date(Date.now() + 3000);
    const parts = slot.token.split(".");
    parts[3] = String(Number(parts[3]) + 50); // position falsifiée
    const forged = parts.join(".");
    const before = await prisma.shopBoost.findUniqueOrThrow({ where: { id: slot.boostId } });
    const r1 = await processTrackEvents({
      events: [{ t: forged, k: "impression", ms: 5000, r: 100 }, { t: "abc".repeat(10), k: "click" }],
      viewers: [viewerHashForUser(buyerN.id)], userId: buyerN.id, platform: "android", cfg, now: later,
    });
    assert.equal(r1.impressions + r1.clicks, 0);
    const r2 = await processTrackEvents({
      events: [{ t: slot.token, k: "impression", ms: 5000, r: 100 }],
      viewers: [viewerHashForUser(buyerG.id)], userId: buyerG.id, platform: "android", cfg, now: later,
    });
    assert.equal(r2.impressions, 0, "jeton d'un autre visiteur");
    // Le vendeur ne compte pas ses vues (même avec un jeton valide pour lui)
    const own = await serveBoosts({ identity: userIdentity(seller), zone: NGALIEMA, organic, category: null, rand, cfg });
    assert.equal(own.inject.some((s) => s.boostId === boost.id), false, "le vendeur ne se voit pas servi");
    const after = await prisma.shopBoost.findUniqueOrThrow({ where: { id: slot.boostId } });
    assert.equal(after.impressions, before.impressions);
    assert.equal(after.clicks, before.clicks);
    // Rafale : au-delà du plafond horaire, le visiteur est marqué et ignoré
    const flood = installIdentity(`${tag}-flood`);
    const floodServe = await serveFor(flood, NGALIEMA);
    const ft = (floodServe.inject[0] ?? floodServe.labelled[0])!.token;
    const burst = Array.from({ length: 30 }, () => ({ t: ft, k: "click" as const }));
    for (let i = 0; i < Math.ceil(cfg.maxEventsPerHour / 30) + 1; i += 1) {
      await processTrackEvents({ events: burst, viewers: [flood.viewer], userId: null, platform: "ios", cfg });
    }
    const flagged = await prisma.boostViewer.findUniqueOrThrow({ where: { viewer: flood.viewer } });
    assert.ok(flagged.flaggedAt, "visiteur non marqué");
    const ignored = await serveFor(flood, NGALIEMA, false);
    assert.equal(ignored.inject.length, 0, "visiteur marqué encore servi");
  });

  // ─── 10. Campagne terminée ───────────────────────────────────────────
  await step("10. campagne terminée : statut COMPLETED, plus servie, vues tardives refusées", async () => {
    await prisma.shopBoost.update({ where: { id: boost.id }, data: { endsAt: new Date(Date.now() - 1000) } });
    await runBoostJob();
    boost = await prisma.shopBoost.findUniqueOrThrow({ where: { id: boost.id } });
    assert.equal(boost.status, "COMPLETED");
    assert.equal(boost.statusReason, "expired");
    const active = await loadActiveCampaigns(true);
    assert.equal(active.some((c) => c.id === boost.id), false);
    const r = await serveFor(userIdentity(buyerN), NGALIEMA, false);
    assert.equal(r.inject.some((s) => s.boostId === boost.id), false);
    const late = await processTrackEvents({
      events: [{ t: tokenN, k: "impression", ms: 2000, r: 100 }],
      viewers: [viewerHashForUser(buyerN.id)], userId: buyerN.id, platform: "android", cfg,
    });
    assert.equal(late.impressions, 0);
  });

  // ─── 12. Rapport final = événements enregistrés ──────────────────────
  await step("12. rapport figé conforme aux événements + alerte de fin", async () => {
    const frozen = await prisma.boostReport.findUniqueOrThrow({ where: { boostId: boost.id } });
    const data = frozen.data as unknown as import("../src/lib/boost/report").BoostReportData;
    assert.ok(data);
    const impressions = await prisma.boostImpression.count({ where: { boostId: boost.id } });
    const reach = (await prisma.boostImpression.groupBy({ by: ["viewer"], where: { boostId: boost.id } })).length;
    const likes = await prisma.boostInteraction.count({ where: { boostId: boost.id, kind: "LIKE" } });
    const clicks = await prisma.boostInteraction.count({ where: { boostId: boost.id, kind: "CLICK" } });
    const convs = await prisma.boostConversion.count({ where: { boostId: boost.id, status: { not: "CANCELLED" } } });
    assert.equal(data.provisional, false);
    assert.equal(data.delivery.impressions, impressions);
    assert.equal(data.delivery.reach, reach);
    assert.equal(data.engagement.likes, likes);
    assert.equal(data.engagement.clicks, clicks);
    const favorites = await prisma.boostInteraction.count({ where: { boostId: boost.id, kind: "FAVORITE" } });
    assert.equal(data.engagement.favorites, favorites);
    const sheet = await prisma.boostInteraction.aggregate({
      where: { boostId: boost.id, kind: "SHEET_TIME" }, _count: { _all: true }, _sum: { valueMs: true },
    });
    assert.equal(data.delivery.sheetVisits, sheet._count._all);
    assert.equal(data.delivery.sheetSeconds, Math.round((sheet._sum.valueMs ?? 0) / 1000));
    assert.equal(data.delivery.avgSheetSeconds, 22);
    assert.equal(data.commerce.orders, convs);
    assert.equal(data.commerce.confirmedPurchases, 1);
    assert.equal(data.consistency.ok, true);
    assert.equal(data.identification.zone, "CD · Kinshasa · Ngaliema");
    assert.ok(data.analysis.recommendations.length >= 1);
    const ended = await prisma.notificationJob.count({ where: { dedupeKey: `boost:${boost.id}:ENDED` } });
    const notice = await prisma.appNotice.count({ where: { userId: seller.id } });
    assert.ok(ended + notice > 0, "alerte de fin absente");
  });

  // ─── Réglages administrables, historisés ─────────────────────────────
  await step("réglages : chaque modification crée une version, le moteur l'applique", async () => {
    const before = await prisma.boostConfiguration.count();
    const v1 = await saveBoostConfig({ values: { reappearMin: 7, reappearMax: 9 }, changedById: seller.id, reason: "test" });
    const v2 = await saveBoostConfig({ values: { maxServedPerDay: 4 }, changedById: seller.id, reason: "test 2" });
    assert.equal(v2.version, v1.version + 1);
    assert.equal(await prisma.boostConfiguration.count(), before + 2);
    resetBoostConfigCache();
    const live = await loadBoostConfig();
    assert.equal(live.reappearMin, 7);
    assert.equal(live.maxServedPerDay, 4);
    await assert.rejects(saveBoostConfig({ values: { reappearMin: 30, reappearMax: 5 }, changedById: seller.id }));
    // Retour aux valeurs par défaut (nouvelle version, l'historique reste)
    await saveBoostConfig({ values: DEFAULT_BOOST_CONFIG, changedById: seller.id, reason: "reset" });
  });

  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} scénarios OK`);
  await prisma.$disconnect();
  process.exit(failed.length ? 1 : 0);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
