import { randomUUID } from "node:crypto";
import { prisma, withDbRetry } from "@/lib/prisma";
import {
  enqueueNotification,
  enqueueNotificationMany,
} from "@/lib/notify/engine";
import type { NotifyCategory, NotifyPriority } from "@/lib/notify/rules";
import { categoryFromHref, priorityForCategory } from "@/lib/notify/routing";

/**
 * Cloche + push Android / iOS (via le moteur central : préférences,
 * heures silencieuses, limite du jour, reçus). `push: false` = cloche seule.
 */
export async function createAppNotice(input: {
  userId: string;
  title: string;
  body: string;
  href?: string | null;
  category?: NotifyCategory;
  priority?: NotifyPriority;
  eventType?: string;
  /** Clé d'idempotence ; sans elle chaque appel crée une notification. */
  dedupeKey?: string;
  groupKey?: string;
  push?: boolean;
}) {
  if (typeof prisma.appNotice?.create !== "function") return null;
  const category = input.category ?? categoryFromHref(input.href);
  try {
    return await enqueueNotification({
      userId: input.userId,
      eventType: input.eventType ?? "APP_NOTICE",
      category,
      priority: input.priority ?? priorityForCategory(category),
      title: input.title,
      body: input.body,
      href: input.href ?? null,
      dedupeKey: input.dedupeKey ?? `notice:${randomUUID()}`,
      groupKey: input.groupKey,
      push: input.push ?? true,
    });
  } catch (error) {
    // Base pas encore migrée (moteur de notifications absent) : la cloche
    // continue de fonctionner comme avant, sans push.
    console.error("[notify] engine unavailable, bell only", error);
    await withDbRetry(() =>
      prisma.appNotice.create({
        data: {
          userId: input.userId,
          title: input.title.slice(0, 160),
          body: input.body.slice(0, 2000),
          href: input.href ?? null,
        },
        select: { id: true },
      }),
    );
    return { created: true };
  }
}

/** Fan-out cloche + push (lives, campagnes…) — ignore silencieusement si table absente. */
export async function createAppNoticesMany(
  userIds: string[],
  notice: {
    title: string;
    body: string;
    href?: string | null;
    category?: NotifyCategory;
    /** Préfixe d'idempotence, ex. `live:<id>` */
    dedupePrefix?: string;
    expiresInMs?: number;
    push?: boolean;
  },
) {
  if (typeof prisma.appNotice?.createMany !== "function") return 0;
  const category = notice.category ?? categoryFromHref(notice.href);
  try {
    return await enqueueNotificationMany(userIds, {
      eventType: "APP_NOTICE_FANOUT",
      category,
      priority: "normal",
      title: notice.title,
      body: notice.body,
      href: notice.href ?? null,
      dedupePrefix: notice.dedupePrefix ?? `fanout:${randomUUID()}`,
      expiresInMs: notice.expiresInMs,
      push: notice.push ?? true,
    });
  } catch (error) {
    console.error("[notify] engine unavailable, bell only", error);
    const unique = [...new Set(userIds.filter(Boolean))];
    let created = 0;
    for (let i = 0; i < unique.length; i += 400) {
      const slice = unique.slice(i, i + 400);
      const result = await withDbRetry(() =>
        prisma.appNotice.createMany({
          data: slice.map((userId) => ({
            userId,
            title: notice.title.slice(0, 160),
            body: notice.body.slice(0, 2000),
            href: notice.href ?? null,
          })),
        }),
      );
      created += result.count;
    }
    return created;
  }
}
