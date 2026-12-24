/**
 * Ce qu'une réponse API ne doit pas montrer hors de la boutique : la part
 * ShipShop et la part créateur sont prises sur l'argent du vendeur. Ni
 * l'acheteur ni le livreur ne les reçoivent.
 */
const SELLER_ONLY_FIELDS = [
  "saleFeeCents",
  "saleFeeBps",
  "creatorFeeCents",
  /** Part ShipShop prise sur la course ; l'acheteur paie `shippingCents`. */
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

/** Fiche boutique : ce qui ne regarde que la boutique et l’équipe ShipShop. */
const SHOP_PRIVATE_FIELDS = [
  "contactEmail",
  "suspendedAt",
  "suspendedReason",
  "organizationId",
] as const;

type Row = Record<string, unknown>;

function isRow(value: unknown): value is Row {
  return typeof value === "object" && value !== null && !Array.isArray(value);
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
  // Rattachements du livreur : utiles au serveur, pas à l’acheteur.
  if (isRow(safe.courier)) {
    const courier = { ...safe.courier };
    delete courier.shopId;
    delete courier.companyId;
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
