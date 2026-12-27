/**
 * Moteur central de notifications (cloche + push Android / iOS).
 *
 *   route métier ── enqueueNotification() ──► AppNotice (cloche, toujours)
 *                                         └─► NotificationJob (file Postgres)
 *   worker / after() ── processDueJobs() ──► règles ──► Expo Push ──► PushDelivery
 *   worker ── checkPushReceipts() (≥ 15 min) ──► DELIVERED_TO_PROVIDER / FAILED
 *
 * Téléphone sans jeton push (Android sans Firebase) : transport `pull`. La
 * livraison reste WAITING jusqu'à ce que l'app vienne la chercher
 * (pullInbox, /api/push/inbox) ; mêmes règles, même dédoublonnage.
 *
 * Les routes métier n'appellent jamais Expo directement.
 * Un ticket Expo « ok » ne prouve pas la livraison : seul le reçu le fait,
 * et seule l'ouverture (`markPushOpened`) prouve que l'utilisateur l'a vue.
 */
import { after } from "next/server";
import type { Prisma } from "@/generated/prisma/client";
import { LIKE_KIND_PREFIX } from "@/lib/like-messages";
import { prisma, withDbRetry } from "@/lib/prisma";
import {
  EXPO_BATCH_SIZE,
  ExpoHttpError,
  getExpoReceipts,
  sendExpoBatch,
  type ExpoMessage,
} from "@/lib/notify/expo";
import {
  DEFAULT_PREFERENCES,
  MAX_ATTEMPTS,
  androidChannel,
  countsTowardDailyLimit,
  decide,
  isSilentPush,
  pushSound,
  quietUntil,
  retryDelayMs,
  type NotifyCategory,
  type NotifyPriority,
  type PreferenceRow,
} from "@/lib/notify/rules";

export type NotificationInput = {
  userId: string;
  eventType: string;
  category: NotifyCategory;
  priority?: NotifyPriority;
  title: string;
  body: string;
  /** Route de l'app, ex. /orders/abc */
  href?: string | null;
  data?: Record<string, unknown>;
  /** Clé unique : un même événement n'est jamais envoyé deux fois */
  dedupeKey: string;
  /** Regroupe les notifications sur l'appareil (tag Android / threadId iOS) */
  groupKey?: string;
  expiresInMs?: number;
  /** false = cloche seulement */
  push?: boolean;
  /**
   * false = push seulement, sans entrée dans la cloche (messages du chat :
   * ils ont déjà leur propre compteur dans l'onglet Messages).
   */
  notice?: boolean;
  /** Boutons d'action sur l'appareil (catégorie déclarée par l'app). */
  categoryId?: string;
};

function isUniqueViolation(error: unknown) {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    (error as { code?: string }).code === "P2002"
  );
}

export function pushEnabled() {
  return process.env.NOTIFY_PUSH_ENABLED?.trim() !== "0";
}

/**
 * Enregistre une notification. Idempotent : si `dedupeKey` existe déjà,
 * rien n'est créé. À appeler après la validation de l'action métier.
 */
export async function enqueueNotification(
  input: NotificationInput,
): Promise<{ created: boolean; jobId?: string }> {
  const title = input.title.slice(0, 160);
  const body = input.body.slice(0, 600);
  const data = {
    ...(input.data ?? {}),
    href: input.href ?? null,
    category: input.category,
    eventType: input.eventType,
    ...(input.groupKey ? { groupKey: input.groupKey } : {}),
    ...(input.categoryId ? { categoryId: input.categoryId } : {}),
  } as Prisma.InputJsonValue;
  const expiresAt = input.expiresInMs
    ? new Date(Date.now() + input.expiresInMs)
    : null;

  let noticeId: string | null = null;
  if (input.notice !== false) {
    try {
      const notice = await withDbRetry(() =>
        prisma.appNotice.create({
          data: {
            userId: input.userId,
            title,
            body: body.slice(0, 2000),
            href: input.href ?? null,
            category: input.category,
            eventType: input.eventType,
            data,
            dedupeKey: input.dedupeKey,
          },
          select: { id: true },
        }),
      );
      noticeId = notice.id;
    } catch (error) {
      if (isUniqueViolation(error)) return { created: false };
      throw error;
    }
  }

  if (input.push === false) return { created: noticeId != null };

  try {
    const job = await withDbRetry(() =>
      prisma.notificationJob.create({
        data: {
          userId: input.userId,
          eventType: input.eventType,
          category: input.category,
          priority: input.priority ?? "normal",
          title,
          body,
          href: input.href ?? null,
          data,
          dedupeKey: input.dedupeKey,
          appNoticeId: noticeId,
          expiresAt,
        },
        select: { id: true },
      }),
    );
    kickWorker();
    return { created: true, jobId: job.id };
  } catch (error) {
    if (isUniqueViolation(error)) return { created: false };
    throw error;
  }
}

/**
 * Même notification pour beaucoup de destinataires (abonnés d'un live…) :
 * insertions groupées, doublons ignorés, un seul réveil du worker.
 */
export async function enqueueNotificationMany(
  userIds: string[],
  input: Omit<NotificationInput, "userId" | "dedupeKey"> & {
    /** Préfixe ; la clé finale est `<prefix>:<userId>` */
    dedupePrefix: string;
  },
) {
  const unique = [...new Set(userIds.filter(Boolean))];
  if (!unique.length) return 0;
  const title = input.title.slice(0, 160);
  const body = input.body.slice(0, 600);
  const data = {
    ...(input.data ?? {}),
    href: input.href ?? null,
    category: input.category,
    eventType: input.eventType,
    ...(input.groupKey ? { groupKey: input.groupKey } : {}),
  } as Prisma.InputJsonValue;
  const expiresAt = input.expiresInMs ? new Date(Date.now() + input.expiresInMs) : null;
  let created = 0;
  for (let i = 0; i < unique.length; i += 400) {
    const slice = unique.slice(i, i + 400);
    if (input.notice !== false) {
      const res = await withDbRetry(() =>
        prisma.appNotice.createMany({
          data: slice.map((userId) => ({
            userId,
            title,
            body,
            href: input.href ?? null,
            category: input.category,
            eventType: input.eventType,
            data,
            dedupeKey: `${input.dedupePrefix}:${userId}`,
          })),
          skipDuplicates: true,
        }),
      );
      created += res.count;
    }
    if (input.push !== false) {
      const res = await withDbRetry(() =>
        prisma.notificationJob.createMany({
          data: slice.map((userId) => ({
            userId,
            eventType: input.eventType,
            category: input.category,
            priority: input.priority ?? "normal",
            title,
            body,
            href: input.href ?? null,
            data,
            dedupeKey: `${input.dedupePrefix}:${userId}`,
            expiresAt,
          })),
          skipDuplicates: true,
        }),
      );
      if (input.notice === false) created += res.count;
    }
  }
  if (input.push !== false) kickWorker();
  return created;
}

/** Variante qui ne lève jamais (usage dans les routes après commit). */
export async function enqueueNotificationSafe(input: NotificationInput) {
  try {
    return await enqueueNotification(input);
  } catch (error) {
    console.error("[notify] enqueue", input.eventType, error);
    return { created: false };
  }
}

/** Un téléphone « pull » absent depuis 14 jours n'est plus servi. */
const PULL_IDLE_MS = 14 * 24 * 3600_000;

let kickScheduled = false;
/** Job ajouté pendant un passage : il en faut un autre juste après. */
let kickAgain = false;

/**
 * Traite la file juste après la réponse HTTP pour que les push partent
 * en quelques secondes même si le worker dédié n'est pas lancé.
 */
function kickWorker() {
  if (!pushEnabled()) return;
  if (kickScheduled) {
    kickAgain = true;
    return;
  }
  kickScheduled = true;
  const run = async () => {
    try {
      do {
        kickAgain = false;
        await processDueJobs({ limit: 50 });
      } while (kickAgain);
    } catch (error) {
      console.error("[notify] kick", error);
    } finally {
      kickScheduled = false;
    }
  };
  try {
    after(run);
  } catch {
    void run();
  }
}

type JobRow = {
  id: string;
  userId: string;
  eventType: string;
  category: string;
  priority: string;
  title: string;
  body: string;
  href: string | null;
  data: Prisma.JsonValue;
  attempts: number;
  expiresAt: Date | null;
};

/** Réserve des jobs dus (SKIP LOCKED : plusieurs workers possibles). */
async function claimJobs(limit: number): Promise<JobRow[]> {
  return withDbRetry(() =>
    prisma.$queryRaw<JobRow[]>`
      UPDATE "notification_job" j
      SET "status" = 'SENDING', "attempts" = j."attempts" + 1, "updatedAt" = NOW()
      WHERE j."id" IN (
        SELECT "id" FROM "notification_job"
        WHERE "status" IN ('QUEUED', 'DEFERRED', 'FAILED')
          AND "nextAttemptAt" <= NOW()
        ORDER BY "nextAttemptAt" ASC
        LIMIT ${limit}
        FOR UPDATE SKIP LOCKED
      )
      RETURNING j."id", j."userId", j."eventType", j."category", j."priority",
        j."title", j."body", j."href", j."data", j."attempts", j."expiresAt"
    `,
  );
}

/** Un job resté SENDING (worker tué) repart après 5 minutes. */
async function releaseStuckJobs() {
  await withDbRetry(() =>
    prisma.notificationJob.updateMany({
      where: {
        status: "SENDING",
        updatedAt: { lt: new Date(Date.now() - 5 * 60_000) },
      },
      data: { status: "FAILED", lastError: "stuck", nextAttemptAt: new Date() },
    }),
  );
}

export async function loadPreferences(userIds: string[]) {
  const rows = await withDbRetry(() =>
    prisma.notificationPreference.findMany({
      where: { userId: { in: userIds } },
    }),
  );
  const map = new Map<string, PreferenceRow>();
  for (const row of rows) map.set(row.userId, row);
  return (userId: string) => map.get(userId) ?? DEFAULT_PREFERENCES;
}

async function sentTodayCounts(userIds: string[]) {
  const since = new Date(Date.now() - 24 * 60 * 60_000);
  const rows = await withDbRetry(() =>
    prisma.notificationJob.groupBy({
      by: ["userId"],
      where: {
        userId: { in: userIds },
        status: "SENT",
        sentAt: { gte: since },
        priority: { in: ["normal", "low"] },
      },
      _count: { _all: true },
    }),
  );
  const map = new Map(rows.map((r) => [r.userId, r._count._all]));
  return (userId: string) => map.get(userId) ?? 0;
}

/**
 * Pastille de l'icône = conversations non lues (côté acheteur et côté
 * boutique), le même nombre que l'onglet Messages de l'app. Les entrées de la
 * cloche ne comptent pas : l'app ne les affiche pas, la pastille resterait
 * bloquée. L'app remet la pastille à jour dès qu'elle est ouverte.
 */
export async function unreadBadges(userIds: string[]) {
  const rows = await withDbRetry(() =>
    prisma.$queryRaw<{ userId: string; n: number }[]>`
      SELECT c."buyerId" AS "userId", COUNT(DISTINCT c."id")::int AS n
      FROM "message" m JOIN "conversation" c ON c."id" = m."conversationId"
      WHERE m."readAt" IS NULL AND m."senderId" <> c."buyerId"
        AND c."buyerDeletedAt" IS NULL AND c."buyerId" = ANY(${userIds})
        AND (m."kind" IS NULL OR m."kind" NOT LIKE ${`${LIKE_KIND_PREFIX}%`})
      GROUP BY 1
      UNION ALL
      SELECT s."ownerUserId" AS "userId", COUNT(DISTINCT c."id")::int AS n
      FROM "message" m
      JOIN "conversation" c ON c."id" = m."conversationId"
      JOIN "shop" s ON s."id" = c."shopId"
      WHERE m."readAt" IS NULL AND m."senderId" = c."buyerId"
        AND c."sellerDeletedAt" IS NULL AND s."ownerUserId" = ANY(${userIds})
        AND (m."kind" IS NULL OR m."kind" NOT LIKE ${`${LIKE_KIND_PREFIX}%`})
      GROUP BY 1
    `,
  ).catch(() => [] as { userId: string; n: number }[]);
  const map = new Map<string, number>();
  for (const r of rows) map.set(r.userId, (map.get(r.userId) ?? 0) + Number(r.n));
  return (userId: string) => Math.min(map.get(userId) ?? 0, 999);
}

async function finishJob(
  id: string,
  data: Prisma.NotificationJobUpdateInput,
) {
  await withDbRetry(() => prisma.notificationJob.update({ where: { id }, data }));
}

async function failJob(job: JobRow, message: string) {
  if (job.attempts >= MAX_ATTEMPTS) {
    await finishJob(job.id, { status: "DEAD", lastError: message.slice(0, 500) });
    return;
  }
  await finishJob(job.id, {
    status: "FAILED",
    lastError: message.slice(0, 500),
    nextAttemptAt: new Date(Date.now() + retryDelayMs(job.attempts)),
  });
}

function asRecord(value: Prisma.JsonValue): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

/**
 * Traite les jobs dus. Renvoie un résumé pour le worker / la route tick.
 */
export async function processDueJobs(opts: { limit?: number } = {}) {
  const summary = { claimed: 0, sent: 0, skipped: 0, deferred: 0, failed: 0 };
  await releaseStuckJobs();
  const jobs = await claimJobs(Math.min(Math.max(opts.limit ?? 200, 1), 500));
  summary.claimed = jobs.length;
  if (!jobs.length) return summary;

  if (!pushEnabled()) {
    await withDbRetry(() =>
      prisma.notificationJob.updateMany({
        where: { id: { in: jobs.map((j) => j.id) } },
        data: { status: "SKIPPED", skipReason: "push_disabled" },
      }),
    );
    summary.skipped = jobs.length;
    return summary;
  }

  const userIds = [...new Set(jobs.map((j) => j.userId))];
  const [prefsOf, sentOf, badgeOf, devices] = await Promise.all([
    loadPreferences(userIds),
    sentTodayCounts(userIds),
    unreadBadges(userIds),
    withDbRetry(() =>
      prisma.pushDevice.findMany({
        where: {
          userId: { in: userIds },
          enabled: true,
          permission: { not: "denied" },
          // Téléphone « pull » plus jamais revenu : rien ne s'accumule pour lui.
          OR: [
            { transport: { not: "pull" } },
            { lastSeenAt: { gte: new Date(Date.now() - PULL_IDLE_MS) } },
          ],
        },
        select: { id: true, userId: true, token: true, transport: true },
      }),
    ),
  ]);
  type Target = { id: string; token: string; transport: string };
  const devicesOf = new Map<string, Target[]>();
  for (const d of devices) {
    const list = devicesOf.get(d.userId) ?? [];
    list.push({ id: d.id, token: d.token, transport: d.transport });
    devicesOf.set(d.userId, list);
  }
  const done = await servedDevices(jobs);

  const now = new Date();
  const sentInRun = new Map<string, number>();
  type Outgoing = { job: JobRow; deviceId: string; message: ExpoMessage };
  const outgoing: Outgoing[] = [];
  const jobsWithMessages = new Set<string>();
  const waiting: Prisma.PushDeliveryCreateManyInput[] = [];
  const pullOnly = new Set<string>();

  for (const job of jobs) {
    const prefs = prefsOf(job.userId);
    const sentToday = sentOf(job.userId) + (sentInRun.get(job.userId) ?? 0);
    const verdict = decide({
      category: job.category,
      priority: job.priority,
      prefs,
      sentToday,
      now,
      expiresAt: job.expiresAt,
    });
    if (verdict.action === "skip") {
      await finishJob(job.id, { status: "SKIPPED", skipReason: verdict.reason });
      summary.skipped += 1;
      continue;
    }
    if (verdict.action === "defer") {
      await finishJob(job.id, {
        status: "DEFERRED",
        nextAttemptAt: verdict.until,
        attempts: { decrement: 1 },
      });
      summary.deferred += 1;
      continue;
    }
    const all = devicesOf.get(job.userId) ?? [];
    if (!all.length) {
      await finishJob(job.id, { status: "SKIPPED", skipReason: "no_device" });
      summary.skipped += 1;
      continue;
    }
    // Reprise après échec : jamais deux fois le même appareil.
    const left = all.filter((d) => !done.has(`${job.id}|${d.id}`));
    for (const device of left) {
      if (device.transport === "pull") {
        waiting.push({ jobId: job.id, deviceId: device.id, status: "WAITING" });
      }
    }
    const targets = left.filter((d) => d.transport !== "pull");
    if (!targets.length) pullOnly.add(job.id);
    if (countsTowardDailyLimit(job.priority)) {
      sentInRun.set(job.userId, (sentInRun.get(job.userId) ?? 0) + 1);
    }
    const quiet = Boolean(quietUntil(now, prefs));
    const data = asRecord(job.data);
    const groupKey = typeof data.groupKey === "string" ? data.groupKey : undefined;
    const categoryId = typeof data.categoryId === "string" ? data.categoryId : undefined;
    // Photo (expéditeur / boutique) déjà validée en https à l'enqueue.
    const image = typeof data.imageUrl === "string" ? data.imageUrl : undefined;
    const sound = pushSound(job.priority, quiet, prefs.sound);
    for (const device of targets) {
      outgoing.push({
        job,
        deviceId: device.id,
        message: {
          to: device.token,
          title: job.title,
          body: job.body,
          data: deviceData(job),
          sound,
          // Toujours "high" : livrée tout de suite même téléphone en veille
          // (Doze). Le tri par importance reste fait par les canaux Android.
          priority: "high",
          channelId: androidChannel(job.category, {
            sound: prefs.sound,
            vibration: prefs.vibration,
            silent: isSilentPush(job.priority, quiet),
          }),
          badge: badgeOf(job.userId),
          ttl: job.expiresAt
            ? Math.max(60, Math.floor((job.expiresAt.getTime() - now.getTime()) / 1000))
            : 24 * 3600,
          ...(groupKey ? { threadId: groupKey, tag: groupKey } : {}),
          ...(categoryId ? { categoryId } : {}),
          ...(image ? { richContent: { image } } : {}),
          ...(job.priority === "critical" ? { interruptionLevel: "time-sensitive" as const } : {}),
        },
      });
      jobsWithMessages.add(job.id);
    }
  }

  if (waiting.length) {
    await withDbRetry(() => prisma.pushDelivery.createMany({ data: waiting }));
  }
  if (pullOnly.size) {
    await withDbRetry(() =>
      prisma.notificationJob.updateMany({
        where: { id: { in: [...pullOnly] } },
        data: { status: "SENT", sentAt: new Date(), lastError: null },
      }),
    );
    summary.sent += pullOnly.size;
  }

  const accepted = new Set<string>();
  const errors = new Map<string, string>();
  for (let i = 0; i < outgoing.length; i += EXPO_BATCH_SIZE) {
    const batch = outgoing.slice(i, i + EXPO_BATCH_SIZE);
    let tickets;
    try {
      tickets = await sendExpoBatch(batch.map((o) => o.message));
    } catch (error) {
      const message = error instanceof Error ? error.message : "expo";
      for (const o of batch) errors.set(o.job.id, message);
      if (error instanceof ExpoHttpError && !error.retryable) {
        console.error("[notify] expo rejected batch", message);
      }
      continue;
    }
    const rows: Prisma.PushDeliveryCreateManyInput[] = [];
    const deadDevices: string[] = [];
    batch.forEach((o, index) => {
      const ticket = tickets[index];
      if (ticket?.status === "ok") {
        accepted.add(o.job.id);
        rows.push({ jobId: o.job.id, deviceId: o.deviceId, ticketId: ticket.id, status: "ACCEPTED" });
      } else {
        const code = ticket?.details?.error ?? "UNKNOWN";
        rows.push({ jobId: o.job.id, deviceId: o.deviceId, status: "FAILED", errorCode: code });
        if (code === "DeviceNotRegistered") deadDevices.push(o.deviceId);
        else errors.set(o.job.id, ticket?.message ?? code);
      }
    });
    if (rows.length) {
      await withDbRetry(() => prisma.pushDelivery.createMany({ data: rows }));
    }
    if (deadDevices.length) await disableDevices(deadDevices, "DeviceNotRegistered");
  }

  for (const jobId of jobsWithMessages) {
    const job = jobs.find((j) => j.id === jobId);
    if (!job) continue;
    if (accepted.has(jobId)) {
      await finishJob(jobId, { status: "SENT", sentAt: new Date(), lastError: null });
      summary.sent += 1;
    } else if (errors.has(jobId)) {
      await failJob(job, errors.get(jobId) ?? "send failed");
      summary.failed += 1;
    } else {
      // Tous les appareils étaient invalides
      await finishJob(jobId, { status: "SKIPPED", skipReason: "no_valid_device" });
      summary.skipped += 1;
    }
  }
  return summary;
}

/** Appareils déjà servis pour des jobs relancés (clé `job|appareil`). */
async function servedDevices(jobs: JobRow[]) {
  const retried = jobs.filter((job) => job.attempts > 1).map((job) => job.id);
  if (!retried.length) return new Set<string>();
  const rows = await withDbRetry(() =>
    prisma.pushDelivery.findMany({
      where: { jobId: { in: retried }, status: { not: "FAILED" } },
      select: { jobId: true, deviceId: true },
    }),
  );
  return new Set(rows.map((row) => `${row.jobId}|${row.deviceId}`));
}

/**
 * Données remises au téléphone. `userId` = destinataire : l'app refuse
 * d'ouvrir une notification d'un autre compte resté sur le même appareil.
 */
export function deviceData(
  job: Pick<JobRow, "id" | "userId" | "eventType" | "href" | "data">,
): Record<string, unknown> {
  return {
    ...asRecord(job.data),
    href: job.href,
    jobId: job.id,
    userId: job.userId,
    type: job.eventType,
  };
}

async function disableDevices(ids: string[], reason: string) {
  await withDbRetry(() =>
    prisma.pushDevice.updateMany({
      where: { id: { in: ids } },
      data: { enabled: false, disabledAt: new Date(), disabledReason: reason },
    }),
  );
}

/**
 * Lit les reçus Expo des tickets de plus de 15 min (ils expirent à 24 h).
 */
export async function checkPushReceipts(limit = 1000) {
  const now = Date.now();
  const rows = await withDbRetry(() =>
    prisma.pushDelivery.findMany({
      where: {
        status: "ACCEPTED",
        ticketId: { not: null },
        receiptCheckedAt: null,
        createdAt: { lt: new Date(now - 15 * 60_000), gt: new Date(now - 23 * 3600_000) },
      },
      select: { id: true, ticketId: true, deviceId: true },
      take: Math.min(limit, 1000),
    }),
  );
  if (!rows.length) return { checked: 0, delivered: 0, failed: 0 };
  const receipts = await getExpoReceipts(rows.map((r) => r.ticketId as string));
  let delivered = 0;
  let failed = 0;
  const deadDevices: string[] = [];
  for (const row of rows) {
    const receipt = receipts[row.ticketId as string];
    if (!receipt) continue;
    if (receipt.status === "ok") {
      delivered += 1;
      await withDbRetry(() =>
        prisma.pushDelivery.update({
          where: { id: row.id },
          data: { status: "DELIVERED_TO_PROVIDER", receiptCheckedAt: new Date() },
        }),
      );
    } else {
      failed += 1;
      const code = receipt.details?.error ?? "UNKNOWN";
      if (code === "DeviceNotRegistered") deadDevices.push(row.deviceId);
      await withDbRetry(() =>
        prisma.pushDelivery.update({
          where: { id: row.id },
          data: { status: "FAILED", errorCode: code, receiptCheckedAt: new Date() },
        }),
      );
    }
  }
  if (deadDevices.length) await disableDevices(deadDevices, "DeviceNotRegistered");
  return { checked: rows.length, delivered, failed };
}

/** L'utilisateur a ouvert la notification depuis son téléphone. */
export async function markPushOpened(userId: string, jobId: string) {
  const job = await withDbRetry(() =>
    prisma.notificationJob.findFirst({
      where: { id: jobId, userId },
      select: { id: true, appNoticeId: true },
    }),
  );
  if (!job) return false;
  const openedAt = new Date();
  await withDbRetry(() =>
    prisma.pushDelivery.updateMany({
      where: {
        jobId: job.id,
        status: { in: ["ACCEPTED", "DELIVERED_TO_PROVIDER", "FETCHED"] },
      },
      data: { status: "OPENED", openedAt },
    }),
  );
  if (job.appNoticeId) {
    await withDbRetry(() =>
      prisma.appNotice.updateMany({
        where: { id: job.appNoticeId as string, userId, readAt: null },
        data: { readAt: openedAt },
      }),
    );
  }
  return true;
}
