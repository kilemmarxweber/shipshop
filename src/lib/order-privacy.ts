import { TRACKED_STAGES, currentStage } from "./delivery/stages";

/**
 * Ce qu'une réponse API ne doit pas montrer hors de la boutique : la part
 * Kuetu Shop et la part créateur sont prises sur l'argent du vendeur. Ni
 * l'acheteur ni le livreur ne les reçoivent.
 */
const SELLER_ONLY_FIELDS = [
  "saleFeeCents",
  "saleFeeBps",
  "creatorFeeCents",
  /** Part Kuetu Shop prise sur la course ; l'acheteur paie `shippingCents`. */
  "shippingFeeCents",
] as const;

/**
 * La fiche d'un livreur jointe à une commande : jamais ses pièces d'identité,
 * son e-mail ni sa société.
 */
export const ORDER_COURIER_SELECT = {
  id: true,
  name: true,
  firstName: true,
  phone: true,
  address: true,
  lat: true,
  lng: true,
  lastLat: true,
  lastLng: true,
  lastSeenAt: true,
  userId: true,
} as const;

/** Fiche boutique : ce qui ne regarde que la boutique et l’équipe Kuetu Shop. */
const SHOP_PRIVATE_FIELDS = [
  "contactEmail",
  "suspendedAt",
  "suspendedReason",
  "organizationId",
  "promoterPromoBps",
] as const;

/** Livreur : son adresse (`lat`/`lng` = sa base) et ses rattachements. */
const COURIER_PRIVATE_FIELDS = ["shopId", "companyId", "address", "lat", "lng", "userId"] as const;

/** Où il se trouve : seulement pendant la course (colis récupéré → arrivé). */
const COURIER_POSITION_FIELDS = ["lastLat", "lastLng", "lastSeenAt"] as const;

type Row = Record<string, unknown>;

function isRow(value: unknown): value is Row {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Course active : même règle que l'écran de suivi. */
function isTracked(order: Row) {
  return (
    typeof order.status === "string" &&
    !order.trackingEndedAt &&
    TRACKED_STAGES.has(
      currentStage({
        status: order.status,
        deliveryStage: typeof order.deliveryStage === "string" ? order.deliveryStage : null,
        // Absent n'est pas « aucun livreur ».
        courierId: order.courierId as string | null | undefined,
      }),
    )
  );
}

function strip(order: Row): Row {
  const safe: Row = { ...order };
  for (const field of SELLER_ONLY_FIELDS) delete safe[field];
  if (isRow(safe.product)) {
    const product = { ...safe.product };
    delete product.creatorCommissionBps;
    safe.product = product;
  }
  if (isRow(safe.shop)) {
    const shop = { ...safe.shop };
    for (const field of SHOP_PRIVATE_FIELDS) delete shop[field];
    safe.shop = shop;
  }
  if (isRow(safe.courier)) {
    const courier = { ...safe.courier };
    for (const field of COURIER_PRIVATE_FIELDS) delete courier[field];
    if (!isTracked(order)) for (const field of COURIER_POSITION_FIELDS) delete courier[field];
    safe.courier = courier;
  }
  // Colis : les autres articles remis avec celui-ci.
  if (isRow(safe.handover) && Array.isArray(safe.handover.orders)) {
    safe.handover = {
      ...safe.handover,
      orders: safe.handover.orders.map((item) => (isRow(item) ? strip(item) : item)),
    };
  }
  return safe;
}

/** Commande telle que l'acheteur ou le livreur la reçoit. */
export function hideSaleFees<T extends object>(order: T): T {
  return strip(order as Row) as T;
}

/** Même filtre sur un corps `{ order, … }`, y compris une réponse rejouée. */
export function hideBodySaleFees<T>(body: T): T {
  if (!isRow(body) || !isRow(body.order)) return body;
  return { ...body, order: strip(body.order) } as T;
}
