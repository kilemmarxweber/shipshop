/** Le détail d'une ligne : qui, combien, et ce qui s'est passé, dans l'ordre. */
import { previewOrderCancel } from "@/lib/cancel-request/service";
import { prisma, withDbRetry } from "@/lib/prisma";
import {
  CANCEL_REQUEST_LABEL,
  MOVEMENT_STATUS_LABEL,
  SERVICE_LABEL,
  WITHDRAWAL_STATUS_LABEL,
  orderStatusWord,
} from "./words";

export type TxDetail = {
  title: string;
  status: string;
  facts: { label: string; value: string }[];
  money: { label: string; amountCents: number; currency: string }[];
  history: { at: Date; text: string; who: string | null }[];
  orderId: string | null;
  requests: {
    id: string;
    status: string;
    statusLabel: string;
    reason: string;
    decisionNote: string | null;
    who: string;
    createdAt: Date;
  }[];
  /** Ce qu'une annulation ferait maintenant ; `null` si la commande est close. */
  cancel: Awaited<ReturnType<typeof previewOrderCancel>> | null;
};

const empty = { facts: [], money: [], history: [], orderId: null, requests: [], cancel: null };

const fact = (label: string, value: string | null | undefined) => (value ? [{ label, value }] : []);

async function orderDetail(orderId: string): Promise<TxDetail | null> {
  const order = await withDbRetry(() =>
    prisma.order.findUnique({
      where: { id: orderId },
      include: {
        buyer: { select: { name: true, phone: true } },
        shop: { select: { name: true, owner: { select: { name: true, phone: true } } } },
        product: { select: { title: true, currency: true } },
        courier: { select: { name: true, phone: true } },
        deliveryEvents: { orderBy: { createdAt: "asc" } },
        cancelRequests: { orderBy: { createdAt: "desc" } },
        supportRefund: true,
      },
    }),
  );
  if (!order) return null;
  const ids = [
    ...order.deliveryEvents.map((e) => e.actorUserId),
    ...order.cancelRequests.map((r) => r.requesterId),
  ].filter((id): id is string => Boolean(id));
  const users = ids.length
    ? await withDbRetry(() =>
        prisma.user.findMany({ where: { id: { in: [...new Set(ids)] } }, select: { id: true, name: true } }),
      )
    : [];
  const nameOf = (id: string | null) => users.find((u) => u.id === id)?.name ?? null;
  const currency = order.product.currency;
  const closed = order.status === "CANCELLED" || order.status === "REFUNDED";
  const contact = (person?: { name: string; phone: string | null } | null) =>
    person ? [person.name, person.phone].filter(Boolean).join(" · ") : null;
  return {
    title: order.product.title,
    status: orderStatusWord(order),
    facts: [
      ...fact("Commande", order.id.slice(-8).toUpperCase()),
      ...fact("Client", contact(order.buyer)),
      ...fact("Business", order.shop.name),
      ...fact("Vendeur", contact(order.shop.owner)),
      ...fact("Livreur", contact(order.courier)),
      ...fact("Quantité", String(order.quantity)),
      ...fact("Remise", order.fulfillmentType === "DELIVERY" ? "Livraison" : "Retrait"),
    ],
    money: [
      { label: "Total payé", amountCents: order.totalCents, currency },
      { label: "Article", amountCents: order.productCents, currency },
      { label: "Livraison", amountCents: order.shippingCents, currency },
      { label: "Commission Kwetu Shop", amountCents: order.saleFeeCents, currency },
      ...(order.supportRefund
        ? [
            {
              label: order.supportRefund.status === "REFUNDED" ? "Remboursé" : "Remboursement attendu",
              amountCents: order.supportRefund.refundCents,
              currency: order.supportRefund.currency,
            },
          ]
        : []),
    ].filter((line) => line.amountCents > 0),
    history: order.deliveryEvents.map((e) => ({
      at: e.createdAt,
      text: e.note || orderStatusWord({ status: e.status }),
      who: nameOf(e.actorUserId),
    })),
    orderId: order.id,
    requests: order.cancelRequests.map((r) => ({
      id: r.id,
      status: r.status,
      statusLabel: CANCEL_REQUEST_LABEL[r.status] ?? r.status,
      reason: r.reason,
      decisionNote: r.decisionNote,
      who: nameOf(r.requesterId) ?? "—",
      createdAt: r.createdAt,
    })),
    cancel: closed ? null : await previewOrderCancel(order.id),
  };
}

async function movementDetail(id: string): Promise<TxDetail | null> {
  const m = await withDbRetry(() =>
    prisma.moneyMovement.findUnique({
      where: { id },
      include: {
        payer: { select: { name: true, phone: true } },
        beneficiary: { select: { name: true, phone: true } },
        audits: { orderBy: { createdAt: "asc" }, include: { actor: { select: { name: true } } } },
      },
    }),
  );
  if (!m) return null;
  return {
    ...empty,
    title: m.kind === "DEPOSIT" ? "Dépôt" : "Envoi d'argent",
    status: MOVEMENT_STATUS_LABEL[m.status] ?? m.status,
    facts: [
      ...fact("Payeur", [m.payer.name, m.payer.phone].filter(Boolean).join(" · ")),
      ...fact("Bénéficiaire", m.beneficiary ? [m.beneficiary.name, m.beneficiary.phone].filter(Boolean).join(" · ") : null),
      ...fact("Moyen", m.provider),
      ...fact("Numéro débité", m.phone),
      ...fact("Référence", m.providerReference),
      ...fact("Note", m.evidenceNote),
    ],
    money: [{ label: "Montant", amountCents: m.amountCents, currency: m.currency }],
    history: m.audits.map((a) => ({ at: a.createdAt, text: a.action, who: a.actor?.name ?? null })),
  };
}

async function withdrawalDetail(id: string): Promise<TxDetail | null> {
  const w = await withDbRetry(() =>
    prisma.withdrawal.findUnique({
      where: { id },
      include: { user: { select: { name: true, phone: true } }, company: { select: { legalName: true } } },
    }),
  );
  if (!w) return null;
  return {
    ...empty,
    title: "Retrait",
    status: WITHDRAWAL_STATUS_LABEL[w.status] ?? w.status,
    facts: [
      ...fact("Demandé par", [w.user.name, w.user.phone].filter(Boolean).join(" · ")),
      ...fact("Société", w.company?.legalName),
      ...fact("Moyen", w.provider),
      ...fact("Numéro crédité", w.phone),
    ],
    money: [
      { label: "Retiré du portefeuille", amountCents: w.grossCents, currency: w.currency },
      { label: "Frais", amountCents: w.feeCents, currency: w.currency },
      { label: "Envoyé", amountCents: w.netCents, currency: w.currency },
    ],
    history: [
      { at: w.createdAt, text: "Retrait demandé", who: w.user.name },
      ...(w.paidAt ? [{ at: w.paidAt, text: "Retrait payé", who: null }] : []),
    ],
  };
}

async function serviceDetail(id: string): Promise<TxDetail | null> {
  const f = await withDbRetry(() => prisma.platformFee.findUnique({ where: { id } }));
  if (!f) return null;
  const shop = f.shopId
    ? await withDbRetry(() => prisma.shop.findUnique({ where: { id: f.shopId! }, select: { name: true } }))
    : null;
  return {
    ...empty,
    title: SERVICE_LABEL[f.kind] ?? f.kind,
    status: f.reversedAt ? "Retiré" : "Encaissé",
    facts: [...fact("Business", shop?.name), ...fact("Précision", f.note)],
    money: [{ label: "Reçu par Kwetu Shop", amountCents: f.amountCents, currency: f.currency }],
    history: [
      { at: f.createdAt, text: "Encaissé", who: null },
      ...(f.reversedAt ? [{ at: f.reversedAt, text: "Retiré des revenus", who: null }] : []),
    ],
  };
}

export function transactionDetail(kind: string, id: string) {
  if (kind === "deposit" || kind === "transfer") return movementDetail(id);
  if (kind === "withdrawal") return withdrawalDetail(id);
  if (kind === "service") return serviceDetail(id);
  // Ventes, remboursements, demandes et signalements : la commande raconte tout.
  return orderDetail(id);
}
