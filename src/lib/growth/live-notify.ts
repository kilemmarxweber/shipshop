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
    const name = input.hostName.trim() || "Un créateur";
    return await createAppNoticesMany(subscriberIds, {
      title: `${name} est en live`,
      body: input.liveTitle.trim() || "Rejoins le live shopping maintenant.",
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
