import { createAppNoticesMany } from "@/lib/app-notice";
import { listCreatorSubscriberIds } from "@/lib/growth/subscribers";

/** Notifie les abonnés (cloche + push) qu’un live vient de démarrer. */
export async function notifySubscribersLiveStarted(input: {
  hostUserId: string;
  hostName: string;
  liveId: string;
  liveTitle: string;
}) {
  try {
    const subscriberIds = await listCreatorSubscriberIds(input.hostUserId);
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
