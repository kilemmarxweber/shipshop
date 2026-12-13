import { createAppNoticesMany } from "@/lib/app-notice";
import { listCreatorSubscriberIds } from "@/lib/growth/subscribers";
import { prisma, withDbRetry } from "@/lib/prisma";

/** Abonnés de la boutique qui diffuse + abonnés directs du vendeur. */
async function liveAudienceIds(hostUserId: string, shopId?: string | null) {
  if (!shopId) return listCreatorSubscriberIds(hostUserId);
  const [direct, shopFollowers] = await Promise.all([
    withDbRetry(() =>
      prisma.userFollow.findMany({
        where: { creatorId: hostUserId },
        select: { followerId: true },
        take: 2_000,
      }),
    ),
    withDbRetry(() =>
      prisma.shopFollow.findMany({
        where: { shopId },
        select: { userId: true },
        take: 5_000,
      }),
    ),
  ]);
  const ids = new Set<string>();
  for (const row of shopFollowers) ids.add(row.userId);
  for (const row of direct) ids.add(row.followerId);
  ids.delete(hostUserId);
  return [...ids];
}

/** Notifie les abonnés (cloche + push) qu’un live vient de démarrer. */
export async function notifySubscribersLiveStarted(input: {
  hostUserId: string;
  /** Nom affiché : la boutique qui diffuse. */
  hostName: string;
  shopId?: string | null;
  liveId: string;
  liveTitle: string;
}) {
  try {
    const subscriberIds = await liveAudienceIds(input.hostUserId, input.shopId);
    if (!subscriberIds.length) return 0;
    const liveTitle = input.liveTitle.trim();
    return await createAppNoticesMany(subscriberIds, {
      text: {
        title: "liveStartedTitle",
        // Titre du live tel qu'écrit par le créateur, sinon phrase traduite.
        body: liveTitle ? "liveCustomBody" : "liveStartedBody",
        vars: { name: input.hostName, title: liveTitle },
        fallbacks: { name: "creatorFallback" },
      },
      href: `/live/${input.liveId}`,
      category: "shops",
      // Un même live ne notifie chaque abonné qu’une fois ; inutile après 3 h.
      dedupePrefix: `live-start:${input.liveId}`,
      expiresInMs: 3 * 60 * 60_000,
    });
  } catch (error) {
    console.error("[live-notify]", error);
    return 0;
  }
}
