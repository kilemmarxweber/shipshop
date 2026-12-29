/**
 * Courses « en cours » et « livrées », filtrées par date, pour l'espace
 * livreur et l'espace partenaire. Seulement ce qui sert au travail : jamais
 * le prix de l'article, ni les coordonnées du client.
 */
import { Prisma } from "@/generated/prisma/client";
import { canChangeCourier } from "@/lib/delivery/reassign";
import { STAGE_LABEL_FR, currentStage } from "@/lib/delivery/stages";
import { isVideoUrl, videoPosterUrl } from "@/lib/media";
import { parseCurrency } from "@/lib/money";
import { orderRateDate, SHIPPING_FEE_BPS_DEFAULT, shippingFeeCents } from "@/lib/platform-fee-math";
import { loadFeeRates } from "@/lib/platform-fees";
import { prisma, withDbRetry } from "@/lib/prisma";

export type DeliveryState = "ongoing" | "delivered";

/** Remise faite (le client confirme ensuite) ou confirmée. */
const DELIVERED_STATUSES = ["AWAITING_CONFIRM", "DELIVERED", "PICKED_UP"] as const;
export const ONGOING_STATUSES = ["ASSIGNED", "FULFILLING", "OUT_FOR_DELIVERY"] as const;

const PAGE_SIZE = 20;

export type DeliveryParams = {
  state: DeliveryState;
  from: Date | null;
  to: Date | null;
  page: number;
};

function readDate(value: string | null) {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

/** `from` inclus, `to` exclu : instants calculés par l'appareil (son fuseau). */
export function parseDeliveryParams(search: URLSearchParams): DeliveryParams {
  return {
    state: search.get("state") === "ongoing" ? "ongoing" : "delivered",
    from: readDate(search.get("from")),
    to: readDate(search.get("to")),
    page: Math.min(500, Math.max(1, Number.parseInt(search.get("page") ?? "1", 10) || 1)),
  };
}

function dateWhere({ state, from, to }: DeliveryParams): Prisma.OrderWhereInput {
  if (!from && !to) return {};
  const range = { ...(from ? { gte: from } : {}), ...(to ? { lt: to } : {}) };
  if (state === "ongoing") return { createdAt: range };
  // Anciennes livraisons sans heure de remise : date de la commande.
  return { OR: [{ deliveredAt: range }, { deliveredAt: null, createdAt: range }] };
}

type Dated = Parameters<typeof orderRateDate>[0];

/** Part Kwetu Shop sur la livraison, au taux en vigueur le jour de la commande. */
export async function shippingFeeRate() {
  const rates = await loadFeeRates().catch(() => null);
  return (order: Dated) => rates?.(orderRateDate(order)).shippingFeeBps ?? SHIPPING_FEE_BPS_DEFAULT;
}

/**
 * Ce que touche le livreur, même calcul que le versement (checkout) : frais
 * retenus au versement s'il a eu lieu, sinon au taux du jour de la commande. Rien si le
 * support a rendu le transport à l'acheteur.
 */
export function courierGain(
  order: {
    shippingCents: number;
    shippingFeeCents: number;
    product: { currency: string };
    supportRefund?: { shippingRefundCents: number } | null;
  } & Dated,
  feeRate: (order: Dated) => number,
) {
  const fee = order.shippingFeeCents || shippingFeeCents(order.shippingCents, null, undefined, feeRate(order));
  const refunded = (order.supportRefund?.shippingRefundCents ?? 0) > 0;
  return {
    feeCents: fee,
    gainCents: refunded ? 0 : Math.max(0, order.shippingCents - fee),
    currency: parseCurrency(order.product.currency),
  };
}

/** Vignette d'une course : une photo, sinon l'image de la vidéo. */
export function coverOf(images: string[]) {
  const photo = images.find((url) => !isVideoUrl(url));
  return photo ?? (images[0] ? videoPosterUrl(images[0]) : null);
}

const rowSelect = {
  id: true,
  status: true,
  deliveryStage: true,
  courierId: true,
  // Sans elle, un colis échoué mais encore chez le livreur semblait réattribuable.
  courierPickedUpAt: true,
  quantity: true,
  deliveryCommune: true,
  shippingCents: true,
  shippingFeeCents: true,
  etaAt: true,
  createdAt: true,
  paidAt: true,
  deliveredAt: true,
  product: { select: { title: true, images: true, currency: true } },
  supportRefund: { select: { shippingRefundCents: true } },
  shop: { select: { name: true } },
  courier: { select: { id: true, name: true } },
} satisfies Prisma.OrderSelect;

type Row = Prisma.OrderGetPayload<{ select: typeof rowSelect }>;

/** `feeRate` : avec le gain du livreur ; null : sans (la société est payée). */
function deliveryRow(order: Row, feeRate: Awaited<ReturnType<typeof shippingFeeRate>> | null, withCourier: boolean) {
  const stage = currentStage(order);
  const gain = feeRate === null ? null : courierGain(order, feeRate);
  return {
    id: order.id,
    title: order.product.title,
    image: coverOf(order.product.images),
    quantity: order.quantity,
    shop: order.shop.name,
    commune: order.deliveryCommune,
    stage,
    stageLabel: STAGE_LABEL_FR[stage],
    /** Faux tant que le client n'a pas confirmé la réception. */
    confirmed: order.status === "DELIVERED" || order.status === "PICKED_UP",
    orderedAt: order.createdAt,
    etaAt: order.etaAt,
    deliveredAt: order.deliveredAt,
    ...(gain ? { gainCents: gain.gainCents, currency: gain.currency } : {}),
    ...(withCourier
      ? {
          courier: order.courier,
          /** Colis pas encore récupéré : le partenaire peut changer de livreur. */
          canChangeCourier: Boolean(order.courierId) && canChangeCourier(order),
        }
      : {}),
  };
}

async function deliveryPage(
  scope: Prisma.OrderWhereInput,
  params: DeliveryParams,
  view: { gain: boolean; courier: boolean },
) {
  const where: Prisma.OrderWhereInput = {
    AND: [
      scope,
      {
        fulfillmentType: "DELIVERY",
        status: {
          in: params.state === "ongoing" ? [...ONGOING_STATUSES] : [...DELIVERED_STATUSES],
        },
      },
      dateWhere(params),
    ],
  };
  const [rows, total, feeRate] = await Promise.all([
    withDbRetry(() =>
      prisma.order.findMany({
        where,
        select: rowSelect,
        orderBy:
          params.state === "ongoing"
            ? [{ createdAt: "desc" }, { id: "desc" }]
            : [{ deliveredAt: { sort: "desc", nulls: "last" } }, { createdAt: "desc" }, { id: "desc" }],
        skip: (params.page - 1) * PAGE_SIZE,
        take: PAGE_SIZE,
      }),
    ),
    withDbRetry(() => prisma.order.count({ where })),
    view.gain ? shippingFeeRate() : Promise.resolve(null),
  ]);
  return {
    items: rows.map((row) => deliveryRow(row, feeRate, view.courier)),
    page: params.page,
    total,
    hasMore: params.page * PAGE_SIZE < total,
  };
}

/** `withGain` : faux pour un livreur de société, payée à sa place. */
export function listCourierDeliveries(
  courierId: string,
  params: DeliveryParams,
  withGain: boolean,
) {
  return deliveryPage({ courierId }, params, { gain: withGain, courier: false });
}

/** Courses des livreurs de la société, ou d'un seul d'entre eux. */
export function listPartnerDeliveries(
  companyId: string,
  params: DeliveryParams,
  courierId?: string | null,
) {
  const courier = courierId ? { companyId, id: courierId } : { companyId };
  return deliveryPage({ courier }, params, { gain: false, courier: true });
}
