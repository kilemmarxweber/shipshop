/**
 * Envois d'une même ville vers la même destination : un livreur collecte les
 * colis des autres boutiques et les dépose chez l'une d'elles, qui pèse,
 * expédie et encaisse le transport pour toutes. Les frais de collecte sont
 * payés avec la commande, gardés, puis versés quand tout est reçu.
 *
 * Regroupé seulement si la collecte coûte moins que les frais de transport
 * évités.
 */
import { randomUUID } from "node:crypto";
import { debitBuyerWallet } from "@/lib/checkout";
import { proposeCouriers, type CourierProposal } from "@/lib/courier-match";
import { renderDeliveryMessage } from "@/lib/delivery/messages";
import { parseParcelScan } from "@/lib/delivery/parcel";
import { courierForUser, DeliveryError } from "@/lib/delivery/service";
import { deliveryCents, parseCurrency, shopFxRates, toUsdCents } from "@/lib/money";
import { enqueueNotificationSafe } from "@/lib/notify/engine";
import { prisma, withDbRetry } from "@/lib/prisma";
import { companyRates, haversineKm } from "@/lib/shipping";
import { addShipmentEvent, releaseCollectRun, type Tx } from "@/lib/shipments/money";
import { canStaffShop } from "@/lib/shop-access";
import { cargoCost, type TransportMode } from "@/lib/transport/rules";
import type { TransportEstimate } from "@/lib/transport/service";
import { normalizeUserLocale } from "@/lib/user-locale";
import { mediaCoverUrl } from "@/lib/media";

export type CollectCandidate = {
  shopId: string;
  trip: TransportEstimate;
  mode: TransportMode;
  /** 0 : poids inconnu. */
  weightGrams: number;
};

export type CollectShop = { shopId: string; name: string; lat: number; lng: number };

export type CollectPlan = {
  id: string;
  /** Boutiques à collecter, dans l'ordre, puis `lead` qui expédie pour toutes. */
  members: CollectShop[];
  lead: CollectShop;
  fromCityId: string;
  fromCity: string;
  toCity: string;
  courier: CourierProposal;
  distanceKm: number;
  feeUsdCents: number;
  savingUsdCents: number;
};

const kmBetween = (a: CollectShop, b: CollectShop) => haversineKm(a.lat, a.lng, b.lat, b.lng);

/** Chaque boutique à tour de rôle comme point de dépôt : on garde le trajet le plus court. */
function shortestCollect(shops: CollectShop[]) {
  let best: { members: CollectShop[]; lead: CollectShop; km: number } | null = null;
  for (const lead of shops) {
    // Toujours vers la boutique la plus proche, en finissant au dépôt.
    const left = shops.filter((shop) => shop !== lead).sort((a, b) => kmBetween(b, lead) - kmBetween(a, lead));
    const members = [left.shift()!];
    while (left.length) {
      const last = members[members.length - 1]!;
      left.sort((a, b) => kmBetween(last, a) - kmBetween(last, b));
      members.push(left.shift()!);
    }
    const km = [...members, lead].reduce((sum, shop, i, all) => sum + (all[i + 1] ? kmBetween(shop, all[i + 1]!) : 0), 0);
    if (!best || km < best.km) best = { members, lead, km };
  }
  return best!;
}

/** Transport évité en expédiant ensemble, en centimes USD. */
function savingOf(rows: CollectCandidate[]) {
  const option = rows[0]!.trip.options.find((row) => row.mode === rows[0]!.mode);
  // Sur devis : rien à comparer.
  if (!option || option.pricePerKgCents == null) return 0;
  const cost = (grams: number) => cargoCost([{ weightGrams: grams }], option)!.amountCents;
  const known = rows.every((row) => row.weightGrams > 0);
  const cargo = known
    ? rows.reduce((sum, row) => sum + cost(row.weightGrams), 0) - cost(rows.reduce((sum, row) => sum + row.weightGrams, 0))
    : // Poids inconnu : colis supposés sous le minimum facturé.
      (rows.length - 1) * option.minCents;
  const customs = (rows.length - 1) * (option.customsCents ?? 0);
  return toUsdCents(cargo + customs, option.currency);
}

export async function planCollects(candidates: CollectCandidate[]): Promise<CollectPlan[]> {
  const groups = new Map<string, CollectCandidate[]>();
  for (const row of candidates) {
    const key = `${row.trip.from.id}>${row.trip.to.id}>${row.mode}`;
    groups.set(key, [...(groups.get(key) ?? []), row]);
  }
  const plans: CollectPlan[] = [];
  for (const rows of groups.values()) {
    if (rows.length < 2) continue;
    const savingUsdCents = savingOf(rows);
    if (savingUsdCents <= 0) continue;
    const fromCityId = rows[0]!.trip.from.id;
    const rates = await companyRates(fromCityId);
    if (!rates.length) continue;
    const shops = await withDbRetry(() =>
      prisma.shop.findMany({
        where: { id: { in: rows.map((row) => row.shopId) }, ownerUserId: { not: null } },
        select: { id: true, name: true, lat: true, lng: true },
      }),
    );
    if (shops.length !== rows.length) continue;
    const route = shortestCollect(shops.map((shop) => ({ shopId: shop.id, name: shop.name, lat: shop.lat, lng: shop.lng })));
    const grams = rows.reduce((sum, row) => sum + row.weightGrams, 0);
    const [courier] = await proposeCouriers({
      destLat: route.lead.lat,
      destLng: route.lead.lng,
      shopId: route.members[0]!.shopId,
      companyIds: rates.map((rate) => rate.companyId),
      weightGrams: grams,
      withAccount: true,
      limit: 1,
    });
    const rate = courier && rates.find((row) => row.companyId === courier.courier.companyId);
    if (!courier || !rate) continue;
    const feeUsdCents = rate.baseCents + Math.ceil(Math.max(0.5, route.km)) * rate.ratePerKmCents;
    if (feeUsdCents >= savingUsdCents) continue;
    plans.push({
      id: randomUUID(),
      members: route.members,
      lead: route.lead,
      fromCityId,
      fromCity: rows[0]!.trip.from.name,
      toCity: rows[0]!.trip.to.name,
      courier,
      distanceKm: Math.round(route.km * 10) / 10,
      feeUsdCents,
      savingUsdCents,
    });
  }
  return plans;
}

/**
 * Au paiement, après l'achat des articles : débite la collecte, crée sa mission
 * et rattache les expéditions à celle de la boutique qui expédie. Renvoie le
 * montant débité (0 si le groupement n'est plus possible).
 */
export async function createCollectRun(
  tx: Tx,
  plan: CollectPlan,
  input: { buyerId: string; currency: string; shop: { fxCdfPerUsd: number; fxKwPerUsd: number }; orderIds: string[] },
) {
  const orders = await tx.order.findMany({
    where: { id: { in: input.orderIds }, buyerId: input.buyerId },
    select: { id: true, shopId: true, status: true, handoverId: true, handover: { select: { shipment: { select: { id: true } } } } },
  });
  const shipmentOf = (shopId: string) => orders.find((row) => row.shopId === shopId)?.handover?.shipment?.id;
  const leadShipment = shipmentOf(plan.lead.shopId);
  const members = plan.members.filter((shop) => shipmentOf(shop.shopId));
  if (!leadShipment || members.length !== plan.members.length) return 0;
  const memberOrders = orders.filter((row) => members.some((shop) => shop.shopId === row.shopId));

  const currency = parseCurrency(input.currency);
  const fee = deliveryCents(plan.feeUsdCents, currency, input.shop);
  await debitBuyerWallet(tx, {
    buyerId: input.buyerId,
    currency,
    shopFx: shopFxRates(input.shop),
    totalCents: fee,
    fxRef: `FX-COL-${plan.id.slice(0, 8)}`,
    paymentRef: `COL-PAY-${plan.id}`,
    metadata: { transport: "COLLECT_PAID", missionId: plan.id, shopId: plan.lead.shopId },
  });
  const { courier } = plan.courier;
  await tx.deliveryMission.create({
    data: {
      id: plan.id,
      kind: "COLLECT",
      buyerId: input.buyerId,
      courierId: courier.id,
      cityId: plan.fromCityId,
      stops: [...members, plan.lead],
      feeCents: fee,
      currency,
      distanceKm: plan.distanceKm,
      etaMinutes: plan.courier.eta.etaMinutes,
      assignments: { create: { courierId: courier.id, courierName: courier.name } },
    },
  });
  await tx.order.updateMany({
    where: { id: { in: memberOrders.map((row) => row.id) } },
    data: { collectMissionId: plan.id },
  });
  await tx.shipment.updateMany({
    where: { id: { in: members.map((shop) => shipmentOf(shop.shopId)!) } },
    data: { leadId: leadShipment },
  });
  await addShipmentEvent(tx, {
    shipmentId: leadShipment,
    type: "GROUPED",
    note: `Collecte : ${members.map((shop) => shop.name).join(", ")} → ${plan.lead.name}`,
  });
  await tx.deliveryEvent.createMany({
    data: memberOrders.map((row) => ({
      orderId: row.id,
      status: row.status,
      note: `Envoi groupé : un livreur porte le colis à ${plan.lead.name}, qui l'expédie`,
      actorUserId: input.buyerId,
    })),
  });
  return fee;
}

/** Cloche et push « Nouvelle course » au livreur d'une collecte. */
export async function notifyCollectRun(missionId: string) {
  const mission = await withDbRetry(() =>
    prisma.deliveryMission.findUnique({
      where: { id: missionId },
      select: {
        id: true,
        stops: true,
        courier: { select: { id: true, user: { select: { id: true, locale: true } } } },
        collectOrders: { take: 1, select: { product: { select: { title: true } } } },
      },
    }),
  );
  const user = mission?.courier?.user;
  const shop = (mission?.stops as CollectShop[] | undefined)?.[0]?.name;
  if (!mission || !user || !shop) return;
  const msg = renderDeliveryMessage(
    "COURIER_NEW_JOB",
    { shop, product: mission.collectOrders[0]?.product.title ?? "colis" },
    normalizeUserLocale(user.locale),
  );
  await enqueueNotificationSafe({
    userId: user.id,
    eventType: "COURIER_NEW_JOB",
    category: "delivery",
    priority: "high",
    title: msg.title,
    body: msg.body,
    href: "/courier",
    data: { missionId: mission.id },
    dedupeKey: `dlv-collect:${mission.id}:${mission.courier!.id}`,
  });
}

// ─── Scans ───────────────────────────────────────────────────────

const collectLabel = {
  id: true,
  code: true,
  readyAt: true,
  collectedAt: true,
  depositedAt: true,
  groupId: true,
  order: {
    select: {
      id: true,
      status: true,
      quantity: true,
      product: { select: { title: true, images: true } },
      shop: { select: { name: true } },
      buyer: { select: { name: true } },
      collectMission: { select: { id: true, courierId: true, stops: true, refundedAt: true } },
    },
  },
} as const;

const CLOSED = ["CANCELLED", "REFUNDED"];

/** Le colis scanné, avec ceux emballés avec lui. */
async function labelsFor(scan: string) {
  const parsed = parseParcelScan(scan);
  if (!parsed || parsed.kind === "handover") return null;
  const label = await withDbRetry(() =>
    prisma.parcelLabel.findUnique({
      where: parsed.kind === "token" ? { token: parsed.token } : { code: parsed.code },
      select: collectLabel,
    }),
  );
  if (!label) return null;
  const all = label.groupId
    ? await withDbRetry(() => prisma.parcelLabel.findMany({ where: { groupId: label.groupId }, select: collectLabel }))
    : [label];
  return { label, members: all.filter((row) => !CLOSED.includes(row.order.status)) };
}

/**
 * Le livreur scanne l'étiquette chez une boutique à collecter. Null : ce colis
 * n'est pas d'une collecte confiée à ce livreur.
 */
export async function collectScan(input: { userId: string; scan: string; confirm: boolean }) {
  const found = await labelsFor(input.scan);
  const mission = found?.label.order.collectMission;
  if (!found || !mission) return null;
  const courier = await courierForUser(input.userId);
  if (mission.courierId !== courier.id || mission.refundedAt) return null;
  const { label, members } = found;
  if (!members.length) throw new DeliveryError("Commande annulée : ne prenez pas ce colis", 409, "ORDER_CANCELLED");
  if (members.every((row) => row.collectedAt)) {
    throw new DeliveryError("Ce colis a déjà été récupéré", 409, "ALREADY_PICKED_UP", {
      byYou: true,
      orderId: label.order.id,
    });
  }
  if (members.some((row) => !row.readyAt)) {
    throw new DeliveryError("Le Business n'a pas encore indiqué que le colis est prêt", 409, "NOT_READY");
  }
  const stops = mission.stops as CollectShop[];
  const lead = stops[stops.length - 1]!;
  const summary = {
    orderId: label.order.id,
    reference: label.order.id.slice(-8).toUpperCase(),
    parcelCode: label.code,
    shopName: label.order.shop.name,
    product: { title: label.order.product.title, image: mediaCoverUrl(label.order.product.images) },
    quantity: members.reduce((sum, row) => sum + row.order.quantity, 0),
    items: members.map((row) => ({ title: row.order.product.title, quantity: row.order.quantity })),
    destination: `À déposer chez ${lead.name}`,
    buyerFirstName: label.order.buyer.name?.trim().split(/\s+/)[0] ?? null,
  };
  if (!input.confirm) return { step: "verify" as const, parcel: summary };

  const now = new Date();
  await prisma.$transaction(async (tx) => {
    const claimed = await tx.parcelLabel.updateMany({
      where: { id: { in: members.map((row) => row.id) }, collectedAt: null },
      data: { collectedAt: now },
    });
    if (claimed.count === 0) throw new DeliveryError("Ce colis a déjà été récupéré", 409, "ALREADY_PICKED_UP");
    await tx.deliveryEvent.createMany({
      data: members.map((row) => ({
        orderId: row.order.id,
        status: row.order.status as never,
        note: `${courier.name} a pris le colis à ${row.order.shop.name}, pour ${lead.name}`,
        actorUserId: input.userId,
      })),
    });
  });
  return { step: "confirmed" as const, parcel: summary };
}

/**
 * La boutique qui expédie scanne un colis apporté par le livreur. Quand tous
 * sont là, la collecte est versée au livreur.
 */
export async function receiveCollected(input: { userId: string; scan: string }) {
  const found = await labelsFor(input.scan);
  const mission = found?.label.order.collectMission;
  const stops = (mission?.stops ?? []) as CollectShop[];
  const lead = stops[stops.length - 1];
  // Même réponse pour tout colis qui n'est pas attendu ici.
  if (!found || !mission || !lead || !(await canStaffShop(input.userId, lead.shopId))) {
    throw new DeliveryError("Ce colis n'est pas attendu par votre Business", 404, "PARCEL_UNKNOWN");
  }
  const { label, members } = found;
  if (!members.length) throw new DeliveryError("Commande annulée : ne prenez pas ce colis", 409, "ORDER_CANCELLED");
  if (members.every((row) => row.depositedAt)) {
    throw new DeliveryError("Ce colis est déjà enregistré", 409, "ALREADY_RECEIVED");
  }
  if (members.some((row) => !row.collectedAt)) {
    throw new DeliveryError("Le livreur ne l'a pas encore scanné au Business de départ", 409, "NOT_COLLECTED");
  }
  const leadOrder = await withDbRetry(() =>
    prisma.order.findFirst({
      where: { collectMissionId: mission.id },
      select: { handover: { select: { shipment: { select: { leadId: true } } } } },
    }),
  );
  const leadShipmentId = leadOrder?.handover?.shipment?.leadId;
  const released = await prisma.$transaction(async (tx) => {
    const claimed = await tx.parcelLabel.updateMany({
      where: { id: { in: members.map((row) => row.id) }, depositedAt: null },
      data: { depositedAt: new Date() },
    });
    if (claimed.count === 0) throw new DeliveryError("Ce colis est déjà enregistré", 409, "ALREADY_RECEIVED");
    await tx.deliveryEvent.createMany({
      data: members.map((row) => ({
        orderId: row.order.id,
        status: row.order.status as never,
        note: `Colis reçu par ${lead.name}, qui l'expédie`,
        actorUserId: input.userId,
      })),
    });
    if (leadShipmentId) {
      await addShipmentEvent(tx, {
        shipmentId: leadShipmentId,
        type: "COLLECT_RECEIVED",
        actorUserId: input.userId,
        note: label.order.shop.name,
      });
    }
    return releaseCollectRun(tx, mission.id);
  });
  return {
    from: label.order.shop.name,
    items: members.map((row) => ({ title: row.order.product.title, quantity: row.order.quantity })),
    complete: released,
  };
}
