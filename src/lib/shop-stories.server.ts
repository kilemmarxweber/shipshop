import { prisma, withDbRetry } from "@/lib/prisma";

/** Une story vendeur reste visible 72 h, puis elle est supprimée. */
export const STORY_TTL_MS = 72 * 60 * 60 * 1000;

/** Intervalle minimal entre deux purges (par processus serveur). */
const PURGE_EVERY_MS = 10 * 60 * 1000;
let lastPurgeAt = 0;

/**
 * Supprime les stories expirées. Appelée en tâche de fond par l'API stories
 * (au plus une fois toutes les 10 min) : pas besoin de cron. Les fichiers
 * médias sont conservés, ils peuvent aussi servir à un article.
 */
export async function purgeExpiredStories(now = new Date()) {
  const { count } = await withDbRetry(() =>
    prisma.shopStory.deleteMany({ where: { expiresAt: { lte: now } } }),
  );
  return count;
}

export function schedulePurgeExpiredStories() {
  const now = Date.now();
  if (now - lastPurgeAt < PURGE_EVERY_MS) return;
  lastPurgeAt = now;
  void purgeExpiredStories().catch(() => {
    lastPurgeAt = 0; // réessayer à la prochaine requête
  });
}
