/**
 * Boîte de retrait des téléphones sans jeton push (Android sans Firebase).
 *
 * Le moteur crée une PushDelivery WAITING par téléphone ; l'app la retire ici
 * (ouverte, revenue au premier plan, tâche d'arrière-plan), l'affiche comme
 * notification native, puis l'accuse au passage suivant (FETCHED). Accusé
 * perdu : la même livraison revient et l'app l'ignore (SQLite, par jobId).
 */
import { suppressTracing } from "@sentry/nextjs";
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

/** `deviceId` : téléphone vérifié pour ce compte, à surveiller ensuite ; null s'il doit se réenregistrer. */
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
    return { deviceId: null, body: { registered: false as const } };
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

  const body = {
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
  return { deviceId: device.id, body };
}

/** Pas de l'attente : assez court pour paraître immédiat, léger pour la base. */
const WAIT_STEP_MS = 1_200;

type Waiter = {
  deviceId: string;
  userId: string;
  since: Date;
  done: (arrived: boolean) => void;
};

/** Téléphones en attente dans ce processus. */
const waiters = new Set<Waiter>();
let watching = false;

/** Une seule lecture par tour, pour tous les téléphones en attente (avant : une par téléphone). */
async function watchWaiters() {
  watching = true;
  try {
    while (waiters.size) {
      await new Promise((resolve) => setTimeout(resolve, WAIT_STEP_MS));
      const asked = [...waiters];
      if (!asked.length) break;
      const rows = await withDbRetry(() =>
        prisma.pushDelivery.findMany({
          where: {
            deviceId: { in: [...new Set(asked.map((row) => row.deviceId))] },
            status: "WAITING",
            createdAt: { gt: new Date(Math.min(...asked.map((row) => row.since.getTime()))) },
          },
          select: { deviceId: true, createdAt: true, job: { select: { userId: true } } },
        }),
      );
      for (const waiter of asked) {
        const arrived = rows.some(
          (row) =>
            row.deviceId === waiter.deviceId &&
            // Téléphone passé d'un compte à l'autre : jamais les alertes du premier.
            row.job.userId === waiter.userId &&
            row.createdAt > waiter.since,
        );
        if (arrived) waiter.done(true);
      }
    }
  } catch (error) {
    // Base indisponible : les demandes répondent « rien de neuf », l'app redemande.
    console.error("[push inbox] attente interrompue", error);
    for (const waiter of [...waiters]) waiter.done(false);
  } finally {
    watching = false;
  }
}

/** Heure de la base : les livraisons sont datées par elle (pas d'écart d'horloge). */
export async function databaseNow() {
  const rows = await withDbRetry(() => prisma.$queryRaw<{ now: Date }[]>`SELECT now() AS now`);
  return rows[0]?.now ?? new Date();
}

/**
 * Attente courte (app ouverte) : rend la main dès qu'une alerte arrive pour
 * ce téléphone après `since`, ou au bout de `maxMs`, ou si l'app coupe la
 * demande. L'alerte s'affiche alors en une ou deux secondes au lieu
 * d'attendre le passage suivant.
 */
export function waitForDelivery(input: {
  userId: string;
  deviceId: string;
  since: Date;
  maxMs: number;
  signal?: AbortSignal;
}) {
  return new Promise<boolean>((resolve) => {
    if (input.signal?.aborted) return resolve(false);
    const stop = () => waiter.done(false);
    const timer = setTimeout(stop, input.maxMs);
    const waiter: Waiter = {
      deviceId: input.deviceId,
      userId: input.userId,
      since: input.since,
      done(arrived) {
        waiters.delete(waiter);
        clearTimeout(timer);
        input.signal?.removeEventListener("abort", stop);
        resolve(arrived);
      },
    };
    input.signal?.addEventListener("abort", stop, { once: true });
    waiters.add(waiter);
    // La boucle sert tous les téléphones : elle n'appartient à la trace d'aucune demande.
    if (!watching) void suppressTracing(watchWaiters);
  });
}
