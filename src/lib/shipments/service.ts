/**
 * Expéditions entre villes : lecture et actions.
 *
 * Toute action verrouille l'expédition, relit son état puis vérifie le droit et
 * l'étape (`rules.ts`) : un double clic ou deux personnes en même temps ne
 * peuvent ni débiter deux fois, ni sauter une étape. Le prix est toujours
 * calculé ici, à partir du tarif enregistré ; la boutique ne saisit un montant
 * que pour un tarif « sur devis », et le client doit l'accepter.
 */
import type { Prisma } from "@/generated/prisma/client";
import { debitBuyerWallet } from "@/lib/checkout";
import { notifyOrderEvent } from "@/lib/messaging/notify";
import { formatMoney, parseCurrency, shopFxRates } from "@/lib/money";
import { scheduleNotice } from "@/lib/notify/order-notices";
import { confirmReceiptInTx } from "@/lib/order-receipt";
import { writeAudit, type AuditCtx } from "@/lib/payments/ledger";
import { reachablePhone } from "@/lib/phone";
import { prisma, withDbRetry } from "@/lib/prisma";
import { estimateWeight } from "@/lib/product-measures";
import { assertCanManageShop, managedShopsWhere } from "@/lib/shop-access";
import { authorizedReturns } from "@/lib/delivery/return-authorization";
import { STAGE_LABEL_FR, currentStage } from "@/lib/delivery/stages";
import {
  addShipmentEvent,
  lockShipment,
  mirrorGroup,
  payTransportToShop,
  refundFinalDelivery,
  refundTransport,
  type Tx,
} from "@/lib/shipments/money";
import { notifyShipment } from "@/lib/shipments/notices";
import { cityPartners, courierChoices, deliveryOffer, pickPartner, type LastMile } from "@/lib/shipments/partner";
import {
  allowedActions,
  blockedBy,
  canAct,
  courierFacts,
  OPEN_SHIPMENTS,
  openIssue,
  paidCents,
  PARTNER_STATUSES,
  quoteTotal,
  restingStatus,
  roleCan,
  SHIPMENT_EVENTS,
  SHIPMENT_STATUS_LABEL,
  type ShipmentAction,
  type ShipmentActor,
  type ShipmentEventType,
  type ShipmentFacts,
  type ShipmentRole,
  type ShipmentStatus,
  type ShipmentView,
} from "@/lib/shipments/rules";
import { billableGrams, MODE_LABEL, totalGrams, type Parcel } from "@/lib/transport/rules";
import { estimateTransport } from "@/lib/transport/service";
import { mediaCoverUrl } from "@/lib/media";

export class ShipmentError extends Error {
  constructor(
    readonly status: 400 | 403 | 404 | 409 | 429,
    message: string,
  ) {
    super(message);
    this.name = "ShipmentError";
  }
}

const CLOSED_ORDERS = ["CANCELLED", "REFUNDED"] as const;

const ORDERS = {
  orderBy: { createdAt: "asc" },
  select: {
    id: true,
    status: true,
    quantity: true,
    fulfillmentType: true,
    contactPhone: true,
    deliveryAddress: true,
    deliveryCommune: true,
    deliveryLat: true,
    deliveryLng: true,
    shippingCents: true,
    deliveryStage: true,
    courierId: true,
    courierPickedUpAt: true,
    returnDeclaredAt: true,
    returnedAt: true,
    courier: { select: { name: true, phone: true } },
    product: { select: { title: true, images: true, weightGrams: true, currency: true } },
    pickupReceipt: { select: { id: true, code: true, scannedAt: true, redeemedAt: true } },
    // Perdu ou abîmé : l'article n'est plus dans le colis.
    lossClaim: { select: { id: true } },
    parcelLabel: { select: { depositedAt: true, groupId: true, readyAt: true } },
    handoverId: true,
    collectMissionId: true,
    // Livraison à domicile versée à la société du livreur (rendue : reversedAt).
    platformFees: { where: { kind: "SHIPPING" }, select: { reversedAt: true } },
  },
} satisfies Prisma.ShopHandover$ordersArgs;

const INCLUDE = {
  fromCity: { select: { id: true, name: true, country: { select: { name: true } } } },
  toCity: { select: { id: true, name: true, lat: true, lng: true, country: { select: { name: true } } } },
  partner: {
    select: {
      id: true,
      companyId: true,
      address: true,
      phone: true,
      lat: true,
      lng: true,
      isActive: true,
      company: { select: { legalName: true, phone: true, isActive: true, endedAt: true } },
    },
  },
  shop: {
    select: { id: true, name: true, logoUrl: true, ownerUserId: true, fxCdfPerUsd: true, fxKwPerUsd: true },
  },
  buyer: { select: { name: true, phone: true } },
  quotes: { orderBy: { createdAt: "asc" } },
  events: { orderBy: { createdAt: "asc" } },
  handover: { select: { checkoutId: true, code: true, qrPayload: true, orders: ORDERS } },
  // Envoi groupé : les colis des autres boutiques voyagent avec celui-ci.
  members: {
    orderBy: { createdAt: "asc" },
    select: {
      id: true,
      shop: { select: { name: true } },
      handover: { select: { id: true, checkoutId: true, code: true, orders: ORDERS } },
    },
  },
  lead: { select: { id: true, shop: { select: { name: true } } } },
} satisfies Prisma.ShipmentInclude;

export type Full = Prisma.ShipmentGetPayload<{ include: typeof INCLUDE }>;

const isOpen = (order: { status: string; lossClaim: object | null }) =>
  !(CLOSED_ORDERS as readonly string[]).includes(order.status) && !order.lossClaim;
const allOrders = (shipment: Full) => [
  ...shipment.handover.orders,
  ...shipment.members.flatMap((member) => member.handover.orders),
];
export const openOrders = (shipment: Full) => allOrders(shipment).filter(isOpen);

/** Colis d'une autre boutique pas encore arrivés chez celle qui expédie. */
const awaited = (shipment: Full) =>
  shipment.members.filter((member) =>
    member.handover.orders.filter(isOpen).some((order) => order.collectMissionId && !order.parcelLabel?.depositedAt),
  );

function assertAllArrived(shipment: Full) {
  const missing = awaited(shipment);
  if (missing.length) {
    throw new ShipmentError(
      409,
      `Il manque le colis de ${missing.map((member) => member.shop.name).join(", ")} : scannez son étiquette à son arrivée`,
    );
  }
}

/** Le devis à montrer : celui qui attend une réponse, sinon le dernier réglé ou refusé. */
function currentQuote(shipment: Full) {
  const seen = shipment.quotes.filter((quote) => quote.status !== "REPLACED").reverse();
  return (
    seen.find((quote) => quote.status === "PROPOSED") ??
    seen.find((quote) => quote.status === "ACCEPTED") ??
    seen[0] ??
    null
  );
}

const isFreeRun = (shipment: Full) => shipment.events.some((event) => event.type === "FREE_RUN");

export const facts = (shipment: Full): ShipmentFacts => ({
  paidCents: paidCents(shipment.quotes),
  hasPartner: shipment.partnerId !== null,
  issueOpen: openIssue(shipment.events) !== null,
  freeRun: isFreeRun(shipment),
  ...courierFacts(openOrders(shipment)),
});

export function lastMile(shipment: Full): LastMile {
  const { partner } = shipment;
  const order = openOrders(shipment)[0];
  return {
    city: shipment.toCity,
    partner: partner && {
      companyId: partner.companyId,
      lat: partner.lat,
      lng: partner.lng,
      open: partner.isActive && partner.company.isActive && !partner.company.endedAt,
    },
    shop: shipment.shop,
    order: order ? { ...order, currency: order.product.currency } : null,
  };
}

/** Livreur affecté, tant qu'il a une course pour ce colis. */
function courierView(shipment: Full) {
  const order = openOrders(shipment).find((row) => row.courier);
  if (!order?.courier || !["DELIVERING", "RECEIVED"].includes(shipment.status)) return null;
  const stage = currentStage(order);
  return { name: order.courier.name, phone: order.courier.phone, stage, stageLabel: STAGE_LABEL_FR[stage] };
}

/** Ville, et son pays quand l'envoi passe une frontière. */
const placeName = (shipment: Full, end: "fromCity" | "toCity") =>
  shipment.kind === "INTERNATIONAL" ? `${shipment[end].name} (${shipment[end].country.name})` : shipment[end].name;

/** Anciens événements, sans rôle : l'acheteur ou la boutique. */
const authorOf = (shipment: Full, event: Full["events"][number]) =>
  (event.actorRole as ShipmentActor | null) ??
  (event.actorUserId === shipment.buyerId ? "BUYER" : event.actorUserId ? "SHOP" : null);

export function view(shipment: Full, role: ShipmentRole): ShipmentView {
  const orders = openOrders(shipment);
  const shown = orders.length ? orders : allOrders(shipment);
  const members = shipment.members.filter((member) => member.handover.orders.some(isOpen));
  const missing = awaited(shipment);
  // Le partenaire reçoit et remet le colis : le prix du transport ne le regarde pas.
  const partnerRole = role === "PARTNER";
  const paid = partnerRole ? 0 : paidCents(shipment.quotes);
  const current = currentQuote(shipment);
  const quote = partnerRole ? null : current;
  const staff = role !== "BUYER";
  const { partner } = shipment;
  const atDepot = shipment.status === "AT_PARTNER" && orders.length > 0;
  const issue = shipment.status === "CANCELLED" ? null : openIssue(shipment.events);
  // Colis d'un article : son groupe (nommé par son premier article, sans le jeton),
  // lui seul s'il a sa propre étiquette, sinon le futur colis de sa boutique.
  const groups = new Map<string, string>();
  const parcelOf = (order: (typeof shown)[number]) => {
    const label = order.parcelLabel;
    if (!label) return `new-${order.handoverId}`;
    if (!label.groupId) return order.id;
    if (!groups.has(label.groupId)) groups.set(label.groupId, order.id);
    return groups.get(label.groupId)!;
  };
  const sum = (status: string) =>
    partnerRole
      ? 0
      : shipment.quotes.filter((q) => q.status === status).reduce((total, q) => total + q.dueCents, 0);
  return {
    id: shipment.id,
    handoverId: shipment.handoverId,
    role,
    status: shipment.status,
    kind: shipment.kind,
    from: placeName(shipment, "fromCity"),
    to: placeName(shipment, "toCity"),
    preferredMode: shipment.preferredMode,
    shop: { id: shipment.shop.id, name: shipment.shop.name, logoUrl: shipment.shop.logoUrl },
    partner: partner && {
      id: partner.id,
      name: partner.company.legalName,
      address: partner.address,
      phone: partner.phone ?? partner.company.phone,
    },
    delivery: {
      paidCents: orders.reduce((total, order) => total + order.shippingCents, 0),
      paidOut: orders.some(
        (order) => order.shippingCents > 0 && order.platformFees.some((fee) => !fee.reversedAt),
      ),
      currency: shown[0]?.product.currency ?? "USD",
      address: shown[0]?.deliveryAddress ?? null,
      commune: shown[0]?.deliveryCommune ?? null,
      courier: courierView(shipment),
    },
    recipient: staff
      ? {
          name: shipment.buyer.name,
          phone: shown[0]?.contactPhone ?? reachablePhone(shipment.buyer.phone),
          address: shown[0]?.deliveryAddress ?? null,
        }
      : null,
    orders: shown.map((order) => ({
      id: order.id,
      title: order.product.title,
      image: mediaCoverUrl(order.product.images),
      quantity: order.quantity,
      parcel: parcelOf(order),
      ready: Boolean(order.parcelLabel?.readyAt),
    })),
    estimatedWeight: estimateWeight(
      orders.map((order) => ({ weightGrams: order.product.weightGrams, quantity: order.quantity })),
    ),
    parcel: current && { weightGrams: current.weightGrams, count: (current.parcels as Parcel[]).length },
    quote: quote && {
      id: quote.id,
      status: quote.status,
      mode: quote.mode,
      providerName: quote.providerName,
      parcels: quote.parcels as Parcel[],
      weightGrams: quote.weightGrams,
      billableGrams: quote.billableGrams,
      pricePerKgCents: quote.pricePerKgCents,
      amountCents: quote.amountCents,
      customsCents: quote.customsCents,
      feesCents: quote.feesCents,
      feesLabel: quote.feesLabel,
      totalCents: quoteTotal(quote),
      dueCents: quote.dueCents,
      currency: quote.currency,
      minDays: quote.minDays,
      maxDays: quote.maxDays,
      note: quote.note,
      refundDeadline: quote.refundDeadline?.toISOString() ?? null,
    },
    paidCents: paid,
    refundedCents: sum("REFUNDED"),
    refundDueCents: sum("REFUND_DUE"),
    currency: partnerRole ? null : (shipment.quotes.at(-1)?.currency ?? null),
    carrierReference: shipment.carrierReference,
    createdAt: shipment.createdAt.toISOString(),
    events: shipment.events
      .filter((event) => !partnerRole || !MONEY_EVENTS.has(event.type))
      .map((event) => ({
        id: event.id,
        label: SHIPMENT_EVENTS[event.type as ShipmentEventType] ?? event.type,
        note: event.note,
        reference: event.reference,
        by: authorOf(shipment, event),
        createdAt: event.createdAt.toISOString(),
      })),
    // Envoi rattaché : tout se décide sur l'expédition principale.
    actions: allowedActions(role, shipment.status, facts(shipment)).filter(
      (action) => !shipment.lead || ON_MEMBER.has(action),
    ),
    // La preuve du client : ni la boutique, ni le partenaire, ni l'équipe ne la lisent.
    pickupCode:
      role === "BUYER" && atDepot
        ? { code: shipment.handover.code, qrPayload: shipment.handover.qrPayload }
        : null,
    codeChecked: atDepot && orders.some((order) => order.pickupReceipt?.scannedAt),
    issue: issue && { note: issue.note ?? "", createdAt: issue.createdAt.toISOString() },
    freeRun: isFreeRun(shipment),
    group:
      shipment.lead || members.length
        ? {
            leadId: shipment.lead?.id ?? null,
            leadShop: shipment.lead?.shop.name ?? null,
            members: members.map((member) => ({ shop: member.shop.name, received: !missing.includes(member) })),
          }
        : null,
  };
}

/** Ce qui reste possible sur une expédition rattachée ; le reste se fait sur la principale. */
const ON_MEMBER: ReadonlySet<ShipmentAction> = new Set(["refund", "problem"]);

/** Autres colis du même achat attendus chez le même partenaire. */
export function siblingsOf(db: Tx | typeof prisma, shipment: Full) {
  const { checkoutId } = shipment.handover;
  if (!checkoutId || !shipment.partnerId) return Promise.resolve([]);
  return db.shipment.findMany({
    where: {
      id: { not: shipment.id },
      buyerId: shipment.buyerId,
      partnerId: shipment.partnerId,
      leadId: null,
      status: { in: ["IN_TRANSIT", "ARRIVED", "AT_PARTNER"] },
      handover: { checkoutId },
    },
    orderBy: { id: "asc" },
    select: { id: true, status: true, shop: { select: { name: true } } },
  });
}

export const reload = (tx: Tx, id: string) => tx.shipment.findUniqueOrThrow({ where: { id }, include: INCLUDE });

/** Négociation du transport entre la boutique et le client. */
const MONEY_EVENTS: ReadonlySet<string> = new Set([
  "QUOTED",
  "WITHDRAWN",
  "ACCEPTED",
  "DECLINED",
  "REFUND_DUE",
  "REFUNDED",
] satisfies ShipmentEventType[]);

/**
 * Acheteur, boutique (propriétaire), partenaire à qui le colis est attribué, ou
 * équipe Kuetu Shop ; personne d'autre.
 */
async function roleOf(
  userId: string,
  shipment: { buyerId: string; shopId: string; partner: { companyId: string } | null },
): Promise<ShipmentRole | null> {
  if (shipment.buyerId === userId) return "BUYER";
  const access = await assertCanManageShop(userId, shipment.shopId);
  if (access.ok) return access.isPlatform ? "TEAM" : "SHOP";
  const companyId = shipment.partner?.companyId;
  if (!companyId) return null;
  const member = await withDbRetry(() =>
    prisma.courierCompanyMember.findUnique({
      where: { companyId_userId: { companyId, userId } },
      select: { id: true },
    }),
  );
  return member ? "PARTNER" : null;
}

const NOT_FOUND = () => new ShipmentError(404, "Expédition introuvable");

async function load(userId: string, id: string, action?: ShipmentAction) {
  const shipment = await withDbRetry(() => prisma.shipment.findUnique({ where: { id }, include: INCLUDE }));
  const role = shipment && (await roleOf(userId, shipment));
  // Même réponse dans les deux cas : ne pas révéler qu'elle existe.
  if (!shipment || !role) throw NOT_FOUND();
  if (action && !roleCan(action, role)) throw new ShipmentError(403, "Accès refusé");
  return { shipment, role };
}

/** Prix de la livraison à domicile, si le client peut la demander maintenant. */
async function offerFor(shipment: Full, shown: ShipmentView) {
  if (!shown.actions.includes("request_delivery")) return null;
  const [offer, siblings] = await Promise.all([deliveryOffer(lastMile(shipment)), siblingsOf(prisma, shipment)]);
  const names = (arrived: boolean) =>
    siblings.filter((row) => (row.status === "AT_PARTNER") === arrived).map((row) => row.shop.name);
  return (
    offer && {
      cents: offer.cents,
      currency: offer.currency,
      commune: offer.commune,
      /** Colis déjà sur place, livrés en même temps pour ce prix. */
      covers: names(true),
      /** Colis encore en route : attendre évite de payer deux livraisons. */
      later: names(false),
    }
  );
}

/**
 * Livraison échouée, colis encore chez le livreur : celui qui le reprendra
 * autorise le retour, puis confirme qu'il l'a en main.
 */
async function returnFor(shipment: Full, role: ShipmentRole) {
  if (role === "BUYER") return null;
  const orders = openOrders(shipment).filter(
    (order) =>
      order.courierId && order.courierPickedUpAt && !order.returnedAt && currentStage(order) === "DELIVERY_FAILED",
  );
  if (!orders.length) return null;
  const authorized = await authorizedReturns(orders);
  return {
    orderIds: orders.map((order) => order.id),
    asked: orders.filter((order) => order.returnDeclaredAt && !authorized.has(order.id)).map((order) => order.id),
    authorized: orders.every((order) => authorized.has(order.id)),
  };
}

/** Détail, avec ce qu'il faut pour l'action attendue : tarifs du jour, livreurs, partenaires. */
export async function getShipment(userId: string, id: string) {
  const { shipment, role } = await load(userId, id);
  const shown = view(shipment, role);
  const can = (action: ShipmentAction) => shown.actions.includes(action);
  const [trip, offer, couriers, partners, comingBack] = await Promise.all([
    can("quote")
      ? estimateTransport({ fromCityId: shipment.fromCityId, toCityId: shipment.toCityId, parcels: null, onQuote: true })
      : null,
    offerFor(shipment, shown),
    can("assign_courier") ? courierChoices(lastMile(shipment)) : [],
    can("set_partner") ? cityPartners(shipment.toCityId) : [],
    returnFor(shipment, role),
  ]);
  return { ...shown, options: trip?.options ?? [], offer, couriers, partners, comingBack };
}

/** Expéditions des boutiques gérées. `scope` : à faire, ou terminées. */
export async function listShipments(userId: string, input: { shopIds: string[]; scope: "open" | "done" }) {
  const { where } = await managedShopsWhere(userId);
  const rows = await withDbRetry(() =>
    prisma.shipment.findMany({
      where: {
        shop: where,
        ...(input.shopIds.length ? { shopId: { in: input.shopIds } } : {}),
        status: input.scope === "open" ? { in: [...OPEN_SHIPMENTS] } : { in: ["RECEIVED", "CANCELLED"] },
      },
      include: INCLUDE,
      orderBy: { createdAt: "desc" },
      take: 100,
    }),
  );
  // `SHOP` suffit pour une liste : les actions se décident sur le détail. Son
  // propre achat reste celui d'un client, comme sur le détail : il ne le pèse pas.
  return rows.map((row) => view(row, row.buyerId === userId ? "BUYER" : "SHOP"));
}

const PARTNER_SCOPES = {
  open: [...PARTNER_STATUSES],
  done: ["RECEIVED", "CANCELLED"],
} satisfies Record<string, ShipmentStatus[]>;

/** Colis confiés à un partenaire de destination. L'accès à la société est vérifié avant. */
export async function listPartnerShipments(companyId: string, scope: "open" | "done") {
  const [rows, depots] = await Promise.all([
    withDbRetry(() =>
      prisma.shipment.findMany({
        where: {
          partner: { companyId },
          leadId: null,
          OR: [
            { status: { in: PARTNER_SCOPES[scope] } },
            // Course à refaire sans frais : visible dès que la boutique la prépare.
            ...(scope === "open" ? [{ status: "READY" as const, events: { some: { type: "FREE_RUN" } } }] : []),
          ],
        },
        include: INCLUDE,
        orderBy: scope === "open" ? { handedAt: "asc" } : { updatedAt: "desc" },
        take: 100,
      }),
    ),
    withDbRetry(() =>
      prisma.destinationPartner.findMany({
        where: { companyId, isActive: true },
        orderBy: { city: { name: "asc" } },
        select: { id: true, address: true, phone: true, city: { select: { name: true } } },
      }),
    ),
  ]);
  return {
    shipments: rows.map((row) => view(row, "PARTNER")),
    depots: depots.map((depot) => ({ ...depot, city: depot.city.name })),
  };
}

/** Expédition d'une commande, pour l'écran de la commande. */
export async function shipmentOfHandover(userId: string, handoverId: string | null) {
  if (!handoverId) return null;
  const shipment = await withDbRetry(() => prisma.shipment.findUnique({ where: { handoverId }, include: INCLUDE }));
  const role = shipment && (await roleOf(userId, shipment));
  if (!shipment || !role) return null;
  const shown = view(shipment, role);
  return { ...shown, offer: await offerFor(shipment, shown) };
}

type Ctx = {
  tx: Tx;
  shipment: Full;
  userId: string;
  role: ShipmentRole;
  audit: AuditCtx;
  /** Ajoute une ligne à l'historique, au nom de la personne qui agit. */
  log: (type: ShipmentEventType, extra?: { note?: string | null; reference?: string | null }) => Promise<void>;
};

/**
 * Exécute une action : verrou, état relu, droit et étape vérifiés. `replay` :
 * l'action a déjà été faite avec les mêmes données, rien à refaire.
 */
export async function act(
  input: Who & { action: ShipmentAction; replay?: (shipment: Full) => boolean },
  work: (ctx: Ctx) => Promise<void>,
) {
  const { id, userId, audit, action } = input;
  const { role, shipment: seen } = await load(userId, id, action);
  await prisma.$transaction(
    async (tx) => {
      await lockShipment(tx, id);
      const shipment = await tx.shipment.findUniqueOrThrow({ where: { id }, include: INCLUDE });
      // Colis confié à un autre partenaire entre-temps.
      if (role === "PARTNER" && shipment.partnerId !== seen.partnerId) throw NOT_FOUND();
      if (input.replay?.(shipment)) return;
      if (shipment.lead && !ON_MEMBER.has(action)) {
        throw new ShipmentError(409, `Envoi groupé : c'est ${shipment.lead.shop.name} qui expédie ce colis`);
      }
      if (!canAct(action, role, shipment.status)) {
        throw new ShipmentError(
          409,
          `Action impossible à cette étape (${SHIPMENT_STATUS_LABEL[shipment.status].toLowerCase()})`,
        );
      }
      const blocked = blockedBy(action, role, facts(shipment));
      if (blocked) throw new ShipmentError(409, blocked);
      const log: Ctx["log"] = (type, extra) =>
        addShipmentEvent(tx, { shipmentId: id, type, actorUserId: userId, actorRole: role, ...extra });
      await work({ tx, shipment, userId, role, audit, log });
      await mirrorGroup(tx, id);
    },
    { maxWait: 10_000, timeout: 20_000 },
  );
  return getShipment(userId, id);
}

export type Who = { id: string; userId: string; audit: AuditCtx };

/**
 * Douane et autres frais d'un devis. Seulement vers un autre pays. Douane fixée
 * sur le tarif par l'équipe : elle s'applique telle quelle ; sinon, la boutique
 * l'indique (0 s'il n'y en a pas). Autres frais : toujours avec leur nom.
 */
function extraFees(
  international: boolean,
  rateCustoms: number | null,
  input: { customsCents: number | null; feesCents: number; feesLabel: string | null },
) {
  const fees = input.feesCents;
  const feesLabel = fees > 0 ? input.feesLabel?.trim() || null : null;
  if (!international) {
    if (input.customsCents || fees) {
      throw new ShipmentError(400, "La douane et les autres frais ne concernent que les envois vers un autre pays");
    }
    return { customs: 0, fees: 0, feesLabel: null };
  }
  if (rateCustoms != null && input.customsCents != null && input.customsCents !== rateCustoms) {
    throw new ShipmentError(400, "La douane de ce tarif est fixée par Kuetu Shop : elle ne peut pas être modifiée");
  }
  const customs = rateCustoms ?? input.customsCents;
  if (customs == null) {
    throw new ShipmentError(400, "Indique la douane et les formalités (0 s'il n'y en a pas)");
  }
  if (fees > 0 && !feesLabel) {
    throw new ShipmentError(400, "Dis au client à quoi correspondent les autres frais");
  }
  return { customs, fees, feesLabel };
}

/**
 * Pesée du colis et prix du transport, à faire accepter par le client. Vers un
 * autre pays : douane et formalités, et d'autres frais si la boutique en a,
 * chacun sur sa ligne.
 */
export async function proposeQuote(
  who: Who,
  input: {
    rateId: string;
    parcels: Parcel[];
    manualCents: number | null;
    customsCents: number | null;
    feesCents: number;
    feesLabel: string | null;
    note: string | null;
  },
) {
  const { parcels, manualCents, note } = input;
  const { shipment: before } = await load(who.userId, who.id, "quote");
  const trip = await estimateTransport({ fromCityId: before.fromCityId, toCityId: before.toCityId, parcels, onQuote: true });
  const option = trip?.options.find((o) => o.rateId === input.rateId);
  if (!option) throw new ShipmentError(409, "Ce tarif n'est plus disponible sur cette route : choisis-en un autre");
  if (option.volumetricDivisor && parcels.some((p) => !p.lengthCm || !p.widthCm || !p.heightCm)) {
    throw new ShipmentError(
      400,
      "Ce transporteur tient compte du volume : indique la longueur, la largeur et la hauteur de chaque colis",
    );
  }
  let amountCents = option.amountCents;
  if (amountCents == null) {
    if (manualCents == null) throw new ShipmentError(400, "Tarif sur devis : indique le montant demandé par le transporteur");
    if (manualCents < option.minCents) {
      throw new ShipmentError(400, `Le minimum de ce tarif est ${formatMoney(option.minCents, option.currency)}`);
    }
    amountCents = manualCents;
  } else if (manualCents != null) {
    throw new ShipmentError(400, "Le prix de ce tarif est calculé par Kuetu Shop : il ne peut pas être modifié");
  }
  const cargo = Math.max(1, amountCents);
  const { customs, fees, feesLabel } = extraFees(before.kind === "INTERNATIONAL", option.customsCents, input);
  const total = cargo + customs + fees;
  let quoteId = "";
  let dueCents = total;
  const result = await act({ ...who, action: "quote" }, async ({ tx, shipment, userId, audit, log }) => {
    if (!shipment.shop.ownerUserId) throw new ShipmentError(409, "Business sans propriétaire : envoi impossible");
    assertAllArrived(shipment);
    const paid = paidCents(shipment.quotes);
    const paidCurrency = shipment.quotes.find((q) => q.status === "ACCEPTED")?.currency;
    if (paid > 0 && paidCurrency !== option.currency) {
      throw new ShipmentError(409, `Le client a déjà payé en ${paidCurrency} : choisis un tarif dans la même devise`);
    }
    dueCents = total - paid;
    if (dueCents <= 0) {
      throw new ShipmentError(
        409,
        `Le client a déjà payé ${formatMoney(paid, option.currency)}, ce qui couvre ce prix : tu peux remettre le colis au transporteur`,
      );
    }
    await tx.shipmentQuote.updateMany({
      where: { shipmentId: shipment.id, status: "PROPOSED" },
      data: { status: "REPLACED", decidedAt: new Date() },
    });
    const quote = await tx.shipmentQuote.create({
      data: {
        shipmentId: shipment.id,
        mode: option.mode,
        rateId: option.rateId,
        providerName: option.provider,
        parcels,
        weightGrams: totalGrams(parcels),
        billableGrams: billableGrams(parcels, option.volumetricDivisor),
        pricePerKgCents: option.pricePerKgCents,
        amountCents: cargo,
        customsCents: customs,
        feesCents: fees,
        feesLabel,
        dueCents,
        currency: option.currency,
        minDays: option.minDays,
        maxDays: option.maxDays,
        note,
        createdById: userId,
      },
    });
    quoteId = quote.id;
    await tx.shipment.update({ where: { id: shipment.id }, data: { status: "QUOTED" } });
    await log("QUOTED", { note });
    await writeAudit(tx, {
      ...audit,
      action: "TRANSPORT_QUOTED",
      detail: {
        shipmentId: shipment.id,
        quoteId,
        totalCents: total,
        cargoCents: cargo,
        customsCents: customs,
        feesCents: fees,
        dueCents,
        currency: option.currency,
        manual: manualCents != null,
      },
    });
  });
  scheduleNotice("shipment quoted", () =>
    notifyShipment(who.id, "QUOTED", quoteId, { cents: dueCents, currency: option.currency, mode: option.mode }),
  );
  return result;
}

export async function withdrawQuote(who: Who) {
  return act({ ...who, action: "withdraw" }, async ({ tx, shipment, userId, log }) => {
    await tx.shipmentQuote.updateMany({
      where: { shipmentId: shipment.id, status: "PROPOSED" },
      data: { status: "REPLACED", decidedAt: new Date() },
    });
    await tx.shipment.update({
      where: { id: shipment.id },
      data: { status: restingStatus(paidCents(shipment.quotes)) },
    });
    await log("WITHDRAWN");
  });
}

/** Le devis que le client a sous les yeux, pas un autre proposé entre-temps. */
function pendingQuote(shipment: Full, input: { quoteId: string; dueCents?: number }) {
  const quote = shipment.quotes.find((q) => q.status === "PROPOSED");
  if (!quote || quote.id !== input.quoteId || (input.dueCents != null && input.dueCents !== quote.dueCents)) {
    throw new ShipmentError(409, "Le prix a changé : vérifie le nouveau montant");
  }
  return quote;
}

/** Accord du client : il est débité et la boutique reçoit l'argent aussitôt. */
export async function acceptQuote(who: Who, input: { quoteId: string; dueCents: number }) {
  let paid: { cents: number; currency: string } | null = null;
  const result = await act(
    {
      ...who,
      action: "accept",
      replay: (shipment) => shipment.quotes.some((q) => q.id === input.quoteId && q.status === "ACCEPTED"),
    },
    async ({ tx, shipment, userId, audit, log }) => {
      const quote = pendingQuote(shipment, input);
      const sellerUserId = shipment.shop.ownerUserId;
      if (!sellerUserId) throw new ShipmentError(409, "Business sans propriétaire : paiement impossible");
      await debitBuyerWallet(tx, {
        buyerId: userId,
        currency: parseCurrency(quote.currency),
        shopFx: shopFxRates(shipment.shop),
        totalCents: quote.dueCents,
        fxRef: `FX-TRS-${quote.id.slice(-8)}`,
        paymentRef: `TRS-PAY-${quote.id}`,
        metadata: { transport: "PAID", shipmentId: shipment.id, quoteId: quote.id, shopId: shipment.shopId },
      });
      await payTransportToShop(tx, { quote, shopId: shipment.shopId, buyerId: userId, sellerUserId });
      const now = new Date();
      await tx.shipmentQuote.update({
        where: { id: quote.id },
        data: { status: "ACCEPTED", decidedAt: now, paidAt: now, sellerUserId },
      });
      await tx.shipment.update({ where: { id: shipment.id }, data: { status: "READY" } });
      await log("ACCEPTED");
      await writeAudit(tx, {
        ...audit,
        action: "TRANSPORT_PAID",
        detail: { shipmentId: shipment.id, quoteId: quote.id, cents: quote.dueCents, currency: quote.currency, sellerUserId },
      });
      paid = { cents: quote.dueCents, currency: quote.currency };
    },
  );
  if (paid) scheduleNotice("shipment paid", () => notifyShipment(who.id, "ACCEPTED", input.quoteId, paid!));
  return result;
}

export async function declineQuote(who: Who, input: { quoteId: string; note: string | null }) {
  let refused: { cents: number; currency: string } | null = null;
  const result = await act({ ...who, action: "decline" }, async ({ tx, shipment, userId, log }) => {
    const quote = pendingQuote(shipment, input);
    await tx.shipmentQuote.update({
      where: { id: quote.id },
      data: { status: "DECLINED", decidedAt: new Date() },
    });
    await tx.shipment.update({
      where: { id: shipment.id },
      data: { status: restingStatus(paidCents(shipment.quotes), true) },
    });
    await log("DECLINED", { note: input.note });
    refused = { cents: quote.dueCents, currency: quote.currency };
  });
  if (refused) scheduleNotice("shipment declined", () => notifyShipment(who.id, "DECLINED", input.quoteId, refused!));
  return result;
}

/** Les commandes du colis suivent : mêmes statuts qu'une livraison locale. */
export async function moveOrders(tx: Tx, shipment: Full, note: string, actorUserId: string) {
  for (const order of openOrders(shipment)) {
    if (order.pickupReceipt?.redeemedAt) continue;
    await tx.order.update({ where: { id: order.id }, data: { status: "OUT_FOR_DELIVERY" } });
    await tx.deliveryEvent.create({
      data: { orderId: order.id, status: "OUT_FOR_DELIVERY", note, actorUserId },
    });
  }
}

/** Désigne le partenaire de la ville d'arrivée, s'il y en a un et si ce n'est pas déjà fait. */
async function assignPartner(tx: Tx, shipment: Full) {
  if (shipment.partnerId) return;
  const partner = await pickPartner(tx, shipment.toCityId);
  if (!partner) return;
  await tx.shipment.update({ where: { id: shipment.id }, data: { partnerId: partner.id } });
  await addShipmentEvent(tx, { shipmentId: shipment.id, type: "PARTNER_SET", note: partner.company.legalName });
}

export async function handOver(who: Who, input: { reference: string | null; note: string | null }) {
  const result = await act({ ...who, action: "hand_over" }, async ({ tx, shipment, userId, log }) => {
    assertAllArrived(shipment);
    // Étiquette collée avant le départ : le livreur la scanne à l'arrivée.
    const toDeliver = openOrders(shipment).filter((order) => order.fulfillmentType === "DELIVERY");
    const labelled = await tx.parcelLabel.count({
      where: { orderId: { in: toDeliver.map((order) => order.id) }, readyAt: { not: null } },
    });
    if (labelled < toDeliver.length) {
      throw new ShipmentError(409, "Préparez et collez l’étiquette de chaque article avant de remettre le colis");
    }
    const quote = currentQuote(shipment);
    const carrier = [quote && MODE_LABEL[quote.mode], quote?.providerName].filter(Boolean).join(" · ");
    await tx.shipment.update({
      where: { id: shipment.id },
      data: { status: "IN_TRANSIT", handedAt: new Date(), carrierReference: input.reference },
    });
    await log("HANDED_OVER", { ...input });
    await assignPartner(tx, shipment);
    await moveOrders(tx, shipment, carrier ? `Colis remis au transporteur (${carrier})` : "Colis remis au transporteur", userId);
  });
  scheduleNotice("shipment handed over", () =>
    notifyShipment(who.id, "HANDED_OVER", "1", { mode: result.quote?.mode }),
  );
  scheduleNotice("partner parcel expected", () => notifyShipment(who.id, "EXPECTED", result.partner?.id ?? "none"));
  return result;
}

export async function markArrived(who: Who, input: { note: string | null }) {
  const result = await act({ ...who, action: "arrive" }, async ({ tx, shipment, userId, log }) => {
    await tx.shipment.update({ where: { id: shipment.id }, data: { status: "ARRIVED", arrivedAt: new Date() } });
    await log("ARRIVED", { note: input.note });
    await assignPartner(tx, shipment);
    await moveOrders(tx, shipment, `Colis arrivé à ${shipment.toCity.name}`, userId);
  });
  scheduleNotice("shipment arrived", async () => {
    await notifyShipment(who.id, result.partner ? "ARRIVED_WAIT" : "ARRIVED", "1");
    await notifyShipment(who.id, "TO_COLLECT", "1");
  });
  return result;
}

export async function reportProblem(who: Who, input: { late: boolean; note: string }) {
  const type = input.late ? "DELAYED" : "PROBLEM";
  const result = await act({ ...who, action: "problem" }, async ({ tx, shipment, userId, log }) => {
    await log(type, { note: input.note });
  });
  const event = result.events.at(-1)!;
  scheduleNotice("shipment problem", async () => {
    const vars = { note: input.note };
    await notifyShipment(who.id, type, event.id, vars);
    // La boutique et le partenaire se préviennent l'un l'autre.
    if (result.role !== "SHOP") await notifyShipment(who.id, `${type}_SHOP`, event.id, vars);
    if (result.role !== "PARTNER") await notifyShipment(who.id, `${type}_PARTNER`, event.id, vars);
  });
  return result;
}

/** Le client a son colis : toutes ses commandes sont terminées, la boutique est payée. */
export async function confirmReceived(who: Who) {
  const done: string[] = [];
  let collected = false;
  const result = await act(
    { ...who, action: "receive", replay: (shipment) => shipment.status === "RECEIVED" },
    async ({ tx, shipment, userId, audit, log }) => {
      collected = shipment.status !== "DELIVERING";
      // Livraison payée mais aucun livreur ne s'est déplacé : le client est venu chercher son colis.
      if (shipment.status === "TO_DELIVER" && !facts(shipment).tripMade) {
        await refundFinalDelivery(tx, { shipmentId: shipment.id, audit, actorRole: null });
      }
      for (const order of openOrders(shipment)) {
        if (!order.pickupReceipt || order.pickupReceipt.redeemedAt) continue;
        await confirmReceiptInTx(tx, { ...order, pickupReceiptId: order.pickupReceipt.id }, userId);
        done.push(order.id);
      }
      await tx.shipment.update({ where: { id: shipment.id }, data: { status: "RECEIVED", receivedAt: new Date() } });
      await log("RECEIVED");
    },
  );
  for (const id of done) void notifyOrderEvent(id, "DELIVERED").catch(console.error);
  // Avec un livreur, sa société est déjà prévenue par la livraison elle-même.
  if (collected) scheduleNotice("shipment collected", () => notifyShipment(who.id, "COLLECTED", "1"));
  return result;
}

/** Décision de l'équipe : transport rendu au client alors que le colis est parti. */
export async function refundByTeam(who: Who, input: { note: string }) {
  return act({ ...who, action: "refund" }, async ({ tx, shipment, userId, audit, log }) => {
    const refund = await refundTransport(tx, { shipment, audit: { ...audit, actorType: "OWNER" } });
    if (refund.cents === 0) throw new ShipmentError(409, "Aucun transport payé à rembourser");
    await writeAudit(tx, {
      ...audit,
      actorType: "OWNER",
      action: "TRANSPORT_REFUND_DECIDED",
      detail: { shipmentId: shipment.id, cents: refund.cents, currency: refund.currency, note: input.note, decidedBy: userId },
    });
  });
}
