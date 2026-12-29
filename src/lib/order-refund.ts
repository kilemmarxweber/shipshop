/**
 * Remboursement APRÈS remise, décidé par l'équipe Kwetu Shop sur un
 * signalement (« Signaler un souci »).
 *
 * Règles :
 * 1. la remise a été confirmée (le vendeur a été payé) et la commande n'a
 *    pas déjà été remboursée — un seul remboursement par commande ;
 * 2. l'article est toujours remboursé. Les frais de livraison ne le sont que
 *    si le livreur n'a jamais récupéré l'article (la course n'a pas eu lieu) ;
 * 3. on reprend au vendeur exactement ce qu'il a reçu pour cette vente (prix
 *    net + ShipCash), montants lus dans le journal. Les commissions Kwetu Shop
 *    de la vente sont annulées ;
 * 4. si son portefeuille ne couvre pas la somme, rien ne bouge : le
 *    remboursement reste en attente (PENDING_FUNDS), ses retraits, transferts
 *    et précommandes sont bloqués, et l'acheteur est remboursé dès que le
 *    portefeuille couvre la somme. Délai dépassé : boutiques suspendues ;
 * 5. les parts versées au créateur et au livreur sont reprises dans le pot où
 *    elles ont été versées, dans la limite du disponible ; Kwetu Shop prend le
 *    reste à sa charge (sortie de trésorerie tracée).
 *
 * Jamais de solde négatif, jamais de crédit sans contrepartie. N'importe pas
 * checkout.ts.
 */
import type { Prisma } from "@/generated/prisma/client";
import { createAppNotice } from "@/lib/app-notice";
import { companyPaidFor, reclaimCompanyDelivery } from "@/lib/company-wallet/ledger";
import { DeliveryError } from "@/lib/delivery/error";
import { issueFiles } from "@/lib/issue-return";
import { formatMoney, parseCurrency, walletCents } from "@/lib/money";
import { lockWallet } from "@/lib/payments/ledger";
import {
  absorbInTreasury,
  reverseSaleFee,
  reverseShippingFee,
} from "@/lib/platform-ledger";
import { prisma, withDbRetry } from "@/lib/prisma";
import {
  activeAdvanceForOrder,
  reclaimSellerAdvance,
} from "@/lib/shipdeal-preorder/advance";
import {
  reactivateSellerShopsIfClear,
  refundDueDeadlineFrom,
  suspendSellerShops,
} from "@/lib/shipdeal-preorder/refund-due";
import { closeRuns } from "@/lib/shipments/issue-run";
import { onShipDealSupportRefunded } from "@/lib/shipdeal-preorder/settle";
import {
  recordShipRewardsClawback,
  shipCashToReclaim,
} from "@/lib/shiprewards/grant";
import {
  applyBucketDelta,
  drainBucketsData,
  getBucketCents,
  type WalletBucketName,
} from "@/lib/wallet-buckets";

type Tx = Prisma.TransactionClient;

export const ORDER_REFUND_PENDING = "PENDING_FUNDS";
export const ORDER_REFUND_DONE = "REFUNDED";

export class OrderRefundError extends Error {
  constructor(
    message: string,
    readonly code: string,
    readonly status = 400,
  ) {
    super(message);
    this.name = "OrderRefundError";
  }
}

/** Preuve retenue que le livreur a récupéré l'article. */
export type PickupProof = "PARCEL_SCAN" | "COURIER_PICKUP" | "COURIER_DELIVERY";

export type OrderRefundPlan = {
  orderId: string;
  shopId: string;
  buyerId: string;
  sellerUserId: string | null;
  currency: string;
  delivery: boolean;
  /** Article récupéré par le livreur (null : jamais, ou retrait en boutique). */
  pickupProof: PickupProof | null;
  shippingPaidCents: number;
  productRefundCents: number;
  shippingRefundCents: number;
  refundCents: number;
  sellerNetCents: number;
  shipCashCents: number;
  /** Ce que le vendeur doit rendre : prix net reçu + ShipCash. */
  sellerDueCents: number;
  saleFeeCents: number;
  creatorFeeCents: number;
};

const ORDER_INCLUDE = {
  product: { select: { currency: true, title: true } },
  shop: { select: { ownerUserId: true } },
  courier: { select: { userId: true } },
  parcelLabel: { select: { scannedAt: true } },
  supportRefund: { select: { id: true } },
} satisfies Prisma.OrderInclude;

type RefundOrder = Prisma.OrderGetPayload<{ include: typeof ORDER_INCLUDE }>;

/**
 * Le livreur a-t-il récupéré l'article ? Seuls ses propres gestes comptent :
 * scan du colis, « Colis récupéré », ou une étape de livraison qu'il a
 * lui-même validée. Un statut « en livraison » posé par la boutique ne prouve
 * rien.
 */
async function findPickupProof(
  tx: Tx,
  order: RefundOrder,
): Promise<PickupProof | null> {
  if (order.fulfillmentType !== "DELIVERY") return null;
  if (order.parcelLabel?.scannedAt) return "PARCEL_SCAN";
  if (order.courierPickedUpAt) return "COURIER_PICKUP";
  if (!order.courier?.userId) return null;
  const event = await tx.deliveryEvent.findFirst({
    where: {
      orderId: order.id,
      actorUserId: order.courier.userId,
      status: { in: ["OUT_FOR_DELIVERY", "AWAITING_CONFIRM", "DELIVERED"] },
    },
    select: { id: true },
  });
  return event ? "COURIER_DELIVERY" : null;
}

/** Écriture du journal liée à une commande (référence courte + id complet). */
async function orderWalletTxn(
  tx: Tx,
  orderId: string,
  prefix: "ESC" | "CRE" | "CRR",
) {
  return tx.walletTransaction.findFirst({
    where: {
      reference: `${prefix}-${orderId.slice(0, 8)}`,
      status: "SUCCESS",
      metadata: { path: ["orderId"], equals: orderId },
    },
    orderBy: { createdAt: "asc" },
    select: {
      amountCents: true,
      currency: true,
      wallet: { select: { userId: true } },
    },
  });
}

/** Calcule le remboursement sans rien écrire. */
export async function planOrderRefund(
  tx: Tx,
  orderId: string,
): Promise<OrderRefundPlan> {
  const order = await tx.order.findUnique({
    where: { id: orderId },
    include: ORDER_INCLUDE,
  });
  if (!order) {
    throw new OrderRefundError("Commande introuvable", "ORDER_NOT_FOUND", 404);
  }
  if (order.supportRefund) {
    throw new OrderRefundError(
      "Un remboursement a déjà été décidé pour cette commande.",
      "ALREADY_DECIDED",
      409,
    );
  }
  if (await tx.lossClaim.count({ where: { OR: [{ orderId }, { replacementOrderId: orderId }] } })) {
    throw new OrderRefundError(
      "Colis perdu ou remplacé : réglé par le dossier de perte.",
      "ORDER_CLOSED",
      409,
    );
  }
  if (order.status === "REFUNDED" || order.status === "CANCELLED") {
    throw new OrderRefundError(
      "Commande déjà annulée ou remboursée.",
      "ORDER_CLOSED",
      409,
    );
  }
  if (!order.escrowReleasedAt) {
    throw new OrderRefundError(
      "Le vendeur n'a pas encore été payé : utilisez l'annulation normale de la commande.",
      "NOT_HANDED_OVER",
      409,
    );
  }

  const currency = parseCurrency(order.product.currency);
  const delivery = order.fulfillmentType === "DELIVERY";
  const pickupProof = await findPickupProof(tx, order);
  const shippingPaidCents = delivery ? Math.max(0, order.shippingCents) : 0;
  const productRefundCents = Math.max(0, order.productCents);
  const shippingRefundCents = pickupProof ? 0 : shippingPaidCents;

  const paid = await orderWalletTxn(tx, order.id, "ESC");
  const advance =
    order.purchaseType === "SHIPDEAL"
      ? await activeAdvanceForOrder(tx, order.id)
      : null;
  const sellerNetCents = advance
    ? advance.netCents
    : (paid?.amountCents ??
      Math.max(
        0,
        productRefundCents - order.saleFeeCents - order.creatorFeeCents,
      ));
  const shipCash = await shipCashToReclaim(tx, order.id);
  const shipCashCents =
    shipCash && parseCurrency(shipCash.currency) === currency
      ? shipCash.cents
      : 0;

  return {
    orderId: order.id,
    shopId: order.shopId,
    buyerId: order.buyerId,
    sellerUserId: paid?.wallet.userId ?? order.shop.ownerUserId,
    currency,
    delivery,
    pickupProof,
    shippingPaidCents,
    productRefundCents,
    shippingRefundCents,
    refundCents: productRefundCents + shippingRefundCents,
    sellerNetCents,
    shipCashCents,
    sellerDueCents: sellerNetCents + shipCashCents,
    saleFeeCents: order.saleFeeCents,
    creatorFeeCents: order.creatorFeeCents,
  };
}

/** Le portefeuille du vendeur couvre-t-il ce qu'il doit rendre ? */
export async function sellerCoverage(tx: Tx, plan: OrderRefundPlan) {
  if (plan.sellerDueCents <= 0) return { covered: true, missingCents: 0 };
  const wallet = plan.sellerUserId
    ? await tx.wallet.findUnique({ where: { userId: plan.sellerUserId } })
    : null;
  const available = wallet
    ? walletCents(wallet, parseCurrency(plan.currency))
    : 0;
  const missingCents = Math.max(0, plan.sellerDueCents - available);
  return { covered: missingCents === 0, missingCents };
}

export type OrderRefundNotice = {
  refundId: string;
  kind:
    | "done"
    | "pending"
    | "overdue"
    | "due"
    | "reclaimed"
    | "suspended"
    | "reactivated"
    | "share";
  to: "buyer" | "seller" | "other";
  /** Destinataire et montant, pour « share » (créateur, livreur). */
  userId?: string;
  cents?: number;
};

type SettleResult = {
  status: "refunded" | "waiting" | "suspended" | "noop";
  notices: OrderRefundNotice[];
};

/**
 * Décision du support : fige les montants, clôt le signalement, puis
 * rembourse tout de suite si le portefeuille du vendeur couvre la somme.
 */
export async function decideOrderRefund(
  tx: Tx,
  input: {
    issueId: string;
    supportUserId: string;
    note: string;
    /** Montant affiché au support ; refus si le calcul a changé depuis. */
    expectedRefundCents?: number;
    now?: Date;
  },
) {
  const now = input.now ?? new Date();
  const issue = await tx.orderIssue.findUnique({
    where: { id: input.issueId },
    include: { refund: { select: { id: true } } },
  });
  if (!issue) {
    throw new OrderRefundError(
      "Signalement introuvable",
      "ISSUE_NOT_FOUND",
      404,
    );
  }
  if (issue.buyerId === input.supportUserId) {
    throw new OrderRefundError(
      "Vous êtes l'acheteur de cette commande : un autre membre de l'équipe doit décider.",
      "CONFLICT_OF_INTEREST",
      403,
    );
  }
  // Deux décisions en même temps sur la commande : la deuxième attend ici,
  // puis voit le remboursement déjà créé.
  await lockOrder(tx, issue.orderId);
  if ((await issueFiles([issue], tx)).get(issue.id)?.returnState === "AUTHORIZED") {
    throw new OrderRefundError(
      "Retour autorisé : confirmez d'abord que la boutique a reçu l'article.",
      "RETURN_PENDING",
      409,
    );
  }
  // Nouvelle livraison payée et pas commencée : son prix est rendu au client.
  await tx.orderIssue.updateMany({ where: { id: issue.id }, data: { updatedAt: now } });
  await closeRuns(tx, issue.id, input.supportUserId).catch((error) => {
    if (error instanceof DeliveryError) throw new OrderRefundError(error.message, error.code ?? "RUN_OPEN", error.status);
    throw error;
  });
  const plan = await planOrderRefund(tx, issue.orderId);
  if (plan.refundCents <= 0) {
    throw new OrderRefundError(
      "Rien à rembourser sur cette commande.",
      "NOTHING_TO_REFUND",
      409,
    );
  }
  if (!plan.sellerUserId) {
    throw new OrderRefundError(
      "Boutique sans propriétaire : remboursement impossible.",
      "SELLER_NOT_FOUND",
      409,
    );
  }
  if (
    input.expectedRefundCents != null &&
    input.expectedRefundCents !== plan.refundCents
  ) {
    throw new OrderRefundError(
      `Le montant a changé : ${formatMoney(plan.refundCents, plan.currency)} à rembourser. Vérifiez puis confirmez de nouveau.`,
      "AMOUNT_CHANGED",
      409,
    );
  }

  const note = input.note.trim().slice(0, 500);
  const refund = await tx.orderRefund.create({
    data: {
      orderId: plan.orderId,
      issueId: issue.id,
      shopId: plan.shopId,
      buyerId: plan.buyerId,
      sellerUserId: plan.sellerUserId,
      decidedById: input.supportUserId,
      note,
      currency: plan.currency,
      productRefundCents: plan.productRefundCents,
      shippingRefundCents: plan.shippingRefundCents,
      refundCents: plan.refundCents,
      sellerDueCents: plan.sellerDueCents,
      status: ORDER_REFUND_PENDING,
      dueDeadline: refundDueDeadlineFrom(now),
      breakdown: {
        sellerNetCents: plan.sellerNetCents,
        shipCashCents: plan.shipCashCents,
        saleFeeCents: plan.saleFeeCents,
        creatorFeeCents: plan.creatorFeeCents,
        shippingPaidCents: plan.shippingPaidCents,
        pickupProof: plan.pickupProof,
        issueStatusBefore: issue.status,
      },
    },
  });
  await tx.paymentAudit.create({
    data: {
      actorType: "OWNER",
      actorUserId: input.supportUserId,
      action: "ORDER_REFUND_DECIDED",
      detail: {
        refundId: refund.id,
        orderId: plan.orderId,
        issueId: issue.id,
        refundCents: plan.refundCents,
        shippingRefundCents: plan.shippingRefundCents,
        sellerDueCents: plan.sellerDueCents,
        currency: plan.currency,
        pickupProof: plan.pickupProof,
      },
    },
  });

  // Signalement tranché : clos (avec les autres signalements encore ouverts
  // sur la commande), et plus de message « urgent non lu ».
  await tx.orderIssue.updateMany({
    where: {
      orderId: plan.orderId,
      OR: [{ id: issue.id }, { status: { in: ["OPEN", "SELLER_REPLIED"] } }],
    },
    data: { status: "RESOLVED", resolvedAt: now },
  });
  await tx.message.updateMany({
    where: {
      orderIssue: { orderId: plan.orderId },
      isUrgent: true,
      requiresAck: true,
    },
    data: { requiresAck: false, readAt: now },
  });

  const settled = await settleOrderRefund(tx, { refundId: refund.id, now });
  if (issue.conversationId) {
    const amount = formatMoney(plan.refundCents, plan.currency);
    const lines = [
      settled.status === "refunded"
        ? `Équipe Kwetu Shop : commande remboursée (${amount}).`
        : `Équipe Kwetu Shop : remboursement de ${amount} accordé. Il sera versé dès que la boutique aura rendu l'argent de la vente.`,
      shippingLine(plan),
      note ? `Motif : ${note}` : null,
    ].filter(Boolean);
    await tx.message.create({
      data: {
        conversationId: issue.conversationId,
        senderId: input.supportUserId,
        body: lines.join("\n"),
        kind: "ISSUE_RESOLUTION",
        orderIssueId: issue.id,
      },
    });
    await tx.conversation.update({
      where: { id: issue.conversationId },
      data: { updatedAt: now },
    });
  }

  const notices =
    settled.status === "refunded"
      ? settled.notices
      : ([
          { refundId: refund.id, kind: "pending", to: "buyer" },
          { refundId: refund.id, kind: "due", to: "seller" },
        ] as OrderRefundNotice[]);
  return { refundId: refund.id, status: settled.status, plan, notices };
}

function shippingLine(plan: OrderRefundPlan) {
  if (plan.shippingPaidCents <= 0) return null;
  return plan.shippingRefundCents > 0
    ? "Les frais de livraison sont inclus : le livreur n'a pas récupéré l'article."
    : "Les frais de livraison ne sont pas remboursés : le livreur avait récupéré l'article.";
}

async function lockOrder(tx: Tx, orderId: string) {
  await tx.order.updateMany({
    where: { id: orderId },
    data: { updatedAt: new Date() },
  });
}

/** Débite un portefeuille verrouillé et écrit la ligne de journal. */
async function debitWallet(
  tx: Tx,
  input: {
    userId: string;
    cents: number;
    currency: string;
    buckets: WalletBucketName[];
    type: "ADJUSTMENT" | "SHIPCASH_CLAWBACK";
    reference: string;
    metadata: Prisma.InputJsonObject;
  },
) {
  const currency = parseCurrency(input.currency);
  const wallet = await tx.wallet.findUniqueOrThrow({
    where: { userId: input.userId },
  });
  await tx.wallet.update({
    where: { id: wallet.id },
    data: drainBucketsData(wallet, currency, input.cents, input.buckets),
  });
  await tx.walletTransaction.create({
    data: {
      walletId: wallet.id,
      type: input.type,
      amountCents: -input.cents,
      currency,
      balanceAfterCents: walletCents(wallet, currency) - input.cents,
      provider: "INTERNAL",
      status: "SUCCESS",
      reference: input.reference,
      metadata: input.metadata,
    },
  });
}

/**
 * Reprend une part déjà versée (créateur, livreur) dans le pot où elle a été
 * versée, dans la limite du disponible. Kwetu Shop absorbe ce qui manque : ces
 * personnes ne sont pas en faute, leurs autres pots ne sont pas touchés.
 */
async function reclaimShare(
  tx: Tx,
  input: {
    refundId: string;
    orderId: string;
    userId: string;
    cents: number;
    currency: string;
    bucket: WalletBucketName;
    reference: string;
    role: "creator" | "courier";
  },
) {
  const currency = parseCurrency(input.currency);
  const wallet = await tx.wallet.findUnique({
    where: { userId: input.userId },
  });
  let taken = 0;
  if (wallet) {
    await lockWallet(tx, wallet.id);
    const locked = await tx.wallet.findUniqueOrThrow({
      where: { id: wallet.id },
    });
    taken = Math.min(
      input.cents,
      getBucketCents(locked, input.bucket, currency),
      walletCents(locked, currency),
    );
    if (taken > 0) {
      await debitWallet(tx, {
        userId: input.userId,
        cents: taken,
        currency,
        buckets: [input.bucket],
        type: "ADJUSTMENT",
        reference: input.reference,
        metadata: {
          orderId: input.orderId,
          orderRefundId: input.refundId,
          role: input.role,
          dueCents: input.cents,
          orderRefundReclaim: true,
        },
      });
    }
  }
  if (taken < input.cents) {
    await absorbInTreasury(tx, {
      amountCents: input.cents - taken,
      currency,
      reason: input.role === "creator" ? "CREATOR_SHARE" : "COURIER_SHARE",
      orderId: input.orderId,
      detail: { refundId: input.refundId },
    });
  }
  return taken;
}

/**
 * Exécute un remboursement décidé si le portefeuille du vendeur le couvre.
 * Sinon il reste en attente ; délai dépassé, les boutiques sont suspendues
 * (une seule fois). Rejouable : un remboursement déjà fait n'est pas refait.
 */
export async function settleOrderRefund(
  tx: Tx,
  input: { refundId: string; now?: Date },
): Promise<SettleResult> {
  const now = input.now ?? new Date();
  // Verrou : une seule exécution à la fois, et seulement si encore en attente.
  const claimed = await tx.orderRefund.updateMany({
    where: { id: input.refundId, status: ORDER_REFUND_PENDING },
    data: { updatedAt: now },
  });
  if (claimed.count === 0) return { status: "noop", notices: [] };
  const refund = await tx.orderRefund.findUniqueOrThrow({
    where: { id: input.refundId },
  });
  await lockOrder(tx, refund.orderId);
  const order = await tx.order.findUniqueOrThrow({
    where: { id: refund.orderId },
    include: ORDER_INCLUDE,
  });
  const currency = parseCurrency(refund.currency);
  const sellerId = refund.sellerUserId;

  if (refund.sellerDueCents > 0) {
    const wallet = await tx.wallet.findUnique({ where: { userId: sellerId } });
    if (wallet) await lockWallet(tx, wallet.id);
    const locked = wallet
      ? await tx.wallet.findUniqueOrThrow({ where: { id: wallet.id } })
      : null;
    const available = locked ? walletCents(locked, currency) : 0;
    if (available < refund.sellerDueCents) {
      return waitOrSuspend(tx, refund, now);
    }
  }

  const ref = order.id.slice(0, 8);
  const frozen = (refund.breakdown ?? {}) as {
    sellerNetCents?: number;
    shipCashCents?: number;
  };
  const shipCashCents = frozen.shipCashCents ?? 0;
  const sellerNetCents =
    frozen.sellerNetCents ?? refund.sellerDueCents - shipCashCents;
  const reason = `Remboursement support ${refund.id}`;

  // 1. Le vendeur rend ce qu'il a reçu pour cette vente.
  let productSources = 0;
  if (sellerNetCents > 0) {
    const advance =
      order.purchaseType === "SHIPDEAL"
        ? await activeAdvanceForOrder(tx, order.id)
        : null;
    if (advance) {
      const reclaimed = await reclaimSellerAdvance(tx, {
        dealId: advance.dealId,
        reason,
        by: "other",
      });
      productSources += reclaimed.reclaimedCents;
    } else {
      await debitWallet(tx, {
        userId: sellerId,
        cents: sellerNetCents,
        currency,
        buckets: ["VENDOR", "BUYER", "COURIER"],
        type: "ADJUSTMENT",
        reference: `CLW-${ref}`,
        metadata: {
          orderId: order.id,
          orderRefundId: refund.id,
          shopId: order.shopId,
          orderRefundReclaim: true,
        },
      });
      productSources += sellerNetCents;
    }
  }
  if (shipCashCents > 0) {
    await debitWallet(tx, {
      userId: sellerId,
      cents: shipCashCents,
      currency,
      buckets: ["VENDOR", "BUYER", "COURIER"],
      type: "SHIPCASH_CLAWBACK",
      reference: `SCC-${ref}`,
      metadata: {
        orderId: order.id,
        orderRefundId: refund.id,
        shopId: order.shopId,
        label: "ShopCash",
      },
    });
    await recordShipRewardsClawback(tx, order);
  }

  // 2. Commission de vente annulée, part du créateur reprise.
  const notices: OrderRefundNotice[] = [];
  const saleFee = await reverseSaleFee(tx, order.id);
  productSources += saleFee?.amountCents ?? 0;
  const creatorTxn = await orderWalletTxn(tx, order.id, "CRE");
  if (creatorTxn && creatorTxn.amountCents > 0) {
    const taken = await reclaimShare(tx, {
      refundId: refund.id,
      orderId: order.id,
      userId: creatorTxn.wallet.userId,
      cents: creatorTxn.amountCents,
      currency,
      bucket: "BUYER",
      reference: `CRE-CLW-${ref}`,
      role: "creator",
    });
    productSources += creatorTxn.amountCents;
    if (taken > 0) {
      notices.push({
        refundId: refund.id,
        kind: "share",
        to: "other",
        userId: creatorTxn.wallet.userId,
        cents: taken,
      });
    }
  }
  // Écart d'arrondi ou commission non retrouvée (anciennes commandes) :
  // l'acheteur est remboursé en entier, l'écart est écrit en trésorerie.
  if (productSources < refund.productRefundCents) {
    await absorbInTreasury(tx, {
      amountCents: refund.productRefundCents - productSources,
      currency,
      reason: "PRODUCT_GAP",
      orderId: order.id,
      detail: { refundId: refund.id },
    });
  }

  // 3. Transport : rendu seulement si la course n'a pas eu lieu.
  if (refund.shippingRefundCents > 0) {
    let shippingSources = 0;
    const companyPaid = await companyPaidFor(tx, order.id);
    const courierTxn = companyPaid ? null : await orderWalletTxn(tx, order.id, "CRR");
    if (companyPaid) {
      const taken = await reclaimCompanyDelivery(tx, companyPaid);
      shippingSources += companyPaid.amountCents;
      if (taken < companyPaid.amountCents) {
        await absorbInTreasury(tx, {
          amountCents: companyPaid.amountCents - taken,
          currency,
          reason: "COURIER_SHARE",
          orderId: order.id,
          detail: { refundId: refund.id, companyId: companyPaid.companyId },
        });
      }
      if (taken > 0) {
        const owners = await tx.courierCompanyMember.findMany({
          where: { companyId: companyPaid.companyId, role: "owner" },
          select: { userId: true },
        });
        for (const owner of owners) {
          notices.push({
            refundId: refund.id,
            kind: "share",
            to: "other",
            userId: owner.userId,
            cents: taken,
          });
        }
      }
    } else if (courierTxn && courierTxn.amountCents > 0) {
      const taken = await reclaimShare(tx, {
        refundId: refund.id,
        orderId: order.id,
        userId: courierTxn.wallet.userId,
        cents: courierTxn.amountCents,
        currency,
        bucket: "COURIER",
        reference: `CRR-CLW-${ref}`,
        role: "courier",
      });
      shippingSources += courierTxn.amountCents;
      if (taken > 0) {
        notices.push({
          refundId: refund.id,
          kind: "share",
          to: "other",
          userId: courierTxn.wallet.userId,
          cents: taken,
        });
      }
    }
    const shippingFee = await reverseShippingFee(tx, order.id);
    shippingSources += shippingFee?.amountCents ?? 0;
    // Transport jamais versé : il est encore retenu, rien à reprendre. Versé
    // en partie (arrondi) : l'écart est écrit en trésorerie.
    if (shippingSources > 0 && shippingSources < refund.shippingRefundCents) {
      await absorbInTreasury(tx, {
        amountCents: refund.shippingRefundCents - shippingSources,
        currency,
        reason: "SHIPPING_GAP",
        orderId: order.id,
        detail: { refundId: refund.id },
      });
    }
  }

  // 4. L'acheteur est remboursé.
  const buyerWallet = await tx.wallet.upsert({
    where: { userId: refund.buyerId },
    create: { userId: refund.buyerId, balanceCents: 0, currency: "USD" },
    update: {},
  });
  await lockWallet(tx, buyerWallet.id);
  const buyer = await tx.wallet.findUniqueOrThrow({
    where: { id: buyerWallet.id },
  });
  await tx.wallet.update({
    where: { id: buyer.id },
    data: applyBucketDelta(buyer, currency, refund.refundCents, "BUYER"),
  });
  await tx.walletTransaction.create({
    data: {
      walletId: buyer.id,
      type: "REFUND",
      amountCents: refund.refundCents,
      currency,
      balanceAfterCents: walletCents(buyer, currency) + refund.refundCents,
      provider: "INTERNAL",
      status: "SUCCESS",
      reference: `REF-${ref}`,
      metadata: {
        orderId: order.id,
        productId: order.productId,
        orderRefundId: refund.id,
        toStatus: "REFUNDED",
        productRefund: refund.productRefundCents,
        shippingRefund: refund.shippingRefundCents,
        fee: 0,
      },
    },
  });

  // 5. Commande close. Le stock n'est pas remis en vente : l'article est
  // chez l'acheteur et un souci a été signalé.
  await tx.order.update({
    where: { id: order.id },
    data: {
      status: "REFUNDED",
      ...(refund.shippingRefundCents > 0 ? { shippingFeePending: false } : {}),
    },
  });
  await tx.deliveryEvent.create({
    data: {
      orderId: order.id,
      status: "REFUNDED",
      note: "Remboursement accordé par l'équipe Kwetu Shop",
      actorUserId: refund.decidedById,
    },
  });
  if (order.purchaseType === "SHIPDEAL") {
    await onShipDealSupportRefunded(tx, {
      orderId: order.id,
      actorUserId: refund.decidedById,
      refundCents: refund.refundCents,
    });
  }
  await tx.orderRefund.update({
    where: { id: refund.id },
    data: { status: ORDER_REFUND_DONE, refundedAt: now },
  });
  await tx.paymentAudit.create({
    data: {
      actorType: "SYSTEM",
      action: "ORDER_REFUND_SETTLED",
      detail: {
        refundId: refund.id,
        orderId: order.id,
        refundCents: refund.refundCents,
        sellerDueCents: refund.sellerDueCents,
        currency,
      },
    },
  });

  notices.push(
    { refundId: refund.id, kind: "done", to: "buyer" },
    { refundId: refund.id, kind: "reclaimed", to: "seller" },
  );
  if ((await reactivateSellerShopsIfClear(tx, sellerId, now)) > 0) {
    notices.push({ refundId: refund.id, kind: "reactivated", to: "seller" });
  }
  return { status: "refunded", notices };
}

async function waitOrSuspend(
  tx: Tx,
  refund: {
    id: string;
    sellerUserId: string;
    orderId: string;
    dueDeadline: Date | null;
    suspendedAt: Date | null;
  },
  now: Date,
): Promise<SettleResult> {
  if (
    !refund.dueDeadline ||
    refund.dueDeadline.getTime() > now.getTime() ||
    refund.suspendedAt
  ) {
    return { status: "waiting", notices: [] };
  }
  const shops = await suspendSellerShops(tx, refund.sellerUserId, now);
  await tx.orderRefund.update({
    where: { id: refund.id },
    data: { suspendedAt: now },
  });
  await tx.paymentAudit.create({
    data: {
      actorType: "SYSTEM",
      action: "ORDER_REFUND_OVERDUE",
      detail: { refundId: refund.id, orderId: refund.orderId, shops },
    },
  });
  return {
    status: "suspended",
    notices: [
      { refundId: refund.id, kind: "suspended", to: "seller" },
      { refundId: refund.id, kind: "overdue", to: "buyer" },
    ],
  };
}

/** Relance les remboursements en attente (tâche périodique). */
export async function runOrderRefundJob(
  opts: { limit?: number; now?: Date; shopIds?: string[] } = {},
) {
  const now = opts.now ?? new Date();
  const due = await withDbRetry(() =>
    prisma.orderRefund.findMany({
      where: {
        status: ORDER_REFUND_PENDING,
        ...(opts.shopIds ? { shopId: { in: opts.shopIds } } : {}),
      },
      orderBy: { createdAt: "asc" },
      take: opts.limit ?? 100,
      select: { id: true },
    }),
  );
  const summary = {
    checked: due.length,
    refunded: 0,
    suspended: 0,
    waiting: 0,
    failed: 0,
  };
  const notices: OrderRefundNotice[] = [];
  for (const row of due) {
    try {
      const result = await prisma.$transaction(
        (tx) => settleOrderRefund(tx, { refundId: row.id, now }),
        { timeout: 20_000 },
      );
      if (result.status === "refunded") summary.refunded += 1;
      else if (result.status === "suspended") summary.suspended += 1;
      else if (result.status === "waiting") summary.waiting += 1;
      notices.push(...result.notices);
    } catch (error) {
      summary.failed += 1;
      console.error("[order-refund]", row.id, error);
    }
  }
  if (notices.length) await sendOrderRefundNotices(notices);
  return summary;
}

const NOTICE_KEYS = {
  done: { titleKey: "orderRefundDoneTitle", bodyKey: "orderRefundDoneBody" },
  pending: {
    titleKey: "orderRefundPendingTitle",
    bodyKey: "orderRefundPendingBody",
  },
  overdue: {
    titleKey: "orderRefundOverdueTitle",
    bodyKey: "orderRefundOverdueBody",
  },
  due: { titleKey: "orderRefundDueTitle", bodyKey: "orderRefundDueBody" },
  reclaimed: {
    titleKey: "orderRefundReclaimedTitle",
    bodyKey: "orderRefundReclaimedBody",
  },
  suspended: {
    titleKey: "orderRefundSuspendedTitle",
    bodyKey: "orderRefundSuspendedBody",
  },
  reactivated: {
    titleKey: "orderRefundReactivatedTitle",
    bodyKey: "orderRefundReactivatedBody",
  },
  share: { titleKey: "orderRefundShareTitle", bodyKey: "orderRefundShareBody" },
} as const;

/** jj/mm/aaaa (neutre : inséré dans les trois langues). */
function day(date: Date | null) {
  if (!date) return "";
  const d = String(date.getUTCDate()).padStart(2, "0");
  const m = String(date.getUTCMonth() + 1).padStart(2, "0");
  return `${d}/${m}/${date.getUTCFullYear()}`;
}

/** À appeler après validation de la transaction. Ne lève jamais. */
export async function sendOrderRefundNotices(notices: OrderRefundNotice[]) {
  for (const notice of notices) {
    try {
      const refund = await withDbRetry(() =>
        prisma.orderRefund.findUnique({
          where: { id: notice.refundId },
          include: {
            order: { select: { product: { select: { title: true } } } },
          },
        }),
      );
      if (!refund) continue;
      const userId =
        notice.to === "buyer"
          ? refund.buyerId
          : notice.to === "seller"
            ? refund.sellerUserId
            : notice.userId;
      if (!userId) continue;
      const toWallet =
        notice.to !== "buyer" && notice.kind !== "reactivated";
      await createAppNotice({
        userId,
        text: {
          title: NOTICE_KEYS[notice.kind].titleKey,
          body: NOTICE_KEYS[notice.kind].bodyKey,
          vars: {
            product: refund.order.product.title,
            money: formatMoney(refund.refundCents, refund.currency),
            due: formatMoney(
              notice.cents ?? refund.sellerDueCents,
              refund.currency,
            ),
            deadline: day(refund.dueDeadline),
          },
        },
        href: toWallet
          ? "/wallet"
          : notice.to === "buyer"
            ? `/orders/${refund.orderId}`
            : "/shops",
        category: "orders",
        eventType: `ORDER_REFUND_${notice.kind.toUpperCase()}`,
        dedupeKey: `order-refund:${refund.id}:${notice.kind}:${userId}`,
        groupKey: `order:${refund.orderId}`,
      });
    } catch (error) {
      console.error("[order-refund] notice", notice.refundId, error);
    }
  }
}
