/**
 * Avance au vendeur vérifié (ShipDeal 2.0).
 *
 * Une précommande n'est possible que pour une boutique vérifiée (KYC du
 * propriétaire approuvé). Cette boutique reçoit le prix net (commission
 * Kwetu Shop déduite) dans son portefeuille vendeur dès que l'acheteur paie :
 * elle peut s'en servir pour acheter ou fabriquer le produit.
 *
 * - La commission est calculée au paiement et figée sur la précommande ;
 *   elle n'est inscrite en trésorerie qu'à la remise, quand la commande de
 *   remise existe (`releaseEscrowToSeller`), qui ne recrédite pas le vendeur.
 * - Annulation, produit indisponible ou remboursement : l'avance est reprise
 *   sur le portefeuille du vendeur, puis l'acheteur est remboursé en entier.
 *   Si le portefeuille ne couvre pas l'avance, l'opération est refusée
 *   (rien n'est modifié) : le vendeur doit d'abord le recharger.
 *
 * N'importe ni checkout.ts ni service.ts (appelé par les deux).
 */
import type { ShipDeal } from "@/generated/prisma/client";
import { formatMoney, parseCurrency, shopFxRates, walletCents } from "@/lib/money";
import { lockWallet } from "@/lib/payments/ledger";
import {
  getPlatformFeeSettings,
  saleFeeBpsForMonthlyGmvUsd,
  saleFeeCents,
  vendorNetCents,
} from "@/lib/platform-fees";
import { rewardFeeBps } from "@/lib/shiprewards/grant";
import { shopMonthGmvUsdCents } from "@/lib/shop-volume";
import { applyBucketDelta, drainBucketsData } from "@/lib/wallet-buckets";
import { addEvent, preorderError, type Tx } from "./core";

export type SellerAdvance = {
  dealId: string;
  netCents: number;
  feeCents: number;
  feeBps: number;
};

/**
 * Crédite le vendeur du prix net de la précommande qui vient d'être payée.
 * Idempotent : une seule avance par précommande.
 */
export async function paySellerAdvance(
  tx: Tx,
  deal: Pick<
    ShipDeal,
    | "id"
    | "shopId"
    | "productId"
    | "buyerUserId"
    | "negotiatedCents"
    | "quantity"
    | "currency"
    | "sellerAdvancedAt"
  >,
  shop: {
    ownerUserId: string | null;
    fxCdfPerUsd?: number | null;
    fxKwPerUsd?: number | null;
  },
): Promise<SellerAdvance | null> {
  if (deal.sellerAdvancedAt) return null;
  const sellerId = shop.ownerUserId;
  const productCents = deal.negotiatedCents * deal.quantity;
  // Sans propriétaire, l'argent reste en attente et suit l'ancien circuit.
  if (!sellerId || productCents <= 0) return null;

  const currency = parseCurrency(deal.currency);
  const fx = shopFxRates(shop);
  const feeSettings = await getPlatformFeeSettings();
  const monthlyGmvUsd = await shopMonthGmvUsdCents(tx, deal.shopId);
  const volumeBps = saleFeeBpsForMonthlyGmvUsd(
    monthlyGmvUsd,
    feeSettings.saleFeeBpsDefault,
  );
  const rewardState = await tx.shopRewardState.findUnique({
    where: { shopId: deal.shopId },
  });
  // Pas de palier promo sur un ShipDeal : aucun bonus de commission consommé.
  const { feeBps } = rewardFeeBps(volumeBps, rewardState, null);
  const feeCents = saleFeeCents(
    productCents,
    currency,
    fx,
    monthlyGmvUsd,
    feeBps,
    feeSettings.saleFeeBpsDefault,
  );
  const netCents = vendorNetCents(
    productCents,
    currency,
    fx,
    monthlyGmvUsd,
    0,
    feeBps,
    feeSettings.saleFeeBpsDefault,
  );

  const wallet = await tx.wallet.upsert({
    where: { userId: sellerId },
    create: { userId: sellerId, balanceCents: 0, currency: "USD" },
    update: {},
  });
  await lockWallet(tx, wallet.id);
  const locked = await tx.wallet.findUniqueOrThrow({ where: { id: wallet.id } });
  if (netCents > 0) {
    await tx.wallet.update({
      where: { id: locked.id },
      data: applyBucketDelta(locked, currency, netCents, "VENDOR"),
    });
    await tx.walletTransaction.create({
      data: {
        walletId: locked.id,
        type: "ESCROW_RELEASE",
        amountCents: netCents,
        currency,
        balanceAfterCents: walletCents(locked, currency) + netCents,
        provider: "INTERNAL",
        status: "SUCCESS",
        reference: `ADV-SD-${deal.id.slice(0, 8)}`,
        metadata: {
          shipDealId: deal.id,
          productId: deal.productId,
          shopId: deal.shopId,
          buyerId: deal.buyerUserId,
          gross: productCents,
          fee: feeCents,
          net: netCents,
          preorderAdvance: true,
        },
      },
    });
  }
  await tx.shipDeal.update({
    where: { id: deal.id },
    data: {
      sellerAdvanceCents: netCents,
      sellerAdvanceFeeCents: feeCents,
      sellerAdvanceFeeBps: feeBps,
      sellerAdvancedAt: new Date(),
    },
  });
  await addEvent(tx, {
    shipDealId: deal.id,
    type: "MESSAGE",
    meta: { sellerAdvance: { netCents, feeCents, feeBps, currency } },
  });
  return { dealId: deal.id, netCents, feeCents, feeBps };
}

/** Avance versée et non reprise pour la précommande de cette commande de remise. */
export async function activeAdvanceForOrder(
  tx: Tx,
  orderId: string,
): Promise<SellerAdvance | null> {
  const deal = await tx.shipDeal.findUnique({
    where: { orderId },
    select: {
      id: true,
      mode: true,
      sellerAdvancedAt: true,
      sellerAdvanceReclaimedAt: true,
      sellerAdvanceCents: true,
      sellerAdvanceFeeCents: true,
      sellerAdvanceFeeBps: true,
    },
  });
  if (
    !deal ||
    deal.mode !== "PREORDER" ||
    !deal.sellerAdvancedAt ||
    deal.sellerAdvanceReclaimedAt
  ) {
    return null;
  }
  return {
    dealId: deal.id,
    netCents: deal.sellerAdvanceCents ?? 0,
    feeCents: deal.sellerAdvanceFeeCents ?? 0,
    feeBps: deal.sellerAdvanceFeeBps ?? 0,
  };
}

/**
 * Reprend l'avance sur le portefeuille du vendeur avant de rembourser
 * l'acheteur. Puise d'abord dans le compartiment Ventes, puis dans les
 * autres.
 *
 * Portefeuille insuffisant : rien n'est écrit. Avec `onInsufficient:
 * "report"`, retourne le montant manquant (l'appelant met le remboursement
 * en attente) ; sinon lève SELLER_FUNDS_INSUFFICIENT.
 */
export async function reclaimSellerAdvance(
  tx: Tx,
  input: {
    dealId: string;
    actorUserId?: string | null;
    reason: string;
    /** Qui déclenche (déduit de actorUserId sinon) : le message d'erreur
     *  s'adresse au vendeur ou à l'acheteur. */
    by?: "seller" | "other";
    onInsufficient?: "throw" | "report";
  },
): Promise<{ reclaimedCents: number; missingCents: number }> {
  const deal = await tx.shipDeal.findUniqueOrThrow({
    where: { id: input.dealId },
    include: { shop: { select: { ownerUserId: true } } },
  });
  if (!deal.sellerAdvancedAt || deal.sellerAdvanceReclaimedAt) {
    return { reclaimedCents: 0, missingCents: 0 };
  }
  const netCents = deal.sellerAdvanceCents ?? 0;
  const sellerId = deal.shop.ownerUserId;
  const now = new Date();
  if (netCents > 0 && sellerId) {
    const currency = parseCurrency(deal.currency);
    const wallet = await tx.wallet.findUnique({ where: { userId: sellerId } });
    if (wallet) await lockWallet(tx, wallet.id);
    const locked = wallet
      ? await tx.wallet.findUniqueOrThrow({ where: { id: wallet.id } })
      : null;
    const available = locked ? walletCents(locked, currency) : 0;
    if (!locked || available < netCents) {
      if (input.onInsufficient === "report") {
        return { reclaimedCents: 0, missingCents: netCents - available };
      }
      const missing = formatMoney(netCents - available, currency);
      const bySeller = input.by
        ? input.by === "seller"
        : input.actorUserId === sellerId;
      throw preorderError(
        bySeller
          ? `Votre portefeuille ne couvre pas le remboursement de l'acheteur : il manque ${missing}. Rechargez-le, puis réessayez.`
          : `Remboursement impossible pour le moment : la boutique doit d'abord rendre l'avance reçue (il manque ${missing}). Le support Kwetu Shop peut vous aider.`,
        "SELLER_FUNDS_INSUFFICIENT",
        409,
      );
    }
    await tx.wallet.update({
      where: { id: locked.id },
      data: drainBucketsData(locked, currency, netCents, ["VENDOR", "BUYER", "COURIER"]),
    });
    await tx.walletTransaction.create({
      data: {
        walletId: locked.id,
        type: "ADJUSTMENT",
        amountCents: -netCents,
        currency,
        balanceAfterCents: available - netCents,
        provider: "INTERNAL",
        status: "SUCCESS",
        reference: `ADV-CLW-${deal.id.slice(0, 8)}`,
        metadata: {
          shipDealId: deal.id,
          productId: deal.productId,
          shopId: deal.shopId,
          reason: input.reason.slice(0, 300),
          preorderAdvanceReclaim: true,
        },
      },
    });
  }
  await tx.shipDeal.update({
    where: { id: deal.id },
    data: { sellerAdvanceReclaimedAt: now },
  });
  await addEvent(tx, {
    shipDealId: deal.id,
    type: "MESSAGE",
    actorUserId: input.actorUserId ?? null,
    meta: { sellerAdvanceReclaimed: { netCents, reason: input.reason.slice(0, 300) } },
  });
  return { reclaimedCents: netCents, missingCents: 0 };
}
