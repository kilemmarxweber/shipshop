/**
 * Les 19 scénarios logistiques de la spec (docs/SHIPSHOP — Système logistique
 * multi-vi.md, § 13) — test d'intégration, base de TEST.
 *
 * Passe par les vraies fonctions : commande (`purchaseProduct`), pesée et prix,
 * accord et paiement, remise, arrivée, partenaire, incident, annulation,
 * statistiques. Une étiquette unique par passage ; rien n'est supprimé.
 * En début de passage, les routes des villes du test et les partenaires de
 * Lubumbashi sont remis à zéro, pour pouvoir relancer le test.
 *
 *   DATABASE_URL=<base de test> node --import tsx scripts/test-logistics.ts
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
  const { loadOrderForLabel, parcelContents, prepareParcelLabel, scanParcel, setParcelContents } = await import("../src/lib/delivery/parcel-label");
  const { parcelQrPayload } = await import("../src/lib/delivery/parcel");
  const { moveRound, planRound, roundOption } = await import("../src/lib/delivery/round");
  const { runCourierRetryJob } = await import("../src/lib/delivery/courier-retry-job");
  const { collectionsOf, collectPayload, parseCollectPayload } = await import("../src/lib/collect");
  const { checkoutProgress, recordCheckout } = await import("../src/lib/checkout-record");
  const { cancelOrderByVendor, purchaseProduct, releaseShippingToCourier } = await import("../src/lib/checkout");
  const { planDelivery } = await import("../src/lib/shipments/plan");
  const service = await import("../src/lib/shipments/service");
  const { partnerReceive } = await import("../src/lib/shipments/last-mile");
  const { loadShipmentStats } = await import("../src/lib/shipments/stats");
  const { createRoute, estimateTransport } = await import("../src/lib/transport/service");
  const { walletCents } = await import("../src/lib/money");

  const tag = `lgx-${Date.now().toString(36)}`;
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

  // ─── Villes ────────────────────────────────────────────────────────
  const city = (countryIso: string, name: string) =>
    prisma.city.findFirstOrThrow({ where: { countryIso, name }, select: { id: true, name: true, lat: true, lng: true } });
  const [KIN, LUB, KIS, BUNIA, LUANDA, BZV] = await Promise.all([
    city("CD", "Kinshasa"),
    city("CD", "Lubumbashi"),
    city("CD", "Kisangani"),
    city("CD", "Bunia"),
    city("AO", "Luanda"),
    city("CG", "Brazzaville"),
  ]);
  const testCities = [KIN.id, LUB.id, KIS.id, BUNIA.id, LUANDA.id, BZV.id];
  const oldRoutes = await prisma.transportRoute.findMany({
    where: { fromCityId: KIN.id, toCityId: { in: testCities } },
    select: { id: true },
  });
  await prisma.transportRate.deleteMany({ where: { routeId: { in: oldRoutes.map((r) => r.id) } } });
  await prisma.transportRoute.deleteMany({ where: { id: { in: oldRoutes.map((r) => r.id) } } });
  await prisma.destinationPartner.updateMany({ where: { cityId: { in: testCities } }, data: { isActive: false } });

  // ─── Comptes, boutique, articles ──────────────────────────────────
  let phoneSeq = Math.floor(Math.random() * 9_000_000);
  const mkUser = async (role: string, usd = 0) => {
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
      data: { userId: user.id, usdCents: usd, balanceCents: usd, buyerUsdCents: usd },
    });
    return user;
  };
  const buyer = await mkUser("client", 100_000);
  const seller = await mkUser("vendeur");
  const owner = await mkUser("partenaire");
  const org = await prisma.organization.create({ data: { name: `${tag} org`, slug: `${tag}-org` } });
  await prisma.member.create({ data: { organizationId: org.id, userId: seller.id, role: "owner" } });
  const shop = await prisma.shop.create({
    data: {
      organizationId: org.id,
      name: `${tag} boutique`,
      slug: `${tag}-boutique`,
      ownerUserId: seller.id,
      cityId: KIN.id,
      lat: KIN.lat,
      lng: KIN.lng,
    },
  });
  const article = (title: string, weightGrams: number | null) =>
    prisma.product.create({
      data: { shopId: shop.id, title, priceCents: 1000, quantity: 100, category: "test", status: "ACTIVE", weightGrams },
    });
  const heavy = await article(`${tag} sac`, 2000);
  const unknown = await article(`${tag} pagne`, null);
  // Une zone par commune : celle d'un passage précédent est reprise.
  const gombe = { commune: "Gombe", cityId: KIN.id, kind: "CENTER" as const, baseCents: 200, ratePerKmCents: 50, isActive: true };
  await prisma.deliveryZone.upsert({
    where: { cityId_commune: { cityId: KIN.id, commune: "Gombe" } },
    create: { ...gombe, name: "Gombe (test logistique)", centerLat: KIN.lat, centerLng: KIN.lng },
    update: gombe,
  });
  const company = await prisma.courierCompany.create({ data: { legalName: `${tag} Livraisons Lubumbashi` } });
  await prisma.courierCompanyMember.create({ data: { companyId: company.id, userId: owner.id, role: "owner" } });
  await prisma.destinationPartner.create({
    data: { companyId: company.id, cityId: LUB.id, address: "Avenue du test 1, Lubumbashi" },
  });

  // ─── Routes ───────────────────────────────────────────────────────
  const rate = (mode: "BUS" | "PLANE", price: number | null, customs: number | null = null) => ({
    mode,
    providerId: null,
    pricePerKgCents: price,
    minCents: 0,
    currency: "USD",
    volumetricDivisor: null,
    minDays: 2,
    maxDays: 5,
    customsCents: customs,
    validFrom: null,
    validTo: null,
    isActive: true,
  });
  const team = { actorType: "SYSTEM" as const };
  const route = (toCityId: string, rates: ReturnType<typeof rate>[]) =>
    createRoute(team, { fromCityId: KIN.id, toCityId, kind: "INTERCITY", bothWays: false, rates });
  await route(LUB.id, [rate("PLANE", 200), rate("BUS", 150)]);
  await route(KIS.id, [rate("BUS", 150)]);
  await route(LUANDA.id, [rate("PLANE", 500, 1500)]);
  await route(BZV.id, [rate("PLANE", null)]);

  // ─── Outils ───────────────────────────────────────────────────────
  const usd = async (userId: string) => walletCents(await prisma.wallet.findUniqueOrThrow({ where: { userId } }), "USD");
  const who = (userId: string) => (id: string) => ({ id, userId, audit: { actorType: "USER" as const, actorUserId: userId } });
  const asShop = who(seller.id);
  const asBuyer = who(buyer.id);
  const asPartner = who(owner.id);
  /** Commande payée comme au panier ; renvoie la commande et son expédition (s'il y en a une). */
  async function order(productId: string, to: { id: string; name: string }, mode: "BUS" | "PLANE" | null) {
    const { order: placed } = await tx((t) =>
      purchaseProduct(t, buyer.id, productId, {
        fulfillmentType: "DELIVERY",
        deliveryCityId: to.id,
        deliveryCity: to.name,
        deliveryAddress: `${to.name}, adresse de test`,
        contactPhone: "+243970000001",
        transportMode: mode,
      }),
    );
    const shipment = placed.handoverId
      ? await prisma.shipment.findUnique({ where: { handoverId: placed.handoverId } })
      : null;
    return { order: placed, shipment };
  }
  const quoteFor = async (shipmentId: string, mode: "BUS" | "PLANE", grams: number, extra: { manualCents?: number; customsCents?: number } = {}) => {
    const detail = await service.getShipment(seller.id, shipmentId);
    const option = detail.options.find((o) => o.mode === mode);
    assert.ok(option, `tarif ${mode} proposé à la boutique`);
    return service.proposeQuote(asShop(shipmentId), {
      rateId: option.rateId,
      parcels: [{ weightGrams: grams }],
      manualCents: extra.manualCents ?? null,
      customsCents: extra.customsCents ?? null,
      feesCents: 0,
      feesLabel: null,
      note: null,
    });
  };
  const accept = (shipmentId: string, quote: { id: string; dueCents: number }) =>
    service.acceptQuote(asBuyer(shipmentId), { quoteId: quote.id, dueCents: quote.dueCents });
  const events = async (shipmentId: string, type: string) =>
    prisma.shipmentEvent.count({ where: { shipmentId, type } });

  const statsBefore = await loadShipmentStats(30);
  const buniaBefore =
    (await prisma.uncoveredRoute.findUnique({ where: { fromCityId_toCityId: { fromCityId: KIN.id, toCityId: BUNIA.id } } }))
      ?.requests ?? 0;

  console.log(`\nScénarios logistiques (${tag})\n`);

  await step("1. Boutique et client dans la même ville : livraison locale, pas d'expédition", async () => {
    const plan = await planDelivery({ shopId: shop.id, cityId: KIN.id, city: "Kinshasa", commune: "Gombe" });
    assert.ok(plan.local && !plan.trip);
    assert.ok(plan.local.shippingCents > 0);
    const { shipment } = await order(heavy.id, KIN, null);
    assert.equal(shipment, null, "pas d'expédition entre villes");
  });

  await step("2. Deux villes de RDC : envoi interurbain proposé", async () => {
    const plan = await planDelivery({ shopId: shop.id, cityId: LUB.id, city: "Lubumbashi" });
    assert.equal(plan.trip?.kind, "INTERCITY");
    assert.deepEqual(plan.trip!.options.map((o) => o.mode).sort(), ["BUS", "PLANE"]);
  });

  await step("3. Kinshasa vers une destination éloignée : l'avion est proposé en premier", async () => {
    const plan = await planDelivery({ shopId: shop.id, cityId: LUB.id, city: "Lubumbashi" });
    assert.ok(plan.trip!.distanceKm > 1000, `${plan.trip!.distanceKm} km`);
    assert.equal(plan.trip!.options[0]!.mode, "PLANE");
  });

  await step("4. Destination sans transporteur : refus, et trajet noté pour l'équipe", async () => {
    await assert.rejects(planDelivery({ shopId: shop.id, cityId: BUNIA.id, city: "Bunia" }), /Bunia/);
    await assert.rejects(
      tx((t) =>
        purchaseProduct(t, buyer.id, heavy.id, {
          fulfillmentType: "DELIVERY",
          deliveryCityId: BUNIA.id,
          deliveryCity: "Bunia",
          deliveryAddress: "Bunia",
          contactPhone: "+243970000001",
          transportMode: "PLANE",
        }),
      ),
      /Bunia/,
    );
    const noted = await prisma.uncoveredRoute.findUniqueOrThrow({
      where: { fromCityId_toCityId: { fromCityId: KIN.id, toCityId: BUNIA.id } },
    });
    assert.ok(noted.requests >= buniaBefore + 2, `${noted.requests} recherches`);
  });

  let busShipment = "";
  await step("5. Livraison par bus : moyen choisi par le client, prix au kilo du bus", async () => {
    const { shipment } = await order(heavy.id, KIS, "BUS");
    assert.equal(shipment?.preferredMode, "BUS");
    busShipment = shipment!.id;
    const quoted = await quoteFor(busShipment, "BUS", 2000);
    assert.equal(quoted.quote!.amountCents, 300, "2 kg × 1,50 $");
    await accept(busShipment, quoted.quote!);
  });

  let planeShipment = "";
  await step("6. Livraison par avion", async () => {
    const { shipment } = await order(heavy.id, LUB, "PLANE");
    assert.equal(shipment?.preferredMode, "PLANE");
    assert.equal(shipment?.status, "TO_WEIGH");
    planeShipment = shipment!.id;
  });

  await step("7. Colis de poids connu : estimation du prix", async () => {
    const trip = await estimateTransport({ fromCityId: KIN.id, toCityId: LUB.id, parcels: [{ weightGrams: 2000 }] });
    assert.equal(trip!.options.find((o) => o.mode === "PLANE")!.amountCents, 400, "2 kg × 2 $");
  });

  await step("8. Article sans poids : prix au kilo seulement, pas de montant inventé", async () => {
    const plan = await planDelivery({ shopId: shop.id, cityId: LUB.id, city: "Lubumbashi" }, null);
    assert.ok(plan.trip!.options.every((o) => o.amountCents == null));
    const { shipment } = await order(unknown.id, LUB, "PLANE");
    assert.equal(shipment?.status, "TO_WEIGH", "commande possible : la boutique pèse");
  });

  const paidBefore = await usd(buyer.id);
  await step("9. Poids réel différent de l'estimation : le prix suit le poids pesé", async () => {
    const quoted = await quoteFor(planeShipment, "PLANE", 2500);
    assert.equal(quoted.quote!.weightGrams, 2500);
    assert.equal(quoted.quote!.amountCents, 500, "2,5 kg × 2 $, pas l'estimation de 2 kg");
    await accept(planeShipment, quoted.quote!);
    assert.equal(await usd(buyer.id), paidBefore - 500);
  });

  await step("10. Complément accepté : seul l'écart est débité", async () => {
    const more = await quoteFor(planeShipment, "PLANE", 3000);
    assert.deepEqual([more.quote!.totalCents, more.quote!.dueCents], [600, 100]);
    await accept(planeShipment, more.quote!);
    assert.equal(await usd(buyer.id), paidBefore - 600);
    const view = await service.getShipment(buyer.id, planeShipment);
    assert.equal(view.paidCents, 600);
    assert.equal(view.status, "READY");
  });

  await step("11. Complément refusé : le transport déjà payé reste, rien de plus n'est débité", async () => {
    const more = await quoteFor(busShipment, "BUS", 4000);
    assert.equal(more.quote!.dueCents, 300, "6 $ − 3 $ déjà payés");
    const before = await usd(buyer.id);
    const declined = await service.declineQuote(asBuyer(busShipment), { quoteId: more.quote!.id, note: "Trop cher" });
    assert.equal(declined.status, "READY");
    assert.equal(declined.paidCents, 300);
    assert.equal(await usd(buyer.id), before);
  });

  let angolaShipment = "";
  await step("12. Livraison vers l'Angola : envoi international, douane fixée par l'équipe", async () => {
    const { shipment } = await order(heavy.id, LUANDA, "PLANE");
    assert.equal(shipment?.kind, "INTERNATIONAL");
    angolaShipment = shipment!.id;
    const quoted = await quoteFor(angolaShipment, "PLANE", 2000);
    assert.deepEqual(
      [quoted.quote!.amountCents, quoted.quote!.customsCents, quoted.quote!.totalCents],
      [1000, 1500, 2500],
    );
    assert.equal(quoted.to, "Luanda (Angola)");
    await accept(angolaShipment, quoted.quote!);
  });

  let congoShipment = "";
  await step("13. Livraison vers le Congo-Brazzaville : envoi international", async () => {
    const plan = await planDelivery({ shopId: shop.id, cityId: BZV.id, city: "Brazzaville" });
    assert.equal(plan.trip?.kind, "INTERNATIONAL");
    const { shipment } = await order(heavy.id, BZV, "PLANE");
    assert.equal(shipment?.kind, "INTERNATIONAL");
    congoShipment = shipment!.id;
  });

  await step("14. Destination internationale sans tarif configuré : devis manuel, accord du client", async () => {
    await assert.rejects(quoteFor(congoShipment, "PLANE", 2000), /montant demandé par le transporteur/);
    const quoted = await quoteFor(congoShipment, "PLANE", 2000, { manualCents: 4000, customsCents: 800 });
    assert.deepEqual([quoted.quote!.pricePerKgCents, quoted.quote!.totalCents], [null, 4800]);
    const before = await usd(buyer.id);
    await accept(congoShipment, quoted.quote!);
    assert.equal(await usd(buyer.id), before - 4800);
  });

  /** La boutique colle les étiquettes, puis remet le colis au transporteur. */
  const handOver = async (shipmentId: string, reference: string | null = null) => {
    const orders = await prisma.order.findMany({ where: { handover: { shipment: { id: shipmentId } } }, select: { id: true } });
    for (const { id } of orders) {
      await prisma.parcelLabel.upsert({
        where: { orderId: id },
        update: {},
        create: { orderId: id, token: `${tag}-${id}`, code: `${tag}-${id}-ref`, readyByUserId: seller.id, readyAt: new Date() },
      });
    }
    return service.handOver(asShop(shipmentId), { reference, note: null });
  };

  await step("15. Réception par un partenaire de destination, puis remise au client", async () => {
    const handed = await handOver(planeShipment, `${tag}-AWB`);
    assert.equal(handed.status, "IN_TRANSIT");
    assert.ok(handed.partner, "partenaire de Lubumbashi désigné au départ");
    const received = await partnerReceive(asPartner(planeShipment), { note: null });
    assert.equal(received.status, "AT_PARTNER");
    const done = await service.confirmReceived(asBuyer(planeShipment));
    assert.equal(done.status, "RECEIVED");
  });

  await step("16. Pas de partenaire dans la ville d'arrivée : retrait chez le transporteur", async () => {
    const handed = await handOver(busShipment);
    assert.equal(handed.partner, null);
    const arrived = await service.markArrived(asShop(busShipment), { note: null });
    assert.equal(arrived.status, "ARRIVED");
    assert.ok(!arrived.actions.includes("partner_receive"));
    const done = await service.confirmReceived(asBuyer(busShipment));
    assert.equal(done.status, "RECEIVED");
  });

  await step("17. Incident pendant le transport : noté, visible par l'équipe", async () => {
    await handOver(angolaShipment);
    await service.reportProblem(asShop(angolaShipment), { late: false, note: "Colis bloqué à la douane" });
    await service.reportProblem(asShop(angolaShipment), { late: true, note: "Vol reporté" });
    assert.equal(await events(angolaShipment, "PROBLEM"), 1);
    assert.equal(await events(angolaShipment, "DELAYED"), 1);
  });

  await step("18. Annulation avant la remise : articles et transport remboursés", async () => {
    // « Stock épuisé » retire l'article de la vente : un article à part pour ce scénario.
    const lastOne = await article(`${tag} dernier sac`, 2000);
    const before = await usd(buyer.id);
    const { order: placed, shipment } = await order(lastOne.id, LUB, "PLANE");
    const quoted = await quoteFor(shipment!.id, "PLANE", 2000);
    await accept(shipment!.id, quoted.quote!);
    assert.equal(await usd(buyer.id), before - 1000 - 400, "article + transport payés");
    const sellerBefore = await usd(seller.id);
    await tx((t) => cancelOrderByVendor(t, seller.id, placed.id, "OUT_OF_STOCK"));
    assert.equal(await usd(buyer.id), before, "tout est rendu");
    assert.equal(await usd(seller.id), sellerBefore - 400, "la boutique rend le transport reçu");
    const after = await prisma.shipment.findUniqueOrThrow({ where: { id: shipment!.id }, include: { quotes: true } });
    assert.equal(after.status, "CANCELLED");
    assert.ok(after.quotes.some((q) => q.status === "REFUNDED"));
  });

  await step("19. Double confirmation, double paiement : un seul effet", async () => {
    const { shipment } = await order(heavy.id, LUB, "PLANE");
    const quoted = await quoteFor(shipment!.id, "PLANE", 2000);
    const before = await usd(buyer.id);
    // Deux accords en même temps, puis un troisième.
    await Promise.allSettled([accept(shipment!.id, quoted.quote!), accept(shipment!.id, quoted.quote!)]);
    await accept(shipment!.id, quoted.quote!);
    assert.equal(await usd(buyer.id), before - 400, "débité une seule fois");
    await handOver(shipment!.id);
    await handOver(shipment!.id).catch(() => null);
    assert.equal(await events(shipment!.id, "HANDED_OVER"), 1, "une seule remise");
    await service.confirmReceived(asBuyer(shipment!.id));
    await service.confirmReceived(asBuyer(shipment!.id));
    assert.equal(await events(shipment!.id, "RECEIVED"), 1, "une seule réception");
  });

  await step("Statistiques de l'équipe : colis, argent, incidents, trajets sans route", async () => {
    const stats = await loadShipmentStats(30);
    // Scénarios 5, 6, 8, 12, 13, 18 et 19.
    assert.ok(stats.shipments >= statsBefore.shipments + 7, `${stats.shipments} envois`);
    assert.ok(stats.incidents.shipments >= statsBefore.incidents.shipments + 1);
    const before = statsBefore.money.find((m) => m.currency === "USD")?.customs ?? 0;
    assert.equal(stats.money.find((m) => m.currency === "USD")!.customs - before, 1500 + 800, "douane Angola + Congo");
    assert.ok(stats.uncovered.some((row) => row.from === "Kinshasa" && row.to === "Bunia"));
    assert.ok(stats.byCountry.some((row) => row.name === "Angola"));
  });

  await step("21. Trajet fermé dans le même pays : transport sur devis demandé par le client", async () => {
    await assert.rejects(
      planDelivery({ shopId: shop.id, cityId: BUNIA.id, city: "Bunia" }),
      (e: { canRequestQuote?: boolean }) => e.canRequestQuote === true,
    );
    const { order: placed } = await tx((t) =>
      purchaseProduct(t, buyer.id, heavy.id, {
        fulfillmentType: "DELIVERY",
        deliveryCityId: BUNIA.id,
        deliveryCity: "Bunia",
        deliveryAddress: "Bunia",
        contactPhone: "+243970000001",
        transportMode: "BUS",
        transportOnQuote: true,
      }),
    );
    const shipment = await prisma.shipment.findUniqueOrThrow({ where: { handoverId: placed.handoverId! } });
    const before = await usd(buyer.id);
    const quoted = await quoteFor(shipment.id, "BUS", 2000, { manualCents: 700 });
    assert.equal(quoted.quote!.dueCents, 700);
    assert.equal(await usd(buyer.id), before, "rien débité sans accord");
    await accept(shipment.id, quoted.quote!);
    assert.equal(await usd(buyer.id), before - 700);
  });

  await step("22. Autre pays sans route : pas de devis automatique", async () => {
    await prisma.transportRoute.deleteMany({ where: { fromCityId: KIN.id, toCityId: LUANDA.id, rates: { none: {} } } });
    const route = await prisma.transportRoute.findUnique({ where: { fromCityId_toCityId: { fromCityId: KIN.id, toCityId: LUANDA.id } } });
    if (route) await prisma.transportRoute.update({ where: { id: route.id }, data: { isActive: false } });
    await assert.rejects(
      planDelivery({ shopId: shop.id, cityId: LUANDA.id, city: "Luanda" }, null, true),
      (e: { canRequestQuote?: boolean }) => !e.canRequestQuote,
    );
    if (route) await prisma.transportRoute.update({ where: { id: route.id }, data: { isActive: true } });
  });

  // ─── Bilan ─────────────────────────────────────────────────────────
  await step("23. Panier : les articles suivants de la même boutique gardent la zone et le livreur du premier", async () => {
    await prisma.courier.create({
      data: { name: `${tag} livreur`, phone: "+243970000002", shopId: shop.id, lat: KIN.lat, lng: KIN.lng, isAvailable: true },
    });
    // Sans position GPS : la relance automatique ne rattrape pas ces commandes.
    const fulfillment = {
      fulfillmentType: "DELIVERY" as const,
      deliveryCityId: KIN.id,
      deliveryCity: "Kinshasa",
      deliveryCommune: "Gombe",
      contactPhone: "+243970000001",
    };
    const [first, second] = await tx(async (t) => {
      const a = await purchaseProduct(t, buyer.id, heavy.id, fulfillment);
      const b = await purchaseProduct(t, buyer.id, unknown.id, fulfillment, {
        handoverId: a.order.handoverId!,
        skipShippingQuote: true,
        shippingCents: 0,
      });
      return [a.order, b.order];
    });
    assert.ok(first.courierId, "le premier article a un livreur");
    assert.equal(second.courierId, first.courierId, "même livreur");
    assert.equal(second.zoneId, first.zoneId, "même zone");
    assert.equal(second.status, "ASSIGNED");
    assert.equal(second.deliveryLat, first.deliveryLat);
    assert.equal(second.shippingCents, 0, "le transport n'est facturé qu'une fois");
    assert.equal(second.totalCents, second.productCents);
  });

  const delivery = {
    fulfillmentType: "DELIVERY" as const,
    deliveryCityId: KIN.id,
    deliveryCity: "Kinshasa",
    deliveryCommune: "Gombe",
    contactPhone: "+243970000001",
  };
  const otherShop = await prisma.shop.create({
    data: {
      organizationId: org.id, name: `${tag} boutique 2`, slug: `${tag}-boutique-2`,
      ownerUserId: seller.id, cityId: KIN.id, lat: KIN.lat + 0.03, lng: KIN.lng,
    },
  });
  const otherArticle = await prisma.product.create({
    data: { shopId: otherShop.id, title: `${tag} chaise`, priceCents: 1000, quantity: 100, category: "test", status: "ACTIVE" },
  });
  const carrier = async (name: string, base: number, perKm: number, lat: number) => {
    const c = await prisma.courierCompany.create({ data: { legalName: `${tag} ${name}` } });
    const courier = await prisma.courier.create({
      data: { name: `${tag} ${name}`, phone: "+243970000003", companyId: c.id, lat, lng: KIN.lng, isAvailable: true },
    });
    await prisma.companyDeliveryRate.create({ data: { companyId: c.id, cityId: KIN.id, baseCents: base, ratePerKmCents: perKm } });
    return { ...c, courierId: courier.id };
  };

  let far!: { id: string; courierId: string };
  let near!: { id: string; courierId: string };

  await step("24. Boutique sans livreur : ShipShop prend la société du livreur le mieux placé, à son tarif", async () => {
    far = await carrier("loin", 50, 1, KIN.lat + 0.2);
    near = await carrier("près", 100, 20, KIN.lat + 0.03);
    // Le tarif de la boutique ne compte pas : elle ne livre pas elle-même.
    await prisma.shopDeliveryRate.create({ data: { shopId: otherShop.id, baseCents: 1, ratePerKmCents: 0 } });
    const plan = await planDelivery({ shopId: otherShop.id, ...delivery });
    assert.equal(plan.local?.provider, "COMPANY");
    assert.equal(plan.local?.deliveryCompanyId, near.id);
    assert.equal(plan.local?.shippingCents, 100 + Math.ceil(plan.local!.distanceKm) * 20);
    const { order: placed } = await tx((t) => purchaseProduct(t, buyer.id, otherArticle.id, delivery));
    assert.equal(placed.deliveryCompanyId, near.id);
    assert.equal(placed.courier?.companyId, near.id, "livreur de la société facturée");
    const sellerBefore = await usd(seller.id);
    const paid = await tx((t) => releaseShippingToCourier(t, placed.id));
    assert.ok(paid && "net" in paid && paid.net! > 0 && paid.fee > 0, "commission prélevée");
    assert.equal(await usd(seller.id), sellerBefore, "la boutique ne touche pas le transport");
  });

  await step("24 bis. Société choisie sans livreur : la relance en prend une autre, au même prix", async () => {
    const { order: placed } = await tx((t) => purchaseProduct(t, buyer.id, otherArticle.id, delivery));
    await prisma.order.update({ where: { id: placed.id }, data: { courierId: null, status: "PAID", deliveryLat: KIN.lat, deliveryLng: KIN.lng } });
    await prisma.courier.update({ where: { id: near.courierId }, data: { isAvailable: false } });
    await runCourierRetryJob({ now: new Date(Date.now() + 10 * 60_000), limit: 200 });
    const after = await prisma.order.findUniqueOrThrow({ where: { id: placed.id } });
    assert.equal(after.courierId, far.courierId);
    assert.equal(after.deliveryCompanyId, far.id);
    assert.equal(after.shippingCents, placed.shippingCents);
    await prisma.courier.update({ where: { id: near.courierId }, data: { isAvailable: true } });
  });

  await step("25. Boutique qui livre elle-même : son tarif, le transport lui revient moins la commission", async () => {
    await prisma.shopDeliveryRate.create({ data: { shopId: shop.id, baseCents: 300, ratePerKmCents: 10 } });
    const { order: placed } = await tx((t) => purchaseProduct(t, buyer.id, heavy.id, delivery));
    assert.equal(placed.deliveryCompanyId, null);
    assert.equal(placed.courier?.shopId, shop.id);
    assert.equal(placed.shippingCents, 300 + Math.ceil(placed.distanceKm!) * 10);
    const before = await usd(seller.id);
    const paid = await tx((t) => releaseShippingToCourier(t, placed.id));
    assert.ok(paid && "net" in paid && paid.fee > 0);
    assert.equal((await usd(seller.id)) - before, paid.net);
  });

  await step("26. Deux boutiques, un achat : une commande principale, rejouable sans doublon", async () => {
    const checkoutId = `c_${tag}`;
    const ids = await tx(async (t) => {
      const a = await purchaseProduct(t, buyer.id, heavy.id, delivery);
      const b = await purchaseProduct(t, buyer.id, otherArticle.id, delivery);
      return [a.order.id, b.order.id];
    });
    const record = () =>
      tx((t) => recordCheckout(t, { checkoutId, buyerId: buyer.id, orderIds: ids, fulfillmentType: "DELIVERY" }));
    await record();
    await record();
    const main = await prisma.checkout.findUniqueOrThrow({
      where: { id: checkoutId },
      include: { orders: true, handovers: true },
    });
    assert.match(main.reference, /^CMD-[2-9A-Z]{4}-[2-9A-Z]{4}$/);
    assert.equal(main.orders.length, 2);
    assert.deepEqual(new Set(main.handovers.map((h) => h.shopId)), new Set([shop.id, otherShop.id]));
    assert.deepEqual(checkoutProgress(main.orders), { total: 2, received: 0, status: "PENDING" });
  });

  await step("27. Collecte : le QR du livreur est signé, sans donnée personnelle, et liste les boutiques", async () => {
    const checkoutId = `c_${tag}`;
    const courierId = near.courierId;
    const payload = collectPayload(checkoutId, courierId);
    assert.deepEqual(parseCollectPayload(payload), { checkoutId, courierId });
    assert.equal(parseCollectPayload(payload.slice(0, -1) + (payload.endsWith("0") ? "1" : "0")), null);
    assert.equal(parseCollectPayload(payload.replace(courierId, far.courierId)), null);
    const row = (shopId: string, scannedAt: Date | null) => ({
      checkoutId, shopId, status: "ASSIGNED", shop: { name: shopId }, parcelLabel: { readyAt: null, scannedAt }, handover: null,
    });
    const [mission] = collectionsOf(courierId, [row("a", new Date()), row("b", null)]);
    assert.deepEqual(mission?.stops.map((s) => [s.shopId, s.collected, s.parcels]), [["a", 1, 1], ["b", 0, 1]]);
    assert.equal(collectionsOf(courierId, [row("a", new Date())]).length, 0, "tout récupéré : plus de QR");
  });

  await step("28. Colis groupé : un seul scan retire tous ses articles, une seule fois", async () => {
    const account = await mkUser("livreur-colis");
    // Les autres livreurs de la boutique se retirent : les courses vont à celui-ci.
    await prisma.courier.updateMany({ where: { shopId: shop.id }, data: { isAvailable: false } });
    await prisma.courier.create({
      data: { name: `${tag} colis`, phone: "+243970000004", shopId: shop.id, userId: account.id, lat: KIN.lat, lng: KIN.lng },
    });
    const [a, b, c] = await tx(async (t) => {
      const first = await purchaseProduct(t, buyer.id, heavy.id, delivery);
      const next = { handoverId: first.order.handoverId!, skipShippingQuote: true, shippingCents: 0 };
      const second = await purchaseProduct(t, buyer.id, unknown.id, delivery, next);
      const third = await purchaseProduct(t, buyer.id, heavy.id, delivery, next);
      return [first.order, second.order, third.order];
    });
    const load = async (id: string) => (await loadOrderForLabel(id))!;
    await setParcelContents({ order: await load(a.id), userId: seller.id, orderIds: [b.id] });
    const view = await parcelContents(await load(a.id));
    assert.deepEqual(view.items.map((item) => item.inParcel), [true, true, false]);
    // Un article d'une autre boutique ne peut pas entrer dans le colis.
    const { order: elsewhere } = await tx((t) => purchaseProduct(t, buyer.id, otherArticle.id, delivery));
    await assert.rejects(
      async () => setParcelContents({ order: await load(a.id), userId: seller.id, orderIds: [elsewhere.id] }),
      /ne peuvent pas voyager ensemble/,
    );
    const label = await prepareParcelLabel({ order: await load(a.id), userId: seller.id, ready: true });
    const rows = await prisma.parcelLabel.findMany({ where: { orderId: { in: [a.id, b.id] } } });
    assert.ok(rows.every((row) => row.readyAt), "tout le colis est prêt");
    const scan = parcelQrPayload(label.token);
    const check = await scanParcel({ userId: account.id, scan, confirm: false });
    assert.equal(check.parcel.items.length, 2);
    await scanParcel({ userId: account.id, scan, confirm: true });
    const taken = await prisma.order.findMany({ where: { id: { in: [a.id, b.id, c.id] } } });
    assert.deepEqual(
      [a.id, b.id, c.id].map((id) => Boolean(taken.find((o) => o.id === id)!.courierPickedUpAt)),
      [true, true, false],
    );
    await assert.rejects(() => scanParcel({ userId: account.id, scan, confirm: true }), /déjà été récupéré/);
    await assert.rejects(
      async () => setParcelContents({ order: await load(a.id), userId: seller.id, orderIds: [c.id] }),
      /déjà été récupéré/,
    );
  });

  // ─── Tournée ───────────────────────────────────────────────────────
  /** Achat de deux boutiques comme le fait le panier. */
  const buyRound = async () => {
    const round = await planRound({ shopIds: [shop.id, otherShop.id], cityId: KIN.id, city: "Kinshasa", commune: "Gombe" });
    assert.ok(round, "deux boutiques de la ville : une tournée");
    const checkoutId = `c_tour_${Math.random().toString(36).slice(2)}`;
    const orders = await tx(async (t) => {
      const a = await purchaseProduct(t, buyer.id, heavy.id, delivery, {
        round: roundOption(round, shop.id, checkoutId),
      });
      const b = await purchaseProduct(t, buyer.id, otherArticle.id, delivery, {
        round: roundOption(round, otherShop.id, checkoutId),
      });
      return [a.order, b.order] as const;
    });
    return { round, checkoutId, a: orders[0], b: orders[1] };
  };
  let atA!: { id: string; courierId: string };
  let atB!: { id: string; courierId: string };

  await step("29. Tournée : une société près de chaque boutique, mais un seul livreur et un seul frais", async () => {
    await prisma.courier.updateMany({ data: { isAvailable: false } });
    atA = await carrier("cote-A", 100, 10, KIN.lat);
    atB = await carrier("cote-B", 100, 10, KIN.lat + 0.03);
    const separate = await Promise.all(
      [shop.id, otherShop.id].map((shopId) => planDelivery({ shopId, ...delivery, city: "Kinshasa" })),
    );
    const apart = separate.reduce((sum, plan) => sum + plan.local!.shippingCents, 0);
    const { round, a, b } = await buyRound();
    assert.ok(a.courierId, "un livreur est affecté");
    assert.equal(a.courierId, b.courierId, "même livreur");
    assert.equal(a.deliveryCompanyId, b.deliveryCompanyId);
    assert.equal(a.roundId, b.roundId);
    assert.equal(a.shippingCents + b.shippingCents, round.totalCents, "le frais unique est partagé");
    assert.ok(Math.abs(a.shippingCents - b.shippingCents) <= 1, "parts égales");
    assert.ok(round.totalCents <= apart, `tournée ${round.totalCents} <= séparé ${apart}`);
    assert.ok(round.totalCents < apart, "et moins chère ici");
  });

  await step("30. Tournée : le changement de livreur vaut pour toutes les boutiques pas encore retirées", async () => {
    const { a, b } = await buyRound();
    const next = a.courierId === atA.courierId ? atB : atA;
    const spare = await prisma.courier.create({
      data: { name: `${tag} relais`, phone: "+243970000005", companyId: a.deliveryCompanyId!, lat: KIN.lat, lng: KIN.lng },
    });
    assert.ok(next && spare);
    const courier = await prisma.courier.findUniqueOrThrow({ where: { id: spare.id } });
    const moved = await tx(async (t) => {
      await t.order.update({ where: { id: a.id }, data: { courierId: courier.id } });
      return moveRound(t, a, courier, {}, seller.id);
    });
    assert.deepEqual(moved, [b.id]);
    assert.equal((await prisma.order.findUniqueOrThrow({ where: { id: b.id } })).courierId, courier.id);
    // Un livreur de la boutique ne prend que sa boutique, qui sort de la tournée.
    const own = await prisma.courier.create({
      data: { name: `${tag} maison`, phone: "+243970000006", shopId: shop.id, lat: KIN.lat, lng: KIN.lng },
    });
    const current = await prisma.order.findUniqueOrThrow({ where: { id: a.id } });
    const alone = await tx(async (t) => {
      await t.order.update({ where: { id: a.id }, data: { courierId: own.id } });
      return moveRound(t, current, own, {}, seller.id);
    });
    assert.deepEqual(alone, []);
    assert.equal((await prisma.order.findUniqueOrThrow({ where: { id: a.id } })).roundId, null);
    assert.equal((await prisma.order.findUniqueOrThrow({ where: { id: b.id } })).courierId, courier.id);
    await prisma.courier.updateMany({ where: { id: { in: [spare.id, own.id] } }, data: { isAvailable: false } });
  });

  await step("31. Tournée : une boutique annule, sa part du frais est rendue, l'autre reste", async () => {
    const { a, b } = await buyRound();
    const before = await usd(buyer.id);
    await tx((t) => cancelOrderByVendor(t, seller.id, a.id, "OUT_OF_STOCK"));
    // Le motif « rupture » retire l'article de la vente : remis pour la suite.
    await prisma.product.update({ where: { id: a.productId }, data: { quantity: 100, status: "ACTIVE" } });
    assert.equal((await usd(buyer.id)) - before, a.totalCents, "article et sa part de transport");
    const other = await prisma.order.findUniqueOrThrow({ where: { id: b.id } });
    assert.equal(other.shippingCents, b.shippingCents);
    assert.equal(other.courierId, b.courierId);
  });

  await step("32. Tournée : la relance rend la seconde boutique au même livreur", async () => {
    const { a, b } = await buyRound();
    await prisma.order.update({
      where: { id: b.id },
      data: { courierId: null, status: "PAID", deliveryLat: KIN.lat, deliveryLng: KIN.lng },
    });
    await runCourierRetryJob({ now: new Date(Date.now() + 10 * 60_000), limit: 200 });
    assert.equal((await prisma.order.findUniqueOrThrow({ where: { id: b.id } })).courierId, a.courierId);
  });

  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} scénarios OK`);
  await prisma.$disconnect();
  if (failed.length) process.exit(1);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
