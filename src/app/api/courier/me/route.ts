import { NextResponse } from "next/server";
import {
  GPS_ACTIVE_STAGES,
  STAGE_LABEL_FR,
  currentStage,
} from "@/lib/delivery/stages";
import { reachablePhone } from "@/lib/phone";
import { prisma, withDbRetry } from "@/lib/prisma";
import { getOrCreateWallet, getSession } from "@/lib/session";
import { getBucketCents } from "@/lib/wallet-buckets";
import { parseCurrency } from "@/lib/money";

export async function GET() {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: "Non authentifié" }, { status: 401 });
  }
  const courier = await withDbRetry(() =>
    prisma.courier.findUnique({
      where: { userId: session.user.id },
      include: { company: true },
    }),
  );
  if (!courier || courier.archivedAt) {
    return NextResponse.json({ error: "Compte livreur introuvable" }, { status: 404 });
  }

  const wallet = await getOrCreateWallet(session.user.id);
  const jobs = await withDbRetry(() =>
    prisma.order.findMany({
      where: {
        courierId: courier.id,
        status: { in: ["ASSIGNED", "FULFILLING", "OUT_FOR_DELIVERY", "AWAITING_CONFIRM"] },
      },
      include: {
        product: { select: { title: true, images: true, currency: true } },
        shop: { select: { name: true, slug: true, logoUrl: true, lat: true, lng: true } },
        buyer: { select: { name: true, phone: true } },
        // État seulement : le jeton et la référence restent à la boutique.
        parcelLabel: { select: { readyAt: true, scannedAt: true } },
      },
      orderBy: { createdAt: "desc" },
    }),
  );

  const payouts = await withDbRetry(() =>
    prisma.walletTransaction.findMany({
      where: { walletId: wallet.id, type: "COURIER_PAYOUT" },
      orderBy: { createdAt: "desc" },
      take: 50,
    }),
  );

  const currency = parseCurrency(wallet.currency);
  const withStage = jobs.map(({ parcelLabel, ...job }) => {
    const stage = currentStage(job);
    return {
      ...job,
      buyer: { ...job.buyer, phone: reachablePhone(job.buyer.phone) },
      // null : pas d'étiquette, retrait par le bouton « Colis récupéré ».
      parcel: parcelLabel
        ? {
            ready: Boolean(parcelLabel.readyAt),
            readyAt: parcelLabel.readyAt,
            scannedAt: parcelLabel.scannedAt,
          }
        : null,
      stage,
      stageLabel: STAGE_LABEL_FR[stage],
      gpsActive:
        job.fulfillmentType === "DELIVERY" &&
        !job.trackingEndedAt &&
        GPS_ACTIVE_STAGES.has(stage),
    };
  });
  return NextResponse.json({
    courier,
    jobs: withStage,
    payouts,
    wallet: {
      currency,
      courierCents: getBucketCents(wallet, "COURIER", currency),
      buyerCents: getBucketCents(wallet, "BUYER", currency),
      vendorCents: getBucketCents(wallet, "VENDOR", currency),
    },
  });
}
