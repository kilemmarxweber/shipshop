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
  process.env.ROUTING_OFFLINE = "1";
  const { prisma } = await import("../src/lib/prisma");
  const { loadOrderForLabel, parcelContents, prepareParcelLabel, scanParcel, setParcelContents } = await import("../src/lib/delivery/parcel-label");
  const { parcelQrPayload } = await import("../src/lib/delivery/parcel");
  const { missionOption, planMissions } = await import("../src/lib/delivery/mission-plan");
  const { acceptMission, refuseMission, transferMission } = await import("../src/lib/delivery/mission-actions");
  const { checkoutTracking } = await import("../src/lib/delivery/checkout-tracking");
  const { planCart } = await import("../src/lib/delivery/cart-plan");
  const { createCollectRun, receiveCollected } = await import("../src/lib/shipments/collect-run");
  const { deliveryCents } = await import("../src/lib/money");
  const { quoteShipping } = await import("../src/lib/shipping");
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

  await step("24. Boutique sans livreur : Kuetu Shop prend la société du livreur le mieux placé, à son tarif", async () => {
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

  await step("28 bis. Préparer un article : entre villes tout l'envoi est regroupé, en ville il reste seul", async () => {
    const pair = (to: typeof delivery, transportMode: "BUS" | null) =>
      tx(async (t) => {
        const first = await purchaseProduct(t, buyer.id, heavy.id, { ...to, transportMode });
        const next = { handoverId: first.order.handoverId!, skipShippingQuote: true, shippingCents: 0 };
        const second = await purchaseProduct(t, buyer.id, unknown.id, { ...to, transportMode }, next);
        return [first.order.id, second.order.id];
      });
    const groupsAfterPreparingFirst = async (ids: string[]) => {
      await prepareParcelLabel({ order: (await loadOrderForLabel(ids[0]!))!, userId: seller.id, ready: true });
      const rows = await prisma.parcelLabel.findMany({ where: { orderId: { in: ids } } });
      return rows.map((row) => row.groupId);
    };
    const toKisangani = { ...delivery, deliveryCityId: KIS.id, deliveryCity: KIS.name, deliveryCommune: "" };
    const away = await groupsAfterPreparingFirst(await pair(toKisangani, "BUS"));
    assert.equal(away.length, 2, "une étiquette par article de l'envoi");
    assert.ok(away[0] && away[0] === away[1], "un seul colis");
    assert.deepEqual(await groupsAfterPreparingFirst(await pair(delivery, null)), [null], "en ville : cet article seul");
  });

  // ─── Missions ──────────────────────────────────────────────────────
  const accounts = new Map<string, string>(); // livreur → compte
  let seats = 0;
  const withAccount = async (name: string, lat: number) => {
    const c = await carrier(name, 100, 10, lat);
    seats += 1;
    const user = await mkUser(`carrier${seats}`);
    await prisma.courier.update({ where: { id: c.courierId }, data: { userId: user.id } });
    accounts.set(c.courierId, user.id);
    return c;
  };
  let atA!: { id: string; courierId: string };
  let atB!: { id: string; courierId: string };
  const kinCart = { shopIds: [shop.id, otherShop.id], cityId: KIN.id, city: "Kinshasa", commune: "Gombe" };
  const reload = (id: string) => prisma.order.findUniqueOrThrow({ where: { id } });
  /** Achat de deux boutiques d'une même ville, comme le fait le panier. */
  const buyCart = async () => {
    const missions = await planMissions(kinCart);
    const checkoutId = `c_mis_${Math.random().toString(36).slice(2, 10)}`;
    const ids = await tx(async (t) => {
      const first = await purchaseProduct(t, buyer.id, heavy.id, delivery, { checkoutId, mission: missionOption(missions, shop.id) });
      const second = await purchaseProduct(t, buyer.id, otherArticle.id, delivery, { checkoutId, mission: missionOption(missions, otherShop.id) });
      const list = [first.order.id, second.order.id];
      await recordCheckout(t, { checkoutId, buyerId: buyer.id, orderIds: list, fulfillmentType: "DELIVERY" });
      return list;
    });
    return { missions, checkoutId, a: await reload(ids[0]!), b: await reload(ids[1]!) };
  };
  const labelOf = async (orderId: string) =>
    prepareParcelLabel({ order: (await loadOrderForLabel(orderId))!, userId: seller.id, ready: true });

  await step("29. Deux boutiques de la ville : une mission, un livreur, un seul frais partagé", async () => {
    await prisma.courier.updateMany({ data: { isAvailable: false } });
    atA = await withAccount("cote-A", KIN.lat);
    atB = await withAccount("cote-B", KIN.lat + 0.03);
    const separate = await Promise.all(
      [shop.id, otherShop.id].map((shopId) => planDelivery({ shopId, ...delivery, city: "Kinshasa" })),
    );
    const apart = separate.reduce((sum, plan) => sum + plan.local!.shippingCents, 0);
    const { missions, checkoutId, a, b } = await buyCart();
    assert.equal(missions.length, 1, "une seule mission");
    assert.ok(a.missionId && a.missionId === b.missionId);
    assert.ok(a.courierId && a.courierId === b.courierId, "même livreur");
    const mission = await prisma.deliveryMission.findUniqueOrThrow({
      where: { id: a.missionId! },
      include: { assignments: true },
    });
    assert.equal(mission.checkoutId, checkoutId, "rattachée à la commande");
    assert.equal(mission.feeCents, a.shippingCents + b.shippingCents, "le frais unique est partagé");
    assert.equal(mission.assignments.length, 1);
    assert.ok(mission.feeCents < apart, `groupé ${mission.feeCents} < séparé ${apart}`);
  });

  await step("30. Retard trop long pour le client : deux missions, deux livreurs", async () => {
    process.env.DELIVERY_MAX_DETOUR_MIN = "0";
    try {
      const { missions, a, b } = await buyCart();
      assert.equal(missions.length, 2);
      assert.notEqual(a.missionId, b.missionId);
      assert.notEqual(a.courierId, b.courierId);
    } finally {
      delete process.env.DELIVERY_MAX_DETOUR_MIN;
    }
  });

  await step("31. Colis trop lourd pour le véhicule : ce livreur n'est pas proposé", async () => {
    await prisma.courier.update({ where: { id: atA.courierId }, data: { maxWeightGrams: 500, vehicleType: "VELO" } });
    try {
      const [mission] = await planMissions({ ...kinCart, shopIds: [shop.id], weights: { [shop.id]: 2000 } });
      assert.ok(mission);
      assert.notEqual(mission.courier?.courier.id, atA.courierId);
    } finally {
      await prisma.courier.update({ where: { id: atA.courierId }, data: { maxWeightGrams: null } });
    }
  });

  await step("32. Refus : un autre livreur reprend la mission, l'historique le garde", async () => {
    const { a, b } = await buyCart();
    const missionId = a.missionId!;
    const first = a.courierId!;
    const result = await refuseMission(accounts.get(first)!, missionId);
    assert.ok(result.reassigned);
    const [newA, newB] = [await reload(a.id), await reload(b.id)];
    const second = newA.courierId!;
    assert.notEqual(second, first);
    assert.equal(newB.courierId, second, "les deux boutiques suivent");
    const turns = await prisma.missionAssignment.findMany({ where: { missionId }, orderBy: { startedAt: "asc" } });
    assert.deepEqual(turns.map((turn) => [turn.courierId, turn.endReason]), [[first, "REFUSED"], [second, null]]);
    await assert.rejects(() => refuseMission(accounts.get(first)!, missionId), /introuvable/);
    await acceptMission(accounts.get(second)!, missionId);
    assert.ok((await prisma.deliveryMission.findUniqueOrThrow({ where: { id: missionId } })).acceptedAt);
  });

  await step("33. Transfert après retrait : le colis change de mains au scan du second livreur", async () => {
    const { a, b, checkoutId } = await buyCart();
    const missionId = a.missionId!;
    const first = a.courierId!;
    const other = first === atA.courierId ? atB : atA;
    const labelA = await labelOf(a.id);
    const labelB = await labelOf(b.id);
    const scanA = parcelQrPayload(labelA.token);
    await scanParcel({ userId: accounts.get(first)!, scan: scanA, confirm: true });
    await transferMission({ missionId, courierId: other.courierId, actorUserId: seller.id });
    assert.equal((await reload(a.id)).courierId, first, "le colis parti reste au premier");
    assert.equal((await reload(b.id)).courierId, other.courierId, "le colis en boutique change tout de suite");
    await assert.rejects(
      () => scanParcel({ userId: accounts.get(first)!, scan: parcelQrPayload(labelB.token), confirm: true }),
      /pas attribué/,
    );
    const view = await checkoutTracking(buyer.id, checkoutId);
    assert.equal(view.missions.length, 1);
    assert.equal(view.missions[0]!.parcels, 2);
    assert.equal(view.missions[0]!.collected, 1);
    assert.ok(view.missions[0]!.transferPending);
    assert.equal(view.missions[0]!.history.length, 2);
    assert.equal((await checkoutTracking(seller.id, checkoutId)).missions.length, 0, "à l'acheteur seul");
    await scanParcel({ userId: accounts.get(other.courierId)!, scan: scanA, confirm: true });
    assert.equal((await reload(a.id)).courierId, other.courierId);
    assert.ok(!(await checkoutTracking(buyer.id, checkoutId)).missions[0]!.transferPending);
  });

  await step("34. Une boutique annule : sa part du frais est rendue, l'autre reste", async () => {
    const { a, b } = await buyCart();
    const before = await usd(buyer.id);
    await tx((t) => cancelOrderByVendor(t, seller.id, a.id, "OUT_OF_STOCK"));
    // Le motif « rupture » retire l'article de la vente : remis pour la suite.
    await prisma.product.update({ where: { id: a.productId }, data: { quantity: 100, status: "ACTIVE" } });
    assert.equal((await usd(buyer.id)) - before, a.totalCents, "article et sa part de transport");
    const other = await reload(b.id);
    assert.equal(other.shippingCents, b.shippingCents);
    assert.equal(other.courierId, b.courierId);
  });

  await step("35. La relance rend la commande sans livreur à celui de sa mission", async () => {
    const { a, b } = await buyCart();
    await prisma.order.update({
      where: { id: b.id },
      data: { courierId: null, status: "PAID", deliveryLat: KIN.lat, deliveryLng: KIN.lng },
    });
    await runCourierRetryJob({ now: new Date(Date.now() + 10 * 60_000), limit: 200 });
    assert.equal((await reload(b.id)).courierId, a.courierId);
  });

  await step("36. Devise : le frais est converti ; un article en échec n'est pas « terminé »", async () => {
    assert.equal(deliveryCents(200, "USD"), 200);
    assert.equal(deliveryCents(200, "CDF", { fxCdfPerUsd: 2800 }), 560_000);
    assert.equal(checkoutProgress([{ status: "DELIVERED" }, { status: "FAILED" }]).status, "PARTIAL");
  });

  // ─── Collecte entre boutiques, envoi vers une autre ville ──────────
  await prisma.transportRate.updateMany({
    where: { mode: "BUS", route: { fromCityId: KIN.id, toCityId: LUB.id } },
    data: { minCents: 2000 },
  });
  const toLub = {
    fulfillmentType: "DELIVERY" as const,
    deliveryCityId: LUB.id,
    deliveryCity: "Lubumbashi",
    deliveryAddress: "Lubumbashi, adresse de test",
    contactPhone: "+243970000001",
    transportMode: "BUS" as const,
  };
  const lubCart = (groupTransport: boolean) =>
    planCart({
      items: [
        { quantity: 1, product: { shopId: shop.id, weightGrams: 2000 } },
        { quantity: 1, product: { shopId: otherShop.id, weightGrams: null } },
      ],
      to: { cityId: LUB.id, city: "Lubumbashi" },
      transportMode: "BUS",
      strict: true,
      groupTransport,
    });
  const buyGrouped = async () => {
    const plan = (await lubCart(true)).collects[0]!;
    assert.ok(plan, "collecte proposée");
    const checkoutId = `c_col_${Math.random().toString(36).slice(2, 10)}`;
    const before = await usd(buyer.id);
    const done = await tx(async (t) => {
      const first = await purchaseProduct(t, buyer.id, heavy.id, toLub, { checkoutId });
      const second = await purchaseProduct(t, buyer.id, otherArticle.id, toLub, { checkoutId });
      const orderIds = [first.order.id, second.order.id];
      const lead = await t.shop.findUniqueOrThrow({ where: { id: plan.lead.shopId } });
      const fee = await createCollectRun(t, plan, { buyerId: buyer.id, currency: "USD", shop: lead, orderIds });
      await recordCheckout(t, { checkoutId, buyerId: buyer.id, orderIds, fulfillmentType: "DELIVERY" });
      return { orderIds, fee };
    });
    const orders = await prisma.order.findMany({
      where: { id: { in: done.orderIds } },
      include: { handover: { include: { shipment: true } } },
    });
    const member = orders.find((row) => row.shopId !== plan.lead.shopId)!;
    const lead = orders.find((row) => row.shopId === plan.lead.shopId)!;
    return { plan, checkoutId, before, fee: done.fee, orders, member, lead };
  };

  await step("37. Deux boutiques vers une autre ville : une collecte, payée une fois, versée quand tout est reçu", async () => {
    await prisma.courier.updateMany({ where: { id: { in: [atA.courierId, atB.courierId] } }, data: { isAvailable: true } });
    assert.equal((await lubCart(false)).collects.length, 0, "ancien client : rien de nouveau débité");
    const { plan, checkoutId, before, fee, orders, member, lead } = await buyGrouped();
    assert.ok(fee > 0);
    const spent = orders.reduce((sum, row) => sum + row.totalCents, 0) + fee;
    assert.equal(before - (await usd(buyer.id)), spent);
    assert.equal(member.handover!.shipment!.leadId, lead.handover!.shipment!.id);
    const mission = await prisma.deliveryMission.findUniqueOrThrow({ where: { id: plan.id } });
    assert.equal(mission.kind, "COLLECT");
    assert.equal(mission.checkoutId, checkoutId);
    const label = await labelOf(member.id);
    const scan = parcelQrPayload(label.token);
    await assert.rejects(() => receiveCollected({ userId: seller.id, scan }), /pas encore scanné/);
    await scanParcel({ userId: accounts.get(mission.courierId!)!, scan, confirm: true });
    const received = await receiveCollected({ userId: seller.id, scan });
    assert.ok(received.complete, "collecte versée");
    assert.ok((await prisma.deliveryMission.findUniqueOrThrow({ where: { id: plan.id } })).releasedAt);
    await assert.rejects(() => receiveCollected({ userId: seller.id, scan }), /déjà enregistré/);
    const view = await checkoutTracking(buyer.id, checkoutId);
    assert.equal(view.missions[0]!.kind, "COLLECT");
    assert.equal(view.missions[0]!.status, "COMPLETED");
    assert.equal(view.shipments.length, 2);
  });

  await step("38. Collecte annulée avant le retrait : ses frais sont rendus avec l'article", async () => {
    const { plan, fee, member } = await buyGrouped();
    const before = await usd(buyer.id);
    await tx((t) => cancelOrderByVendor(t, seller.id, member.id, "OUT_OF_STOCK"));
    await prisma.product.update({ where: { id: member.productId }, data: { quantity: 100, status: "ACTIVE" } });
    assert.ok((await prisma.deliveryMission.findUniqueOrThrow({ where: { id: plan.id } })).refundedAt);
    assert.equal((await usd(buyer.id)) - before, member.totalCents + fee);
  });

  await step("45. Envoi groupé : le code d'une boutique ou le QR du panier vaut pour tout le colis", async () => {
    const { checkPickupCode } = await import("../src/lib/shipments/pickup-check");
    const { cartQrPayload } = await import("../src/lib/cart-handover");
    await prisma.courier.updateMany({ where: { id: { in: [atA.courierId, atB.courierId] } }, data: { isAvailable: true } });
    const { plan, checkoutId, member, lead } = await buyGrouped();
    const mission = await prisma.deliveryMission.findUniqueOrThrow({ where: { id: plan.id } });
    const scan = parcelQrPayload((await labelOf(member.id)).token);
    await scanParcel({ userId: accounts.get(mission.courierId!)!, scan, confirm: true });
    await receiveCollected({ userId: seller.id, scan });

    const id = lead.handover!.shipment!.id;
    const bus = (await service.getShipment(seller.id, id)).options.find((o) => o.mode === "BUS")!;
    const quoted = await service.proposeQuote(asShop(id), {
      rateId: bus.rateId,
      parcels: [{ weightGrams: 4000 }],
      manualCents: null,
      customsCents: null,
      feesCents: 0,
      feesLabel: null,
      note: null,
    });
    await accept(id, quoted.quote!);
    const orderIds = [lead.id, member.id];
    for (const orderId of orderIds) {
      await prisma.parcelLabel.upsert({
        where: { orderId },
        update: { readyAt: new Date() },
        create: { orderId, token: `${tag}-${orderId}`, code: `${tag}-${orderId}-ref`, readyByUserId: seller.id, readyAt: new Date() },
      });
    }
    await service.handOver(asShop(id), { reference: null, note: null });
    await partnerReceive(asPartner(id), { note: null });

    const { code } = await prisma.shopHandover.findUniqueOrThrow({ where: { id: member.handoverId! } });
    await checkPickupCode(asPartner(id), { code, qrPayload: null });
    const statuses = async () =>
      (await prisma.order.findMany({ where: { id: { in: orderIds } }, select: { status: true } })).map((row) => row.status);
    assert.deepEqual(await statuses(), ["AWAITING_CONFIRM", "AWAITING_CONFIRM"]);
    await checkPickupCode(asPartner(id), { code: null, qrPayload: cartQrPayload(checkoutId) });
    await assert.rejects(
      checkPickupCode(asPartner(id), { code: null, qrPayload: cartQrPayload("c_autre_panier") }),
      /pas celui de ce colis/,
    );
    await service.confirmReceived(asBuyer(id));
    assert.deepEqual(await statuses(), ["DELIVERED", "DELIVERED"]);
  });

  // ─── Plusieurs sociétés : tour de rôle selon la zone ───────────────
  const gombeZone = await prisma.deliveryZone.findUniqueOrThrow({
    where: { cityId_commune: { cityId: KIN.id, commune: "Gombe" } },
  });
  const rivals: { id: string; courierId: string }[] = [];
  const inZone = async (courierId: string) =>
    prisma.courierZone.create({ data: { courierId, zoneId: gombeZone.id } });
  const takenBy = async (buyerId: string) =>
    (await tx((t) => purchaseProduct(t, buyerId, heavy.id, delivery))).order;

  await step("39. Trois sociétés dans la zone : les courses tournent ; hors zone et trop loin attendent", async () => {
    await prisma.courier.updateMany({ data: { isAvailable: false } });
    for (const [i, name] of ["tour-1", "tour-2", "tour-3"].entries()) {
      const c = await withAccount(name, KIN.lat + 0.001 * i);
      await inZone(c.courierId);
      rivals.push(c);
    }
    const outside = await withAccount("hors-zone", KIN.lat);
    const remote = await withAccount("tres-loin", KIN.lat + 0.2);
    await inZone(remote.courierId);
    const got: (string | null)[] = [];
    for (let i = 0; i < 6; i += 1) got.push((await takenBy(buyer.id)).courierId);
    assert.deepEqual(
      rivals.map((c) => got.filter((id) => id === c.courierId).length),
      [2, 2, 2],
    );
    assert.ok(!got.includes(outside.courierId) && !got.includes(remote.courierId));
  });

  await step("41. Livraison échouée dans une autre ville : seul le point de retrait reprend le colis", async () => {
    const { applyCourierAction, authorizeReturn, confirmReturn } = await import("../src/lib/delivery/service");
    const { assignCourier, requestDelivery } = await import("../src/lib/shipments/last-mile");
    const zone = { commune: "Lubumbashi", cityId: LUB.id, kind: "CENTER" as const, baseCents: 200, ratePerKmCents: 50, isActive: true };
    await prisma.deliveryZone.upsert({
      where: { cityId_commune: { cityId: LUB.id, commune: "Lubumbashi" } },
      create: { ...zone, name: "Lubumbashi (test logistique)", centerLat: LUB.lat, centerLng: LUB.lng },
      update: zone,
    });
    const rider = await mkUser("livreur-lub");
    const courier = await prisma.courier.create({
      data: { userId: rider.id, name: `${tag} livreur-lub`, phone: "+243970000004", companyId: company.id, lat: LUB.lat, lng: LUB.lng, isAvailable: true },
    });
    const { order: sent, shipment } = await order(heavy.id, LUB, "PLANE");
    const id = shipment!.id;
    await accept(id, (await quoteFor(id, "PLANE", 2000)).quote!);
    await handOver(id);
    await partnerReceive(asPartner(id), { note: null });
    const { offer } = await service.getShipment(buyer.id, id);
    assert.ok(offer, "livraison à domicile proposée");
    await requestDelivery(asBuyer(id), { cents: offer.cents, currency: offer.currency });
    await assignCourier(asPartner(id), { courierId: courier.id });
    await prisma.parcelLabel.update({ where: { orderId: sent.id }, data: { scannedAt: new Date(), scannedByCourierId: courier.id } });
    const act = (action: "accept" | "pickup" | "start" | "fail" | "return", incidentType?: string) =>
      applyCourierAction({ userId: rider.id, orderId: sent.id, action, incidentType });
    for (const action of ["accept", "pickup", "start"] as const) await act(action);
    await act("fail", "CUSTOMER_ABSENT");
    await act("return");
    const seen = async (userId: string) => (await service.getShipment(userId, id)).comingBack;
    assert.deepEqual(await seen(owner.id), { orderIds: [sent.id], asked: [sent.id], authorized: false });
    assert.equal(await seen(buyer.id), null);
    // La boutique d'origine n'a pas le colis : elle ne peut ni accepter ni confirmer.
    await assert.rejects(authorizeReturn(seller.id, sent.id), /Accès refusé/);
    await assert.rejects(confirmReturn(seller.id, sent.id), /Accès refusé/);
    await Promise.all([1, 2, 3].map(() => authorizeReturn(owner.id, sent.id)));
    const lines = await prisma.deliveryEvent.count({
      where: { orderId: sent.id, meta: { path: ["action"], equals: "return_authorized" } },
    });
    assert.equal(lines, 1, "un seul accord pour trois appuis");
    assert.equal((await seen(owner.id))?.authorized, true);
    assert.equal((await service.getShipment(owner.id, id)).status, "DELIVERING", "rien n'est clos avant la réception");
    await confirmReturn(owner.id, sent.id);
    assert.equal(await seen(owner.id), null);
    assert.equal((await service.getShipment(owner.id, id)).status, "TO_DELIVER", "au point de retrait, à relivrer");
    const told = (userId: string, key: string) =>
      prisma.notificationJob.count({ where: { userId, dedupeKey: { startsWith: `${key}:${sent.id}` } } });
    assert.equal(await told(owner.id, "return-declared"), 1);
    assert.equal(await told(seller.id, "return-declared"), 0);
    assert.equal(await told(rider.id, "return-ok"), 1);
    await prisma.courier.update({ where: { id: courier.id }, data: { isAvailable: false } });
  });

  await step("40. La société annoncée reste la même jusqu'au paiement, puis le tour reprend", async () => {
    const quoted = await quoteShipping({
      shopId: shop.id,
      cityId: KIN.id,
      city: "Kinshasa",
      commune: "Gombe",
      buyerId: buyer.id,
      holdPrice: true,
    });
    const other = await mkUser("client2", 100_000);
    assert.equal((await takenBy(other.id)).deliveryCompanyId, quoted.deliveryCompanyId, "c'était son tour");
    assert.equal((await takenBy(buyer.id)).deliveryCompanyId, quoted.deliveryCompanyId, "prix annoncé gardé");
    assert.equal(await prisma.deliveryQuoteHold.count({ where: { buyerId: buyer.id, shopId: shop.id } }), 0);
  });

  // ─── Retrait chez le partenaire : code du client, problème, perte ───
  const status = async (orderId: string) =>
    (await prisma.order.findUniqueOrThrow({ where: { id: orderId }, select: { status: true } })).status;
  /** Commande par avion, payée, partie et reçue par le partenaire de Lubumbashi. */
  const atDepot = async (productId: string, received = true) => {
    const { order: sent, shipment } = await order(productId, LUB, "PLANE");
    const id = shipment!.id;
    await accept(id, (await quoteFor(id, "PLANE", 2000)).quote!);
    await handOver(id);
    if (received) await partnerReceive(asPartner(id), { note: null });
    return { sent, id };
  };

  await step("42. Retrait : le partenaire vérifie le code du client avant de remettre le colis", async () => {
    const { checkPickupCode } = await import("../src/lib/shipments/pickup-check");
    const { declareLoss } = await import("../src/lib/delivery/loss");
    const { sent, id } = await atDepot(heavy.id);
    const { code, qrPayload } = (await service.getShipment(buyer.id, id)).pickupCode!;
    for (const other of [owner.id, seller.id]) {
      assert.equal((await service.getShipment(other, id)).pickupCode, null, "code réservé au client");
    }
    const label = await prisma.parcelLabel.findFirstOrThrow({ where: { orderId: sent.id } });
    await assert.rejects(checkPickupCode(asPartner(id), { code: label.code, qrPayload: null }), /pas celui de ce colis/);
    await assert.rejects(checkPickupCode(asPartner(id), { code: "CS-000000", qrPayload: null }), /pas celui de ce colis/);
    await assert.rejects(checkPickupCode(asShop(id), { code, qrPayload: null }), /Accès refusé/);
    await assert.rejects(checkPickupCode(asBuyer(id), { code, qrPayload: null }), /Accès refusé/);
    assert.equal(await status(sent.id), "OUT_FOR_DELIVERY", "un mauvais code ne change rien");

    // Saisi à la main : sans « CS », en minuscules, avec une espace.
    const typed = code.slice(3).toLowerCase().replace(/^(...)/, "$1 ");
    const checked = await checkPickupCode(asPartner(id), { code: typed, qrPayload: null });
    assert.equal(checked.codeChecked, true);
    assert.ok(!checked.actions.includes("assign_courier"));
    assert.equal(await status(sent.id), "AWAITING_CONFIRM");
    await checkPickupCode(asPartner(id), { code: null, qrPayload });
    assert.equal(await events(id, "CODE_CHECKED"), 1, "un second scan ne fait rien");
    assert.ok(!(await service.getShipment(buyer.id, id)).actions.includes("request_delivery"));
    await assert.rejects(
      declareLoss({ userId: owner.id, companyId: company.id, orderId: sent.id, type: "LOST", note: "Après remise" }),
      /ne peut pas être déclaré/,
    );
    const paidBefore = await usd(seller.id);
    assert.equal((await service.confirmReceived(asBuyer(id))).status, "RECEIVED");
    assert.ok((await usd(seller.id)) > paidBefore, "la boutique est payée à la confirmation");
  });

  await step("43. Problème au retrait : vérification annulée ; non conforme, l'article seul est rendu", async () => {
    const { checkPickupCode, reportIssue } = await import("../src/lib/shipments/pickup-check");
    const robe = await article(`${tag} robe`, 2000);
    const before = await usd(buyer.id);
    const { sent, id } = await atDepot(robe.id);
    const { code } = (await service.getShipment(buyer.id, id)).pickupCode!;
    await checkPickupCode(asPartner(id), { code, qrPayload: null });
    const refund = () => tx((t) => cancelOrderByVendor(t, seller.id, sent.id, "OUT_OF_STOCK"));
    await assert.rejects(refund(), /vérifié au retrait|annulation impossible/);

    const issue = { type: "NOT_AS_ORDERED" as const, wish: "REFUND" as const, note: "Mauvaise couleur reçue" };
    await assert.rejects(reportIssue(asPartner(id), issue), /Accès refusé/);
    const reported = await reportIssue(asBuyer(id), issue);
    assert.match(reported.issue!.note, /Non conforme.*Remboursement demandé/);
    assert.equal(reported.codeChecked, false);
    for (const action of ["request_delivery", "report_issue"] as const) assert.ok(!reported.actions.includes(action), action);
    assert.equal(await status(sent.id), "OUT_FOR_DELIVERY");
    assert.equal(
      await prisma.deliveryComplaint.count({ where: { orderId: sent.id, reason: "NOT_AS_ORDERED", companyId: company.id } }),
      1,
    );
    await assert.rejects(reportIssue(asBuyer(id), issue), /déjà enregistré/);
    assert.ok((await service.getShipment(seller.id, id)).issue, "la boutique le voit");

    await refund();
    assert.equal(await usd(buyer.id), before - 400, "article rendu, transport déjà effectué non rendu");
    assert.equal((await service.getShipment(buyer.id, id)).status, "CANCELLED");
  });

  const loseAtDepot = async (productId: string, note: string) => {
    const { declareLoss, settleLoss, lossEligibleOrders } = await import("../src/lib/delivery/loss");
    const way = await atDepot(productId, false);
    const listed = async () => (await lossEligibleOrders(company.id)).find((row) => row.id === way.sent.id);
    assert.equal(await listed(), undefined, "pas encore chez le partenaire");
    await partnerReceive(asPartner(way.id), { note: null });
    assert.equal((await listed())?.courier, "au point de retrait");
    const claim = await declareLoss({ userId: owner.id, companyId: company.id, orderId: way.sent.id, type: "DAMAGED", note });
    const closed = await service.getShipment(buyer.id, way.id);
    assert.equal(closed.status, "CANCELLED", "plus rien à remettre");
    assert.ok(!closed.actions.includes("receive"));
    assert.equal(await events(way.id, "LOSS_DECLARED"), 1);
    await assert.rejects(service.confirmReceived(asBuyer(way.id)), /Action impossible/);
    const settle = (reference?: string) => settleLoss(claim.id, reference ? { reference } : undefined);
    return { ...way, claim, settle };
  };

  await step("44. Colis abîmé chez le partenaire : renvoyé sans repayer le transport", async () => {
    const { checkPickupCode } = await import("../src/lib/shipments/pickup-check");
    const lost = await loseAtDepot(heavy.id, "Carton écrasé au dépôt");
    const [buyerBefore, sellerBefore] = [await usd(buyer.id), await usd(seller.id)];
    assert.equal(await lost.settle(), "INVOICED", "société sans solde : facturée");
    assert.equal(await lost.settle(`${tag}-facture-44`), "REPLACED");
    assert.equal(await usd(buyer.id), buyerBefore, "rien à rembourser : l'article repart");
    assert.ok((await usd(seller.id)) > sellerBefore, "la boutique est payée pour l'article perdu");

    const { replacementOrderId } = await prisma.lossClaim.findUniqueOrThrow({ where: { id: lost.claim.id } });
    const again = await prisma.order.findUniqueOrThrow({
      where: { id: replacementOrderId! },
      select: { id: true, shippingCents: true, handover: { select: { shipment: { select: { id: true } } } } },
    });
    assert.equal(again.shippingCents, 0);
    const id = again.handover!.shipment!.id;
    const forShop = await service.getShipment(seller.id, id);
    assert.equal(forShop.status, "READY");
    assert.equal(forShop.freeRun, true);
    assert.ok(forShop.actions.includes("hand_over"));
    assert.ok(!forShop.actions.includes("quote"), "aucun prix à faire payer une deuxième fois");
    const { rateId } = await prisma.shipmentQuote.findFirstOrThrow({ where: { shipmentId: lost.id } });
    const price = { rateId: rateId!, parcels: [{ weightGrams: 2000 }], manualCents: null, customsCents: null, feesCents: 0, feesLabel: null, note: null };
    await assert.rejects(service.proposeQuote(asShop(id), price), /aucun transport à faire payer/);
    assert.ok(forShop.partner, "la même société refait la course");

    await handOver(id);
    await partnerReceive(asPartner(id), { note: null });
    const { code } = (await service.getShipment(buyer.id, id)).pickupCode!;
    await checkPickupCode(asPartner(id), { code, qrPayload: null });
    await service.confirmReceived(asBuyer(id));
    assert.equal(await status(again.id), "DELIVERED");
    assert.equal(await usd(buyer.id), buyerBefore, "le client n'a rien repayé");
  });

  await step("46. Colis abîmé sans stock pour le renvoyer : article remboursé, pas le transport", async () => {
    const last = await prisma.product.create({
      data: { shopId: shop.id, title: `${tag} unique`, priceCents: 1000, quantity: 1, category: `${tag}-unique`, status: "ACTIVE", weightGrams: 2000 },
    });
    const lost = await loseAtDepot(last.id, "Dernier exemplaire écrasé");
    const buyerBefore = await usd(buyer.id);
    assert.equal(await lost.settle(), "INVOICED");
    assert.equal(await usd(buyer.id), buyerBefore + 1000, "article remboursé, pas le transport");
    assert.equal(await lost.settle(`${tag}-facture-46`), "REFUNDED");
    assert.equal(await usd(buyer.id), buyerBefore + 1000, "remboursé une seule fois");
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
