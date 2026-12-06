import { randomUUID } from "node:crypto";
import { prisma, withDbRetry } from "@/lib/prisma";
import {
  enqueueNotification,
  enqueueNotificationMany,
} from "@/lib/notify/engine";
import type { NotifyCategory, NotifyPriority } from "@/lib/notify/rules";
import { categoryFromHref, priorityForCategory } from "@/lib/notify/routing";
import { renderNotice, type NoticeText } from "@/lib/notify/notice-text";
import { normalizeUserLocale, type UserLocale } from "@/lib/user-locale";

export { renderNotice, type NoticeKey, type NoticeText } from "@/lib/notify/notice-text";

async function localesOf(userIds: string[]) {
  const map = new Map<string, UserLocale>();
  for (let i = 0; i < userIds.length; i += 400) {
    const slice = userIds.slice(i, i + 400);
    try {
      const users = await withDbRetry(() =>
        prisma.user.findMany({
          where: { id: { in: slice } },
          select: { id: true, locale: true },
        }),
      );
      for (const u of users) map.set(u.id, normalizeUserLocale(u.locale));
    } catch (error) {
      console.error("[notify] locale lookup", error);
    }
  }
  return map;
}

type NoticeContent =
  | { title: string; body: string; text?: undefined }
  | { text: NoticeText; title?: undefined; body?: undefined };

/**
 * Cloche + push Android / iOS (via le moteur central : préférences,
 * heures silencieuses, limite du jour, reçus). `push: false` = cloche seule.
 */
export async function createAppNotice(input: NoticeContent & {
  userId: string;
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
  const { title, body } = input.text
    ? renderNotice(
        (await localesOf([input.userId])).get(input.userId) ?? "fr",
        input.text,
      )
    : input;
  try {
    return await enqueueNotification({
      userId: input.userId,
      eventType: input.eventType ?? "APP_NOTICE",
      category,
      priority: input.priority ?? priorityForCategory(category),
      title,
      body,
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
          title: title.slice(0, 160),
          body: body.slice(0, 2000),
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
  notice: NoticeContent & {
    href?: string | null;
    category?: NotifyCategory;
    /** Préfixe d'idempotence, ex. `live:<id>` */
    dedupePrefix?: string;
    expiresInMs?: number;
    push?: boolean;
  },
) {
  if (typeof prisma.appNotice?.createMany !== "function") return 0;
  const unique = [...new Set(userIds.filter(Boolean))];
  if (!unique.length) return 0;
  // Un envoi par langue : chacun reçoit le texte dans la sienne.
  const groups = new Map<UserLocale, string[]>();
  if (notice.text) {
    const locales = await localesOf(unique);
    for (const id of unique) {
      const loc = locales.get(id) ?? "fr";
      groups.set(loc, [...(groups.get(loc) ?? []), id]);
    }
  } else {
    groups.set("fr", unique);
  }
  const dedupePrefix = notice.dedupePrefix ?? `fanout:${randomUUID()}`;
  let created = 0;
  for (const [locale, ids] of groups) {
    const { title, body } = notice.text
      ? renderNotice(locale, notice.text)
      : { title: notice.title, body: notice.body };
    created += await fanOut(ids, { ...notice, title, body, dedupePrefix });
  }
  return created;
}

async function fanOut(
  userIds: string[],
  notice: {
    title: string;
    body: string;
    href?: string | null;
    category?: NotifyCategory;
    dedupePrefix: string;
    expiresInMs?: number;
    push?: boolean;
  },
) {
  const category = notice.category ?? categoryFromHref(notice.href);
  try {
    return await enqueueNotificationMany(userIds, {
      eventType: "APP_NOTICE_FANOUT",
      category,
      priority: "normal",
      title: notice.title,
      body: notice.body,
      href: notice.href ?? null,
      dedupePrefix: notice.dedupePrefix,
      expiresInMs: notice.expiresInMs,
      push: notice.push ?? true,
    });
  } catch (error) {
    console.error("[notify] engine unavailable, bell only", error);
    let created = 0;
    for (let i = 0; i < userIds.length; i += 400) {
      const slice = userIds.slice(i, i + 400);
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
