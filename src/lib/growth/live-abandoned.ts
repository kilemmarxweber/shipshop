import { endLiveWithBackdropPurge } from "@/lib/growth/live-backdrop-purge";
import { closeLiveGuests } from "@/lib/growth/live-guests";
import { LIVE_HEARTBEAT_STALE_MS, LIVE_PAUSE_TIMEOUT_MS } from "@/lib/growth/live-session";
import { prisma, withDbRetry } from "@/lib/prisma";

/**
 * Directs abandonnés (application fermée, téléphone éteint) : finis selon les
 * règles du live, mais rien ne les fermait tant que personne ne les ouvrait.
 * À appeler avant de les lister.
 */
export async function endAbandonedLives() {
  const now = Date.now();
  // Muet : d'abord « en pause », puis terminé une fois le délai de pause passé.
  const silentSince = new Date(now - LIVE_HEARTBEAT_STALE_MS - LIVE_PAUSE_TIMEOUT_MS);
  const pausedSince = new Date(now - LIVE_PAUSE_TIMEOUT_MS);
  const rows = await withDbRetry(() =>
    prisma.creatorLive.findMany({
      where: {
        OR: [
          { status: "LIVE", lastHeartbeatAt: { lt: silentSince } },
          { status: "PAUSED", pausedAt: { lte: pausedSince } },
        ],
      },
      select: { id: true, pauseReason: true },
      take: 20,
    }),
  );
  for (const row of rows) {
    await endLiveWithBackdropPurge(row.id, {
      endReason: "pause_timeout",
      pauseReason: row.pauseReason ?? "connection",
    });
    await closeLiveGuests(row.id);
  }
}
