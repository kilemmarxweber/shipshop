/**
 * Suivi des transactions : ventes, argent entré et sorti, remboursements,
 * demandes et services payés, réunis en une liste pour l'équipe Kuetu Shop.
 */
import type { OrderStatus, Prisma } from "@/generated/prisma/client";
import { prisma, withDbRetry } from "@/lib/prisma";
import { afterCursor, mergePage, type TxCursor, type TxKind } from "./cursor";
import {
  CANCEL_REQUEST_LABEL,
  ISSUE_STATUS_LABEL,
  MOVEMENT_STATUS_LABEL,
  SERVICE_LABEL,
  WITHDRAWAL_STATUS_LABEL,
  orderStatusWord,
} from "./words";

export type TxState = "pending" | "done" | "failed";
export const TX_TYPES = ["all", "sale", "deposit", "transfer", "withdrawal", "refund", "request", "service"] as const;
export type TxType = (typeof TX_TYPES)[number];

export type TxRow = {
  id: string;
  kind: TxKind;
  at: Date;
  title: string;
  /** Qui : acheteur, payeur, demandeur… */
  who: string | null;
  shopName: string | null;
  amountCents: number | null;
  currency: string;
  status: string;
  state: TxState;
  /** Pourquoi : motif d'annulation, de remboursement ou de demande. */
  reason: string | null;
  orderId: string | null;
};

export type TxFilter = {
  type: TxType;
  state: TxState | "all";
  shopId: string | null;
  from: Date | null;
  to: Date | null;
  cursor: TxCursor | null;
  limit: number;
};

const ORDER_STATES: Record<TxState, OrderStatus[]> = {
  pending: ["PAID", "ASSIGNED", "FULFILLING", "OUT_FOR_DELIVERY", "READY_FOR_PICKUP", "AWAITING_CONFIRM"],
  done: ["DELIVERED", "PICKED_UP"],
  failed: ["FAILED", "REFUNDED", "CANCELLED"],
};
const MOVEMENT_STATES = {
  pending: ["CREATED", "AWAITING_FUNDS"],
  done: ["POSTED"],
  failed: ["EXPIRED", "FAILED", "REJECTED"],
} as const;
const WITHDRAWAL_STATES = { pending: "PENDING", done: "PAID", failed: "FAILED" } as const;
const REQUEST_STATES: Record<TxState, string[]> = {
  pending: ["PENDING", "APPROVED"],
  done: ["DONE"],
  failed: ["REJECTED", "WITHDRAWN"],
};
export const ISSUE_STATES = {
  pending: ["OPEN", "SELLER_REPLIED", "CHANGE_CONFIRMED"],
  done: ["RESOLVED"],
  failed: ["REJECTED"],
} as const;

function stateIn(map: Record<TxState, readonly string[]>, value: string): TxState {
  return map.pending.includes(value) ? "pending" : map.done.includes(value) ? "done" : "failed";
}

/** Période et place dans la liste, communes à toutes les tables. */
function when(filter: TxFilter, kind: TxKind) {
  const range =
    filter.from || filter.to
      ? { createdAt: { ...(filter.from ? { gte: filter.from } : {}), ...(filter.to ? { lt: filter.to } : {}) } }
      : {};
  return [range, afterCursor(filter.cursor, kind)];
}

const newest = [{ createdAt: "desc" as const }, { id: "desc" as const }];

async function namesOf(ids: (string | null | undefined)[]) {
  const unique = [...new Set(ids.filter((id): id is string => Boolean(id)))];
  if (!unique.length) return new Map<string, string>();
  const users = await withDbRetry(() =>
    prisma.user.findMany({ where: { id: { in: unique } }, select: { id: true, name: true } }),
  );
  return new Map(users.map((user) => [user.id, user.name]));
}

async function sales(filter: TxFilter): Promise<TxRow[]> {
  const rows = await withDbRetry(() =>
    prisma.order.findMany({
      where: {
        AND: [
          ...when(filter, "sale"),
          filter.shopId ? { shopId: filter.shopId } : {},
          filter.state === "all" ? {} : { status: { in: ORDER_STATES[filter.state] } },
        ] as Prisma.OrderWhereInput[],
      },
      orderBy: newest,
      take: filter.limit + 1,
      select: {
        id: true,
        createdAt: true,
        status: true,
        totalCents: true,
        quantity: true,
        deliveryStage: true,
        courierPickedUpAt: true,
        returnedAt: true,
        buyer: { select: { name: true } },
        shop: { select: { name: true } },
        product: { select: { title: true, currency: true } },
      },
    }),
  );
  return rows.map((o) => ({
    id: o.id,
    kind: "sale" as const,
    at: o.createdAt,
    title: o.quantity > 1 ? `${o.product.title} × ${o.quantity}` : o.product.title,
    who: o.buyer.name,
    shopName: o.shop.name,
    amountCents: o.totalCents,
    currency: o.product.currency,
    status: orderStatusWord(o),
    state: stateIn(ORDER_STATES, o.status),
    reason: null,
    orderId: o.id,
  }));
}

async function movements(filter: TxFilter, kind: "deposit" | "transfer", ownerId: string | null): Promise<TxRow[]> {
  if (filter.shopId && !ownerId) return [];
  const rows = await withDbRetry(() =>
    prisma.moneyMovement.findMany({
      where: {
        AND: [
          ...when(filter, kind),
          { kind: kind === "deposit" ? "DEPOSIT" : { in: ["P2P_MM", "P2P_BALANCE"] } },
          ownerId ? { OR: [{ payerUserId: ownerId }, { beneficiaryUserId: ownerId }] } : {},
          filter.state === "all" ? {} : { status: { in: [...MOVEMENT_STATES[filter.state]] } },
        ] as Prisma.MoneyMovementWhereInput[],
      },
      orderBy: newest,
      take: filter.limit + 1,
      include: { payer: { select: { name: true } }, beneficiary: { select: { name: true } } },
    }),
  );
  return rows.map((m) => ({
    id: m.id,
    kind,
    at: m.createdAt,
    title: kind === "deposit" ? "Dépôt" : "Envoi d'argent",
    who: m.beneficiary && kind === "transfer" ? `${m.payer.name} → ${m.beneficiary.name}` : m.payer.name,
    shopName: null,
    amountCents: m.amountCents,
    currency: m.currency,
    status: MOVEMENT_STATUS_LABEL[m.status] ?? m.status,
    state: stateIn(MOVEMENT_STATES, m.status),
    reason: m.evidenceNote,
    orderId: null,
  }));
}

async function withdrawals(filter: TxFilter, ownerId: string | null): Promise<TxRow[]> {
  if (filter.shopId && !ownerId) return [];
  const rows = await withDbRetry(() =>
    prisma.withdrawal.findMany({
      where: {
        AND: [
          ...when(filter, "withdrawal"),
          ownerId ? { userId: ownerId } : {},
          filter.state === "all" ? {} : { status: WITHDRAWAL_STATES[filter.state] },
        ] as Prisma.WithdrawalWhereInput[],
      },
      orderBy: newest,
      take: filter.limit + 1,
      include: { user: { select: { name: true } }, company: { select: { legalName: true } } },
    }),
  );
  const pot = { BUYER: "achats", VENDOR: "ventes", COURIER: "courses" } as Record<string, string>;
  return rows.map((w) => ({
    id: w.id,
    kind: "withdrawal" as const,
    at: w.createdAt,
    title: w.company ? `Retrait de ${w.company.legalName}` : `Retrait (solde ${pot[w.bucket] ?? w.bucket})`,
    who: w.user.name,
    shopName: null,
    amountCents: w.grossCents,
    currency: w.currency,
    status: WITHDRAWAL_STATUS_LABEL[w.status] ?? w.status,
    state: w.status === "PENDING" ? "pending" : w.status === "PAID" ? "done" : "failed",
    reason: null,
    orderId: null,
  }));
}

const ORDER_OF_ROW = {
  select: {
    id: true,
    totalCents: true,
    buyer: { select: { name: true } },
    shop: { select: { name: true } },
    product: { select: { title: true, currency: true } },
  },
} as const;

/** Annulations (historique de la commande) et remboursements après livraison. */
async function refunds(filter: TxFilter): Promise<TxRow[]> {
  const shop = filter.shopId ? { shopId: filter.shopId } : {};
  const [events, supports] = await Promise.all([
    filter.state === "all" || filter.state === "done"
      ? withDbRetry(() =>
          prisma.deliveryEvent.findMany({
            where: {
              AND: [
                ...when(filter, "refund"),
                { status: { in: ["CANCELLED", "REFUNDED"] }, stage: null },
                { order: { ...shop, status: { in: ["CANCELLED", "REFUNDED"] }, supportRefund: null } },
              ] as Prisma.DeliveryEventWhereInput[],
            },
            orderBy: newest,
            take: filter.limit + 1,
            include: { order: ORDER_OF_ROW },
          }),
        )
      : [],
    filter.state === "failed"
      ? []
      : withDbRetry(() =>
          prisma.orderRefund.findMany({
            where: {
              AND: [
                ...when(filter, "refund"),
                shop,
                filter.state === "all"
                  ? {}
                  : { status: filter.state === "pending" ? "PENDING_FUNDS" : "REFUNDED" },
              ] as Prisma.OrderRefundWhereInput[],
            },
            orderBy: newest,
            take: filter.limit + 1,
            include: { order: ORDER_OF_ROW },
          }),
        ),
  ]);
  const [wallet, names] = await Promise.all([
    events.length
      ? withDbRetry(() =>
          prisma.walletTransaction.findMany({
            where: { type: "REFUND", reference: { in: events.map((e) => `REF-${e.orderId.slice(0, 8)}`) } },
            select: { amountCents: true, currency: true, metadata: true },
          }),
        )
      : [],
    namesOf([...events.map((e) => e.actorUserId), ...supports.map((s) => s.decidedById)]),
  ]);
  const paid = new Map(wallet.map((t) => [(t.metadata as { orderId?: string } | null)?.orderId, t]));

  return [
    ...events.map((e) => ({
      id: e.id,
      kind: "refund" as const,
      at: e.createdAt,
      title: `Annulation · ${e.order.product.title}`,
      who: e.actorUserId ? (names.get(e.actorUserId) ?? null) : "Automatique",
      shopName: e.order.shop.name,
      amountCents: paid.get(e.orderId)?.amountCents ?? null,
      currency: paid.get(e.orderId)?.currency ?? e.order.product.currency,
      status: "Remboursé",
      state: "done" as const,
      reason: e.note,
      orderId: e.orderId,
    })),
    ...supports.map((s) => ({
      id: s.id,
      kind: "refund" as const,
      at: s.createdAt,
      title: `Remboursement après livraison · ${s.order.product.title}`,
      who: names.get(s.decidedById) ?? null,
      shopName: s.order.shop.name,
      amountCents: s.refundCents,
      currency: s.currency,
      status: s.status === "REFUNDED" ? "Remboursé" : "En attente du vendeur",
      state: s.status === "REFUNDED" ? ("done" as const) : ("pending" as const),
      reason: s.note,
      orderId: s.orderId,
    })),
  ];
}

/** Demandes d'annulation et signalements : ce qui attend une décision. */
async function requests(filter: TxFilter): Promise<TxRow[]> {
  const [cancels, issues] = await Promise.all([
    withDbRetry(() =>
      prisma.orderCancelRequest.findMany({
        where: {
          AND: [
            ...when(filter, "request"),
            filter.shopId ? { order: { shopId: filter.shopId } } : {},
            filter.state === "all" ? {} : { status: { in: REQUEST_STATES[filter.state] } },
          ] as Prisma.OrderCancelRequestWhereInput[],
        },
        orderBy: newest,
        take: filter.limit + 1,
        include: { order: ORDER_OF_ROW },
      }),
    ),
    withDbRetry(() =>
      prisma.orderIssue.findMany({
        where: {
          AND: [
            ...when(filter, "issue"),
            filter.shopId ? { shopId: filter.shopId } : {},
            filter.state === "all" ? {} : { status: { in: [...ISSUE_STATES[filter.state]] } },
          ] as Prisma.OrderIssueWhereInput[],
        },
        orderBy: newest,
        take: filter.limit + 1,
        include: { order: ORDER_OF_ROW },
      }),
    ),
  ]);
  const names = await namesOf(cancels.map((r) => r.requesterId));
  const asker = { BUYER: "Client", SHOP: "Business", PLATFORM: "Kuetu Shop" } as Record<string, string>;
  return [
    ...cancels.map((r) => ({
      id: r.id,
      kind: "request" as const,
      at: r.createdAt,
      title: `Demande d'annulation · ${r.order.product.title}`,
      who: `${asker[r.requesterRole] ?? r.requesterRole} : ${names.get(r.requesterId) ?? "—"}`,
      shopName: r.order.shop.name,
      amountCents: r.order.totalCents,
      currency: r.order.product.currency,
      status: CANCEL_REQUEST_LABEL[r.status] ?? r.status,
      state: stateIn(REQUEST_STATES, r.status),
      reason: r.reason,
      orderId: r.orderId,
    })),
    ...issues.map((i) => ({
      id: i.id,
      kind: "issue" as const,
      at: i.createdAt,
      title: `Signalement · ${i.order.product.title}`,
      who: i.order.buyer.name,
      shopName: i.order.shop.name,
      amountCents: i.order.totalCents,
      currency: i.order.product.currency,
      status: ISSUE_STATUS_LABEL[i.status] ?? i.status,
      state: stateIn(ISSUE_STATES, i.status),
      reason: i.description,
      orderId: i.orderId,
    })),
  ];
}

/** Services payés à Kuetu Shop : ShopBoost, ShopPro, cadeaux, publicité. */
async function services(filter: TxFilter): Promise<TxRow[]> {
  if (filter.state === "pending") return [];
  const fees = await withDbRetry(() =>
    prisma.platformFee.findMany({
      where: {
        AND: [
          ...when(filter, "service"),
          { kind: { in: ["BOOST", "PRO", "GIFT", "ADS", "LIVE_PASS", "LIVE_PASS_HELD"] } },
          filter.shopId ? { shopId: filter.shopId } : {},
          filter.state === "all" ? {} : { reversedAt: filter.state === "failed" ? { not: null } : null },
        ] as Prisma.PlatformFeeWhereInput[],
      },
      orderBy: newest,
      take: filter.limit + 1,
    }),
  );
  const refOf = (kind: string) =>
    fees.filter((f) => f.kind === kind).map((f) => f.sourceRef?.split(":")[1] ?? "");
  const shopIds = [...new Set(fees.map((f) => f.shopId).filter((id): id is string => Boolean(id)))];
  const [shops, gifts, campaigns] = await Promise.all([
    shopIds.length
      ? withDbRetry(() =>
          prisma.shop.findMany({
            where: { id: { in: shopIds } },
            select: { id: true, name: true, owner: { select: { name: true } } },
          }),
        )
      : [],
    refOf("GIFT").length
      ? withDbRetry(() =>
          prisma.creatorGift.findMany({
            where: { id: { in: refOf("GIFT") } },
            select: { id: true, from: { select: { name: true } }, to: { select: { name: true } } },
          }),
        )
      : [],
    refOf("ADS").length
      ? withDbRetry(() =>
          prisma.brandCampaign.findMany({
            where: { id: { in: refOf("ADS") } },
            select: { id: true, title: true },
          }),
        )
      : [],
  ]);
  return fees.map((f) => {
    const shop = shops.find((s) => s.id === f.shopId);
    const gift = gifts.find((g) => f.sourceRef === `gift:${g.id}`);
    const campaign = campaigns.find((c) => f.sourceRef?.startsWith(`ads:${c.id}:`));
    return {
      id: f.id,
      kind: "service" as const,
      at: f.createdAt,
      title: campaign ? `Publicité · ${campaign.title}` : (SERVICE_LABEL[f.kind] ?? f.kind),
      who: gift ? `${gift.from.name} → ${gift.to.name}` : (shop?.owner?.name ?? null),
      shopName: shop?.name ?? null,
      amountCents: f.amountCents,
      currency: f.currency,
      status: f.reversedAt ? "Retiré" : "Encaissé",
      state: f.reversedAt ? ("failed" as const) : ("done" as const),
      reason: f.note,
      orderId: null,
    };
  });
}

export async function listTransactions(filter: TxFilter) {
  const wants = (type: TxType) => filter.type === "all" || filter.type === type;
  const ownerId = filter.shopId
    ? ((
        await withDbRetry(() =>
          prisma.shop.findUnique({ where: { id: filter.shopId! }, select: { ownerUserId: true } }),
        )
      )?.ownerUserId ?? null)
    : null;
  const groups = await Promise.all([
    wants("sale") ? sales(filter) : [],
    wants("deposit") ? movements(filter, "deposit", ownerId) : [],
    wants("transfer") ? movements(filter, "transfer", ownerId) : [],
    wants("withdrawal") ? withdrawals(filter, ownerId) : [],
    wants("refund") ? refunds(filter) : [],
    wants("request") ? requests(filter) : [],
    wants("service") ? services(filter) : [],
  ]);
  return mergePage<TxRow>(groups, filter.limit);
}

/** Ce qui attend quelqu'un, quelle que soit la période affichée. */
export async function transactionCounters() {
  const [cancels, returns, issues, withdrawalsPending, depositsPending, refundsPending] = await Promise.all([
    prisma.orderCancelRequest.count({ where: { status: "PENDING" } }),
    prisma.orderCancelRequest.count({ where: { status: "APPROVED" } }),
    prisma.orderIssue.count({ where: { status: { in: [...ISSUE_STATES.pending] } } }),
    prisma.withdrawal.count({ where: { status: "PENDING" } }),
    prisma.moneyMovement.count({ where: { status: { in: [...MOVEMENT_STATES.pending] } } }),
    prisma.orderRefund.count({ where: { status: "PENDING_FUNDS" } }),
  ]);
  return { cancels, returns, issues, withdrawals: withdrawalsPending, deposits: depositsPending, refunds: refundsPending };
}
