/**
 * Notifications ShipDeal 2.0 : produites côté serveur APRÈS validation de la
 * transaction, une par destinataire (même pour une action groupée), via le
 * moteur central (cloche + push Android / iOS, préférences, reprises).
 * Chaque envoi a une clé `dedupeKey` : une reprise ne crée pas de doublon.
 */
import { createAppNotice, type NoticeKey } from "@/lib/app-notice";
import { formatMoney, parseCurrency } from "@/lib/money";
import { prisma, withDbRetry } from "@/lib/prisma";

export type PreorderNoticeKind =
  | "paid"
  | "newPreorder"
  | "supply"
  | "delay"
  | "partial"
  | "received"
  | "ready"
  | "pickup"
  | "deliveryRequest"
  | "fee"
  | "deliveryPaid"
  | "cancelRequest"
  | "cancelRefused"
  | "refunded"
  | "unavailable"
  // avance à rendre par le vendeur (remboursement en attente)
  | "refundPending"
  | "refundDue"
  | "refundOverdue"
  | "sellerSuspended"
  | "shopReactivated";

export type PreorderNotice = {
  dealId: string;
  kind: PreorderNoticeKind;
  to: "buyer" | "seller";
  /** Rend la clé unique pour un même événement répété légitimement */
  keySuffix?: string;
  vars?: Record<string, string | number | null | undefined>;
};

const KEYS: Record<PreorderNoticeKind, { title: NoticeKey; body: NoticeKey }> = {
  paid: { title: "preorderPaidTitle", body: "preorderPaidBody" },
  newPreorder: { title: "preorderNewTitle", body: "preorderNewBody" },
  supply: { title: "preorderSupplyTitle", body: "preorderSupplyBody" },
  delay: { title: "preorderDelayTitle", body: "preorderDelayBody" },
  partial: { title: "preorderPartialTitle", body: "preorderPartialBody" },
  received: { title: "preorderReceivedTitle", body: "preorderReceivedBody" },
  ready: { title: "preorderReadyTitle", body: "preorderReadyBody" },
  pickup: { title: "preorderPickupTitle", body: "preorderPickupBody" },
  deliveryRequest: {
    title: "preorderDeliveryRequestTitle",
    body: "preorderDeliveryRequestBody",
  },
  fee: { title: "preorderFeeTitle", body: "preorderFeeBody" },
  deliveryPaid: {
    title: "preorderDeliveryPaidTitle",
    body: "preorderDeliveryPaidBody",
  },
  cancelRequest: {
    title: "preorderCancelRequestTitle",
    body: "preorderCancelRequestBody",
  },
  cancelRefused: {
    title: "preorderCancelRefusedTitle",
    body: "preorderCancelRefusedBody",
  },
  refunded: { title: "preorderRefundedTitle", body: "preorderRefundedBody" },
  unavailable: {
    title: "preorderUnavailableTitle",
    body: "preorderUnavailableBody",
  },
  refundPending: { title: "preorderRefundPendingTitle", body: "preorderRefundPendingBody" },
  refundDue: { title: "preorderRefundDueTitle", body: "preorderRefundDueBody" },
  refundOverdue: { title: "preorderRefundOverdueTitle", body: "preorderRefundOverdueBody" },
  sellerSuspended: { title: "preorderSellerSuspendedTitle", body: "preorderSellerSuspendedBody" },
  shopReactivated: { title: "preorderShopReactivatedTitle", body: "preorderShopReactivatedBody" },
};

/** Date estimée neutre (jj/mm/aaaa) : insérée dans les trois langues. */
export function formatEta(date: Date | null | undefined) {
  if (!date) return "";
  const d = String(date.getUTCDate()).padStart(2, "0");
  const m = String(date.getUTCMonth() + 1).padStart(2, "0");
  return `${d}/${m}/${date.getUTCFullYear()}`;
}

export function preorderMoney(cents: number, currency: string) {
  return formatMoney(cents, parseCurrency(currency));
}

export async function sendPreorderNotices(notices: PreorderNotice[]) {
  const unique = new Map<string, PreorderNotice>();
  for (const n of notices) {
    unique.set(`${n.dealId}:${n.kind}:${n.to}:${n.keySuffix ?? ""}`, n);
  }
  for (const notice of unique.values()) {
    try {
      const deal = await withDbRetry(() =>
        prisma.shipDeal.findUnique({
          where: { id: notice.dealId },
          select: {
            id: true,
            token: true,
            buyerUserId: true,
            sellerUserId: true,
            quantity: true,
            allocatedQty: true,
            estimatedReadyAt: true,
            negotiatedCents: true,
            currency: true,
            sellerAdvanceCents: true,
            product: { select: { title: true } },
            buyer: { select: { name: true } },
          },
        }),
      );
      if (!deal) continue;
      const userId = notice.to === "buyer" ? deal.buyerUserId : deal.sellerUserId;
      const vars: Record<string, string> = {
        product: deal.product.title,
        buyer: deal.buyer.name ?? "",
        qty: String(deal.quantity),
        got: String(deal.allocatedQty),
        eta: formatEta(deal.estimatedReadyAt),
        money: preorderMoney(deal.negotiatedCents * deal.quantity, deal.currency),
        // avance versée au vendeur vérifié (prix net, commission déduite)
        net: preorderMoney(
          deal.sellerAdvanceCents ?? deal.negotiatedCents * deal.quantity,
          deal.currency,
        ),
      };
      for (const [k, v] of Object.entries(notice.vars ?? {})) {
        if (v != null) vars[k] = String(v);
      }
      const key = `shipdeal:${deal.id}:${notice.kind}:${notice.to}${
        notice.keySuffix ? `:${notice.keySuffix}` : ""
      }`;
      const sent = await createAppNotice({
        userId,
        text: { ...KEYS[notice.kind], vars },
        href:
          notice.to === "buyer"
            ? `/deal/${deal.token}`
            : notice.kind === "refundDue" || notice.kind === "sellerSuspended"
              ? "/wallet"
              : "/shops/shipdeals?tab=preorders",
        category: "orders",
        eventType: `SHIPDEAL_${notice.kind.toUpperCase()}`,
        dedupeKey: key,
        groupKey: `shipdeal:${deal.id}`,
      });
      // déjà envoyée (reprise) : pas de deuxième trace « notifié »
      if (notice.kind === "ready" && sent?.created) {
        await withDbRetry(() =>
          prisma.$transaction([
            prisma.shipDeal.update({
              where: { id: deal.id },
              data: { readyNotifiedAt: new Date() },
            }),
            prisma.shipDealEvent.create({
              data: {
                shipDealId: deal.id,
                type: "READY_NOTIFIED",
                meta: { dedupeKey: key },
              },
            }),
          ]),
        );
      }
    } catch (error) {
      // Le moteur de notifications reprend lui-même ses envois ; une erreur
      // ici ne doit jamais annuler l'action métier déjà validée.
      console.error("[shipdeal-preorder] notice", notice.kind, error);
    }
  }
}
