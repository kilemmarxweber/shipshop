/**
 * Argent réellement reçu pour une campagne publicitaire. Le budget annoncé
 * d'une campagne n'est pas un revenu : seuls ces paiements comptent en
 * « Publicité » dans les gains Kuetu Shop.
 */
import { shopFxRates } from "@/lib/money";
import { creditTreasury, debitTreasury } from "@/lib/platform-ledger";
import { prisma } from "@/lib/prisma";

export class AdPaymentError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

/** Le `:` final évite de prendre les paiements d'une campagne à l'identifiant plus long. */
export const adSourcePrefix = (campaignId: string) => `ads:${campaignId}:`;

export type AdPayment = {
  id: string;
  amountCents: number;
  currency: string;
  note: string | null;
  createdAt: Date;
};

export async function adPaymentsByCampaign(campaignIds: string[]) {
  const map = new Map<string, AdPayment[]>();
  if (!campaignIds.length) return map;
  const rows = await prisma.platformFee.findMany({
    where: {
      kind: "ADS",
      reversedAt: null,
      OR: campaignIds.map((id) => ({ sourceRef: { startsWith: adSourcePrefix(id) } })),
    },
    orderBy: { createdAt: "desc" },
    select: { id: true, amountCents: true, currency: true, note: true, createdAt: true, sourceRef: true },
  });
  for (const { sourceRef, ...row } of rows) {
    const campaignId = sourceRef?.split(":")[1] ?? "";
    map.set(campaignId, [...(map.get(campaignId) ?? []), row]);
  }
  return map;
}

export async function recordAdPayment(input: {
  campaignId: string;
  amountCents: number;
  note: string | null;
  idempotencyKey: string;
  actorUserId: string;
}) {
  const sourceRef = `${adSourcePrefix(input.campaignId)}${input.idempotencyKey}`;
  const same = (row: { amountCents: number }) => {
    if (row.amountCents !== input.amountCents) {
      throw new AdPaymentError("Ce paiement est déjà enregistré avec un autre montant", 409);
    }
    return { replayed: true };
  };
  const existing = await prisma.platformFee.findUnique({ where: { sourceRef } });
  if (existing) return same(existing);

  const campaign = await prisma.brandCampaign.findUnique({
    where: { id: input.campaignId },
    select: { id: true, currency: true },
  });
  if (!campaign) throw new AdPaymentError("Campagne introuvable", 404);

  try {
    await prisma.$transaction((tx) =>
      creditTreasury(tx, {
        amountCents: input.amountCents,
        currency: campaign.currency,
        kind: "ADS",
        fx: shopFxRates(),
        sourceRef,
        note: input.note,
        actorUserId: input.actorUserId,
      }),
    );
  } catch (error) {
    // Deux envois en même temps : le second trouve la ligne du premier.
    const raced = await prisma.platformFee.findUnique({ where: { sourceRef } });
    if (raced) return same(raced);
    throw error;
  }
  return { replayed: false };
}

/** Erreur de saisie : le paiement sort des gains, la trace reste. */
export async function cancelAdPayment(input: {
  campaignId: string;
  paymentId: string;
  actorUserId: string;
}) {
  await prisma.$transaction(async (tx) => {
    const fee = await tx.platformFee.findFirst({
      where: {
        id: input.paymentId,
        kind: "ADS",
        sourceRef: { startsWith: adSourcePrefix(input.campaignId) },
      },
    });
    if (!fee) throw new AdPaymentError("Paiement introuvable", 404);
    const claimed = await tx.platformFee.updateMany({
      where: { id: fee.id, reversedAt: null },
      data: { reversedAt: new Date() },
    });
    if (claimed.count !== 1) return;
    await debitTreasury(tx, {
      amountCents: fee.amountCents,
      currency: fee.currency,
      actorUserId: input.actorUserId,
      action: "PLATFORM_FEE_ADS_CANCEL",
      detail: { feeId: fee.id, campaignId: input.campaignId },
    });
  });
}
