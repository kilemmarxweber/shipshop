/**
 * Directs des événements : droit d'accès, 5 minutes gratuites, forfaits et
 * rediffusion. Le billet reste celui de l'événement ; aucune autre vente.
 */
import type { Event } from "@/generated/prisma/client";
import { assertChipShopOwner } from "@/lib/kyc";
import { beginIdempotentInTx, completeIdempotentInTx } from "@/lib/payments/idempotent-op";
import { debitWalletWithFx } from "@/lib/payments/fx-wallet";
import { creditWalletLocked, writeAudit, type AuditCtx } from "@/lib/payments/ledger";
import { PURCHASE_PROVIDER } from "@/lib/payments/rails";
import { creditTreasury, debitTreasury, ensureTreasury } from "@/lib/platform-ledger";
import { prisma, withDbRetry } from "@/lib/prisma";
import { TicketError } from "@/lib/tickets/ledger";
import { isSalesWindowOpen } from "@/lib/tickets/fee";
import {
  DEFAULT_MONTH_PASS_CENTS,
  DEFAULT_ORGANIZER_SHARE_BPS,
  hasOrganizerAccount,
  LIVE_GRACE_MS,
  LIVE_OPEN_BEFORE_MS,
  liveState,
  liveWindowOpen,
  organizerShareCents,
  PASS_MS,
  passCovers,
  PREVIEW_MS,
  previewRemainingMs,
  sameLocalDay,
  SHARE_DELAY_MS,
  splitEqually,
  type PassKind,
} from "@/lib/events/live-rules";
import { cameraIsOn, liveRoom } from "@/lib/events/live-room.server";
import { replayUrlFor } from "@/lib/events/replay.server";

export type LiveRight = "STAFF" | "TICKET" | "PASS";

const PAID_TICKET = ["PAID", "CHECKED_IN"] as const;

export async function findLiveEvent(id: string) {
  return withDbRetry(() =>
    prisma.event.findUnique({
      where: { id },
      include: { ticketTypes: { select: { priceCents: true }, orderBy: { priceCents: "asc" } } },
    }),
  );
}
export type LiveEvent = NonNullable<Awaited<ReturnType<typeof findLiveEvent>>>;

/** Organisateur, créateur de la fiche ou équipe Kuetu Shop. */
export async function isEventStaff(
  userId: string,
  event: { organizerUserId: string; createdByUserId: string },
) {
  if (userId === event.organizerUserId || userId === event.createdByUserId) return true;
  return (await assertChipShopOwner(userId)).isOwner;
}

async function hasPaid(userId: string, event: Pick<Event, "id" | "startsAt" | "endsAt">): Promise<"TICKET" | "PASS" | null> {
  const ticket = await prisma.ticket.findFirst({
    where: { eventId: event.id, buyerUserId: userId, status: { in: [...PAID_TICKET] } },
    select: { id: true },
  });
  if (ticket) return "TICKET";
  const passes = await prisma.livePass.findMany({
    where: { userId, endsAt: { gte: event.startsAt } },
    select: { startsAt: true, endsAt: true },
  });
  return passes.some((pass) => passCovers(pass, event)) ? "PASS" : null;
}

export async function accessOf(userId: string, event: LiveEvent): Promise<LiveRight | null> {
  if (await isEventStaff(userId, event)) return "STAFF";
  return hasPaid(userId, event);
}

/** Caméra allumée dans la fenêtre du direct ; note la première image reçue. */
async function cameraFor(event: LiveEvent | Event) {
  if (!event.liveEnabled || !liveWindowOpen(event)) return false;
  const on = await cameraIsOn(event.id);
  if (on && !event.liveStartedAt && Date.now() >= event.startsAt.getTime() - LIVE_OPEN_BEFORE_MS) {
    await prisma.event.updateMany({ where: { id: event.id, liveStartedAt: null }, data: { liveStartedAt: new Date() } });
  }
  return on;
}

export async function passPrices() {
  const row = await withDbRetry(() =>
    prisma.platformFeeSettings.findUnique({
      where: { id: "default" },
      select: { liveDayPassCents: true, liveMonthPassCents: true },
    }),
  );
  return { dayCents: row?.liveDayPassCents ?? 0, monthCents: row?.liveMonthPassCents ?? DEFAULT_MONTH_PASS_CENTS };
}

/** Part des artistes sur chaque forfait, réglée par l'administrateur. */
export async function passShareBps() {
  const row = await withDbRetry(() =>
    prisma.platformFeeSettings.findUnique({ where: { id: "default" }, select: { liveOrganizerShareBps: true } }),
  );
  return row?.liveOrganizerShareBps ?? DEFAULT_ORGANIZER_SHARE_BPS;
}

/** Ce que l'écran du direct affiche. N'entame pas les minutes gratuites. */
export async function liveInfo(event: LiveEvent, userId: string | null) {
  const camera = await cameraFor(event);
  const state = liveState(event, camera);
  const [right, viewer, passes] = await Promise.all([
    userId ? accessOf(userId, event) : null,
    userId
      ? prisma.eventViewer.findUnique({
          where: { eventId_userId: { eventId: event.id, userId } },
          select: { previewStartedAt: true },
        })
      : null,
    passPrices(),
  ]);
  const staff = right === "STAFF";
  return {
    event: {
      id: event.id,
      title: event.title,
      imageUrl: event.imageUrl,
      organizerName: event.organizerName,
      venue: event.venue,
      city: event.city,
      currency: event.currency,
      startsAt: event.startsAt.toISOString(),
      endsAt: event.endsAt.toISOString(),
    },
    enabled: event.liveEnabled,
    state,
    /** La caméra a déjà envoyé de l'image : « SOON » veut alors dire coupure. */
    started: Boolean(event.liveStartedAt),
    staff,
    right,
    paid: Boolean(right),
    previewMs: PREVIEW_MS,
    previewRemainingMs: previewRemainingMs(viewer?.previewStartedAt),
    hasReplay: Boolean(event.replayPath),
    /** Lien signé, seulement pour qui a payé. */
    replayUrl: userId && right && event.replayPath ? replayUrlFor(event.id, userId) : null,
    passes,
    ticket: {
      onSale: isSalesWindowOpen(event) && event.ticketTypes.length > 0,
      fromCents: event.ticketTypes[0]?.priceCents ?? null,
    },
  };
}

/** Coupures programmées à la fin des minutes gratuites (le balayage rattrape un redémarrage). */
const kicks = new Map<string, ReturnType<typeof setTimeout>>();

function scheduleKick(eventId: string, userId: string, delayMs: number) {
  const key = `${eventId}:${userId}`;
  clearTimeout(kicks.get(key));
  const timer = setTimeout(() => {
    kicks.delete(key);
    void enforceViewer(eventId, userId).catch((error) => console.error("[direct] coupure", error));
  }, delayMs);
  timer.unref?.();
  kicks.set(key, timer);
}

/** Coupe ce spectateur s'il n'a plus de minutes gratuites et n'a pas payé. */
export async function enforceViewer(eventId: string, userId: string) {
  const event = await findLiveEvent(eventId);
  if (!event) return false;
  const viewer = await prisma.eventViewer.findUnique({ where: { eventId_userId: { eventId, userId } } });
  if (viewer && previewRemainingMs(viewer.previewStartedAt) > 0) return false;
  if (await accessOf(userId, event)) return false;
  await liveRoom().kick(eventId, userId);
  return true;
}

const swept = new Map<string, number>();

/** Spectateurs encore connectés sans droit ; au plus une fois toutes les 10 s par événement. */
export async function enforceRoom(eventId: string, force = false) {
  if (!force && Date.now() - (swept.get(eventId) ?? 0) < 10_000) return 0;
  swept.set(eventId, Date.now());
  return (await sweepRoom(eventId)).out;
}

const guards = new Map<string, ReturnType<typeof setInterval>>();

/**
 * Surveille la salle tant qu'on la regarde. Un spectateur coupé qui revient avec
 * son jeton (encore accepté une minute après son expiration, et renouvelé par le
 * serveur vidéo tant qu'il est connecté) est recoupé dans les 10 s.
 */
function guardRoom(eventId: string) {
  if (guards.has(eventId)) return;
  let empty = 0;
  const timer = setInterval(() => {
    void sweepRoom(eventId)
      .then(({ connected }) => {
        empty = connected ? 0 : empty + 1;
        // Personne depuis 15 min : plus aucun jeton à surveiller.
        if (empty < 90) return;
        clearInterval(timer);
        guards.delete(eventId);
      })
      .catch((error) => console.error("[direct] surveillance", error));
  }, 10_000);
  timer.unref?.();
  guards.set(eventId, timer);
}

async function sweepRoom(eventId: string) {
  const event = await findLiveEvent(eventId);
  if (!event) return { connected: 0, out: 0 };
  const connected = await liveRoom().viewers(eventId);
  if (!connected.length) return { connected: 0, out: 0 };
  const [viewers, tickets, passes] = await Promise.all([
    prisma.eventViewer.findMany({
      where: { eventId, userId: { in: connected } },
      select: { userId: true, access: true, previewStartedAt: true },
    }),
    prisma.ticket.findMany({
      where: { eventId, buyerUserId: { in: connected }, status: { in: [...PAID_TICKET] } },
      select: { buyerUserId: true },
    }),
    prisma.livePass.findMany({
      where: { userId: { in: connected }, endsAt: { gte: event.startsAt } },
      select: { userId: true, startsAt: true, endsAt: true },
    }),
  ]);
  const allowed = new Set([
    ...tickets.map((row) => row.buyerUserId),
    ...passes.filter((pass) => passCovers(pass, event)).map((row) => row.userId),
    ...viewers
      .filter((row) => row.access === "STAFF" || (row.previewStartedAt && previewRemainingMs(row.previewStartedAt) > 0))
      .map((row) => row.userId),
  ]);
  const out = connected.filter((userId) => !allowed.has(userId));
  for (const userId of out) await liveRoom().kick(eventId, userId);
  return { connected: connected.length, out: out.length };
}

/**
 * Entrer dans le direct, ou y rester (appelé toutes les 20 s). Rend un jeton
 * vidéo si le compte a payé ou s'il lui reste des minutes gratuites.
 */
export async function joinLive(event: LiveEvent, user: { id: string; name: string }) {
  const state = liveState(event, await cameraFor(event));
  if (state !== "LIVE") return { status: 200 as const, body: { state } };

  const right = await accessOf(user.id, event);
  const now = new Date();
  const viewer = await prisma.eventViewer.upsert({
    where: { eventId_userId: { eventId: event.id, userId: user.id } },
    create: { eventId: event.id, userId: user.id, access: right ?? "PREVIEW", lastSeenAt: now },
    update: { access: right ?? "PREVIEW", lastSeenAt: now },
  });
  guardRoom(event.id);
  void enforceRoom(event.id).catch((error) => console.error("[direct] balayage", error));

  let previewMs: number | null = null;
  if (!right) {
    let startedAt = viewer.previewStartedAt;
    if (!startedAt) {
      // Deux demandes en même temps : la première heure gagne.
      await prisma.eventViewer.updateMany({
        where: { id: viewer.id, previewStartedAt: null },
        data: { previewStartedAt: now },
      });
      startedAt =
        (await prisma.eventViewer.findUnique({ where: { id: viewer.id }, select: { previewStartedAt: true } }))
          ?.previewStartedAt ?? now;
    }
    previewMs = previewRemainingMs(startedAt);
    if (previewMs <= 0) {
      await liveRoom().kick(event.id, user.id);
      return {
        status: 402 as const,
        body: {
          state,
          code: "PAYWALL",
          error: "Tes 5 minutes gratuites sont terminées : prends un billet ou un forfait pour continuer",
        },
      };
    }
    scheduleKick(event.id, user.id, previewMs + 1_000);
  }

  const ttl = previewMs === null ? 6 * 60 * 60 : Math.ceil(previewMs / 1000) + 30;
  const video = await liveRoom().token(event.id, user.id, user.name, ttl);
  return {
    status: 200 as const,
    body: { state, paid: Boolean(right), previewRemainingMs: previewMs, ...video },
  };
}

/** Directs d'aujourd'hui ou en cours : l'alerte en haut de Découvrir. */
export async function todayLives(tz: number) {
  const now = Date.now();
  const rows = await withDbRetry(() =>
    prisma.event.findMany({
      where: {
        liveEnabled: true,
        status: { in: ["ON_SALE", "CLOSED"] },
        liveEndedAt: null,
        startsAt: { lte: new Date(now + 36 * 60 * 60_000) },
        endsAt: { gte: new Date(now - LIVE_GRACE_MS) },
      },
      orderBy: { startsAt: "asc" },
      take: 20,
    }),
  );
  const events = [];
  for (const row of rows) {
    const live = liveState(row, await cameraFor(row)) === "LIVE";
    if (!live && !sameLocalDay(now, row.startsAt.getTime(), tz)) continue;
    events.push({
      id: row.id,
      title: row.title,
      imageUrl: row.imageUrl,
      organizerName: row.organizerName,
      startsAt: row.startsAt.toISOString(),
      live,
    });
  }
  return events.sort((a, b) => Number(b.live) - Number(a.live)).slice(0, 5);
}

/** Ce que le compte a payé : directs à venir, en cours et rediffusions. */
export async function myLives(userId: string) {
  const [tickets, passes] = await Promise.all([
    prisma.ticket.findMany({
      where: { buyerUserId: userId, status: { in: [...PAID_TICKET] }, event: { liveEnabled: true } },
      select: { eventId: true },
      distinct: ["eventId"],
    }),
    prisma.livePass.findMany({
      where: { userId },
      orderBy: { startsAt: "desc" },
      take: 60,
      select: { id: true, kind: true, startsAt: true, endsAt: true },
    }),
  ]);
  const covered = passes.map((pass) => ({
    startsAt: { lte: pass.endsAt },
    endsAt: { gte: new Date(pass.startsAt.getTime() - LIVE_GRACE_MS) },
  }));
  const rows =
    tickets.length || covered.length
      ? await prisma.event.findMany({
          where: {
            liveEnabled: true,
            status: { notIn: ["DRAFT", "CANCELLED"] },
            OR: [{ id: { in: tickets.map((row) => row.eventId) } }, ...covered],
          },
          orderBy: { startsAt: "desc" },
          take: 60,
        })
      : [];
  const now = Date.now();
  const events = [];
  for (const row of rows) {
    const state = liveState(row, await cameraFor(row), now);
    events.push({
      id: row.id,
      title: row.title,
      imageUrl: row.imageUrl,
      organizerName: row.organizerName,
      startsAt: row.startsAt.toISOString(),
      state,
    });
  }
  return {
    events,
    passes: passes
      .filter((pass) => pass.endsAt.getTime() > now)
      .map((pass) => ({ kind: pass.kind, endsAt: pass.endsAt.toISOString() })),
  };
}

export async function buyPass(input: {
  userId: string;
  kind: PassKind;
  audit: AuditCtx;
  idempotency: { key: string; requestHash: string };
}) {
  const [prices, shareBps] = await Promise.all([passPrices(), passShareBps()]);
  const price = input.kind === "DAY" ? prices.dayCents : prices.monthCents;
  const organizerCents = organizerShareCents(price, shareBps);
  if (price <= 0) throw new TicketError(409, "Ce forfait n’est pas proposé");
  const op = { userId: input.userId, scope: "LIVE_PASS" as const, ...input.idempotency };
  type Result = { pass: { id: string; kind: PassKind; endsAt: string }; chargedCents: number; currency: "USD" };

  return prisma.$transaction(async (tx) => {
    const began = await beginIdempotentInTx(tx, op);
    if (began.replayed) return began.replay.response as unknown as Result;
    // Le débit verrouille le portefeuille : deux achats en même temps se suivent.
    try {
      await debitWalletWithFx(tx, input.userId, "USD", price, null, `PASS-${input.kind}`);
    } catch (error) {
      const message = error instanceof Error ? error.message : "";
      if (message.includes("Solde insuffisant")) {
        throw new TicketError(402, "Solde insuffisant : recharge ton portefeuille");
      }
      throw error;
    }
    const now = new Date();
    const active = await tx.livePass.findFirst({
      where: { userId: input.userId, endsAt: { gt: now }, ...(input.kind === "MONTH" ? { kind: "MONTH" } : {}) },
      orderBy: { endsAt: "desc" },
      select: { endsAt: true },
    });
    if (active) {
      throw new TicketError(409, `Tu as déjà un forfait actif jusqu’au ${active.endsAt.toLocaleDateString("fr-FR")}`);
    }
    const pass = await tx.livePass.create({
      data: {
        userId: input.userId,
        kind: input.kind,
        priceCents: price,
        startsAt: now,
        endsAt: new Date(now.getTime() + PASS_MS[input.kind]),
        organizerBps: shareBps,
        organizerCents,
      },
    });
    // Comme pour un billet : la part Kuetu Shop est encaissée, celle des
    // artistes reste en caisse jusqu'à la fin du forfait.
    const platformCents = price - organizerCents;
    await creditTreasury(tx, {
      amountCents: platformCents,
      grossFeeCents: platformCents,
      partnerShareCents: organizerCents,
      currency: "USD",
      kind: "LIVE_PASS",
      sourceRef: `live_pass:${pass.id}`,
      note: `Forfait direct (${input.kind === "DAY" ? "jour" : "mois"})`,
      actorUserId: input.userId,
    });
    if (organizerCents > 0) {
      await ensureTreasury(tx);
      await tx.platformTreasury.update({ where: { id: "chipshop" }, data: { usdCents: { increment: organizerCents } } });
      await writeAudit(tx, {
        ...input.audit,
        action: "LIVE_PASS_ORGANIZER_HOLD",
        detail: { passId: pass.id, organizerCents, currency: "USD" },
      });
    }
    await writeAudit(tx, {
      ...input.audit,
      action: "LIVE_PASS_PURCHASE",
      detail: { passId: pass.id, kind: input.kind, priceCents: price },
    });
    const result: Result = {
      pass: { id: pass.id, kind: input.kind, endsAt: pass.endsAt.toISOString() },
      chargedCents: price,
      currency: "USD",
    };
    await completeIdempotentInTx(tx, { ...op, httpStatus: 200, response: result });
    return result;
  });
}

/**
 * Direct annulé ou jamais diffusé : les forfaits qui le couvraient gagnent un
 * jour (rien n'est remboursé). Appelé par les tâches périodiques.
 */
export async function runEventPassJob(now = new Date()) {
  // Les directs en cours que personne n'a encore ouverts sont notés ici.
  const running = await prisma.event.findMany({
    where: { liveEnabled: true, liveStartedAt: null, liveEndedAt: null, startsAt: { lte: now }, endsAt: { gte: now } },
    take: 50,
  });
  for (const event of running) await cameraFor(event);

  const missed = await prisma.event.findMany({
    where: {
      liveEnabled: true,
      passExtendedAt: null,
      OR: [
        { status: "CANCELLED" },
        // Une semaine au plus : activer le direct d'un vieil événement ne prolonge rien.
        {
          liveStartedAt: null,
          endsAt: { lt: new Date(now.getTime() - LIVE_GRACE_MS), gte: new Date(now.getTime() - 7 * PASS_MS.DAY) },
        },
      ],
    },
    select: { id: true, startsAt: true, endsAt: true },
    take: 50,
  });
  let extended = 0;
  for (const event of missed) {
    await prisma.$transaction(async (tx) => {
      const claimed = await tx.event.updateMany({
        where: { id: event.id, passExtendedAt: null },
        data: { passExtendedAt: now },
      });
      if (!claimed.count) return;
      const passes = await tx.livePass.findMany({
        where: { startsAt: { lte: new Date(event.endsAt.getTime() + LIVE_GRACE_MS) }, endsAt: { gte: event.startsAt } },
        select: { id: true, endsAt: true },
      });
      for (const pass of passes) {
        await tx.livePass.update({
          where: { id: pass.id },
          data: { endsAt: new Date(Math.max(pass.endsAt.getTime(), now.getTime()) + PASS_MS.DAY) },
        });
        extended += 1;
      }
    });
  }
  return { missed: missed.length, extended, shared: await settlePassShares(now) };
}

/** Forfaits terminés depuis un jour : la part des artistes est versée. */
export async function settlePassShares(now = new Date()) {
  const due = await prisma.livePass.findMany({
    where: { settledAt: null, endsAt: { lte: new Date(now.getTime() - SHARE_DELAY_MS) } },
    orderBy: { endsAt: "asc" },
    take: 50,
  });
  let settled = 0;
  for (const pass of due) {
    try {
      if (await settlePass(pass, now)) settled += 1;
    } catch (error) {
      console.error("[direct] versement du forfait", pass.id, error);
    }
  }
  return settled;
}

/**
 * Parts égales entre les concerts diffusés que le détenteur a regardés avec ce
 * forfait ; s'il n'en a regardé aucun, entre tous ceux diffusés pendant sa
 * période. Aucun concert diffusé : la somme reste à Kuetu Shop. Organisateur
 * sans compte : Kuetu Shop encaisse sa part et la reverse elle-même plus tard.
 */
async function settlePass(
  pass: { id: string; userId: string; startsAt: Date; endsAt: Date; organizerCents: number },
  now: Date,
) {
  const covered = (
    await prisma.event.findMany({
      where: {
        liveEnabled: true,
        status: { not: "CANCELLED" },
        startsAt: { lte: pass.endsAt },
        endsAt: { gte: new Date(pass.startsAt.getTime() - LIVE_GRACE_MS) },
      },
      select: {
        id: true,
        title: true,
        startsAt: true,
        endsAt: true,
        liveStartedAt: true,
        liveEndedAt: true,
        organizerName: true,
        organizerUserId: true,
        createdByUserId: true,
        organizer: { select: { email: true } },
      },
      orderBy: [{ startsAt: "asc" }, { id: "asc" }],
    })
  ).filter((event) => passCovers(pass, event));
  // Un concert couvert est encore en cours : on attend.
  if (covered.some((event) => !event.liveEndedAt && now.getTime() < event.endsAt.getTime() + LIVE_GRACE_MS)) {
    return false;
  }
  const broadcast = covered.filter((event) => event.liveStartedAt);
  const seen = await prisma.eventViewer.findMany({
    where: { userId: pass.userId, access: "PASS", eventId: { in: broadcast.map((event) => event.id) } },
    select: { eventId: true },
  });
  const watched = broadcast.filter((event) => seen.some((row) => row.eventId === event.id));
  const chosen = watched.length ? watched : broadcast;

  return prisma.$transaction(async (tx) => {
    // Un seul versement, même si deux tâches passent en même temps.
    const claimed = await tx.livePass.updateMany({
      where: { id: pass.id, settledAt: null, endsAt: pass.endsAt },
      data: { settledAt: now },
    });
    if (!claimed.count) return false;
    const amount = pass.organizerCents;
    if (amount <= 0) return true;
    await debitTreasury(tx, {
      amountCents: amount,
      currency: "USD",
      action: "LIVE_PASS_SHARE_DEBIT",
      detail: { passId: pass.id },
    });
    if (!chosen.length) {
      await creditTreasury(tx, {
        amountCents: amount,
        currency: "USD",
        kind: "LIVE_PASS",
        sourceRef: `live_pass_rest:${pass.id}`,
        note: "Forfait direct sans concert diffusé",
      });
      return true;
    }
    const parts = splitEqually(amount, chosen.length);
    for (const [index, event] of chosen.entries()) {
      const cents = parts[index]!;
      if (cents <= 0) continue;
      const heldByPlatform = !hasOrganizerAccount(event);
      const share = await tx.livePassShare.create({
        data: {
          passId: pass.id,
          eventId: event.id,
          organizerUserId: event.organizerUserId,
          amountCents: cents,
          heldByPlatform,
        },
      });
      if (heldByPlatform) {
        await creditTreasury(tx, {
          amountCents: cents,
          currency: "USD",
          kind: "LIVE_PASS_HELD",
          sourceRef: `live_pass_share:${share.id}`,
          note: `À reverser à ${event.organizerName} · ${event.title}`,
        });
        continue;
      }
      const credit = await creditWalletLocked(tx, event.organizerUserId, "USD", cents);
      await tx.walletTransaction.create({
        data: {
          walletId: credit.wallet.id,
          type: "ESCROW_RELEASE",
          amountCents: cents,
          currency: "USD",
          balanceAfterCents: credit.nextCents,
          provider: PURCHASE_PROVIDER,
          status: "SUCCESS",
          reference: `PASS-OUT-${share.id}`,
          metadata: { kind: "livePass", passId: pass.id, eventId: event.id, split: "organizer" },
        },
      });
    }
    await writeAudit(tx, {
      actorType: "SYSTEM",
      action: "LIVE_PASS_SHARE",
      detail: { passId: pass.id, organizerCents: amount, events: chosen.length, watched: watched.length },
    });
    return true;
  });
}
