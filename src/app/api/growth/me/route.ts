import { NextResponse } from "next/server";
import { getSession } from "@/lib/session";
import { refreshAccountBadges } from "@/lib/growth/badges";
import { loadMissions } from "@/lib/growth/missions";
import { prisma, withDbRetry } from "@/lib/prisma";
import { GIFT_CATALOG } from "@/lib/growth/constants";
import { listSellerLiveShops } from "@/lib/growth/live-shop";

export async function GET() {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: "Non authentifié" }, { status: 401 });
  }
  // Met les badges à jour et rend leur état : un seul calcul.
  const badges = await refreshAccountBadges(session.user.id);
  const [missions, rewards, meUser, liveShops] = await Promise.all([
    loadMissions(session.user.id),
    withDbRetry(() =>
      prisma.rewardGrant.findMany({
        where: { userId: session.user.id },
        orderBy: { createdAt: "desc" },
        take: 8,
      }),
    ),
    withDbRetry(() =>
      prisma.user.findUnique({
        where: { id: session.user.id },
        select: { liveAccessGrantedAt: true },
      }),
    ),
    listSellerLiveShops(session.user.id),
  ]);
  const liveAccessGranted = Boolean(meUser?.liveAccessGrantedAt);
  return NextResponse.json({
    ...badges,
    missions,
    rewards,
    gifts: GIFT_CATALOG,
    liveAccessGranted,
    // Tout vendeur (boutique active) peut lancer un live : pas de badge requis.
    canGoLive: liveShops.length > 0,
    liveShops,
  });
}
