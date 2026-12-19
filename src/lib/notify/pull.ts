/**
 * Boîte de retrait des téléphones sans jeton push (Android sans Firebase).
 *
 * Le moteur crée une PushDelivery WAITING par téléphone ; l'app la retire ici
 * (ouverte, revenue au premier plan, tâche d'arrière-plan), l'affiche comme
 * notification native, puis l'accuse au passage suivant (FETCHED). Accusé
 * perdu : la même livraison revient et l'app l'ignore (SQLite, par jobId).
 */
import { deviceData, loadPreferences, unreadBadges } from "@/lib/notify/engine";
import { selectPullBatch } from "@/lib/notify/pull-batch";
import {
  androidChannel,
  isSilentPush,
  pullDecision,
  pushSound,
  quietUntil,
} from "@/lib/notify/rules";
import { prisma, withDbRetry } from "@/lib/prisma";

/** Au-delà, une alerte en retard n'a plus d'intérêt. */
const MAX_AGE_MS = 2 * 24 * 3600_000;

function text(value: unknown) {
  return typeof value === "string" && value ? value : null;
}

async function readElsewhere(
  jobs: { id: string; appNoticeId: string | null; messageId: string | null }[],
) {
  const messageIds = jobs.flatMap((job) => job.messageId ?? []);
  const noticeIds = jobs.flatMap((job) => job.appNoticeId ?? []);
  const [messages, notices] = await Promise.all([
    messageIds.length
      ? withDbRetry(() =>
          prisma.message.findMany({
            where: { id: { in: messageIds }, readAt: { not: null } },
            select: { id: true },
          }),
        )
      : [],
    noticeIds.length
      ? withDbRetry(() =>
          prisma.appNotice.findMany({
            where: {
              id: { in: noticeIds },
              OR: [{ readAt: { not: null } }, { deletedAt: { not: null } }],
            },
            select: { id: true },
          }),
        )
      : [],
  ]);
  const read = new Set([...messages, ...notices].map((row) => row.id));
  return (job: { appNoticeId: string | null; messageId: string | null }) =>
    read.has(job.messageId ?? "") || read.has(job.appNoticeId ?? "");
}

async function setStatus(ids: string[], deviceId: string, status: "FETCHED" | "EXPIRED") {
  if (!ids.length) return;
  await withDbRetry(() =>
    prisma.pushDelivery.updateMany({
      where: { id: { in: ids }, deviceId, status: "WAITING" },
      data: { status, receiptCheckedAt: new Date() },
    }),
  );
}

export async function pullInbox(input: { userId: string; token: string; ack: string[] }) {
  const device = await withDbRetry(() =>
    prisma.pushDevice.findUnique({
      where: { token: input.token },
      select: { id: true, userId: true, enabled: true, transport: true },
    }),
  );
  // Autre compte ou appareil retiré : l'app doit se réenregistrer.
  if (
    !device ||
    device.userId !== input.userId ||
    !device.enabled ||
    device.transport !== "pull"
  ) {
    return { registered: false as const };
  }
  await setStatus(input.ack, device.id, "FETCHED");
  await withDbRetry(() =>
    prisma.pushDevice.update({
      where: { id: device.id },
      data: { lastSeenAt: new Date() },
      select: { id: true },
    }),
  );

  const now = new Date();
  const [prefsOf, badgeOf, rows] = await Promise.all([
    loadPreferences([input.userId]),
    unreadBadges([input.userId]),
    withDbRetry(() =>
      prisma.pushDelivery.findMany({
        // Téléphone passé d'un compte à l'autre : jamais les alertes du premier.
        where: { deviceId: device.id, status: "WAITING", job: { userId: input.userId } },
        orderBy: { createdAt: "desc" },
        take: 100,
        select: { id: true, createdAt: true, job: true },
      }),
    ),
  ]);
  const prefs = prefsOf(input.userId);
  const quiet = Boolean(quietUntil(now, prefs));

  const candidates = rows.map((row) => {
    const data = deviceData(row.job);
    return {
      deliveryId: row.id,
      groupKey: text(data.groupKey),
      priority: row.job.priority,
      createdAt: row.job.createdAt.getTime(),
      messageId: text(data.messageId),
      appNoticeId: row.job.appNoticeId,
      id: row.job.id,
      job: row.job,
      data,
    };
  });
  const isRead = await readElsewhere(candidates);
  const expired: string[] = [];
  const ready = candidates.filter((row) => {
    const verdict =
      now.getTime() - row.createdAt > MAX_AGE_MS
        ? "drop"
        : pullDecision({
            category: row.job.category,
            priority: row.priority,
            prefs,
            now,
            expiresAt: row.job.expiresAt,
            alreadyRead: isRead(row),
          });
    if (verdict === "drop") expired.push(row.deliveryId);
    return verdict === "show";
  });
  const batch = selectPullBatch(ready);
  await setStatus([...expired, ...batch.drop], device.id, "EXPIRED");

  return {
    registered: true as const,
    badge: badgeOf(input.userId),
    hasMore: batch.hasMore,
    /** Sert à créer les bons canaux Android avant d'afficher. */
    settings: {
      enabled: prefs.enabled,
      sound: prefs.sound,
      vibration: prefs.vibration,
      quiet: Boolean(prefs.quietStart && prefs.quietEnd),
    },
    notifications: batch.show.map(({ row, count }) => ({
      deliveryId: row.deliveryId,
      jobId: row.job.id,
      title: count > 1 ? `${row.job.title} (${count})` : row.job.title,
      body: row.job.body,
      data: row.data,
      groupKey: row.groupKey,
      categoryId: text(row.data.categoryId),
      channelId: androidChannel(row.job.category, {
        sound: prefs.sound,
        vibration: prefs.vibration,
        silent: isSilentPush(row.priority, quiet),
      }),
      sound: pushSound(row.priority, quiet, prefs.sound) != null,
      createdAt: row.job.createdAt.toISOString(),
    })),
  };
}
