/** Côté organisateur : annoncer le direct, brancher la caméra, terminer. */
import { LIVE_GRACE_MS } from "@/lib/events/live-rules";
import type { LiveEvent } from "@/lib/events/live.server";
import { cameraIsOn, liveRoom } from "@/lib/events/live-room.server";
import { prisma } from "@/lib/prisma";
import { TicketError } from "@/lib/tickets/ledger";

export type BroadcastAction = "announce" | "cancel" | "prepare" | "end";

export async function broadcastStatus(event: LiveEvent) {
  const configured = liveRoom().configured();
  const input = configured && event.liveIngressId && !event.liveEndedAt
    ? await liveRoom().getInput(event.liveIngressId)
    : null;
  const cameraOn = input ? await cameraIsOn(event.id) : false;
  return {
    configured,
    enabled: event.liveEnabled,
    ended: Boolean(event.liveEndedAt),
    startedAt: event.liveStartedAt?.toISOString() ?? null,
    camera: input ? { url: input.url, key: input.key } : null,
    cameraOn,
    viewers: cameraOn ? (await liveRoom().viewers(event.id)).length : 0,
    hasReplay: Boolean(event.replayPath),
  };
}

const reload = (id: string) =>
  prisma.event.findUniqueOrThrow({
    where: { id },
    include: { ticketTypes: { select: { priceCents: true }, orderBy: { priceCents: "asc" } } },
  });

export async function runBroadcastAction(event: LiveEvent, action: BroadcastAction) {
  if (event.status === "CANCELLED") throw new TicketError(409, "Cet événement est annulé");
  const over = Date.now() > event.endsAt.getTime() + LIVE_GRACE_MS;

  if (action === "announce") {
    if (over) throw new TicketError(409, "Cet événement est déjà passé");
    await prisma.event.update({ where: { id: event.id }, data: { liveEnabled: true } });
  } else if (action === "cancel") {
    if (event.liveStartedAt) throw new TicketError(409, "Ce direct a déjà commencé : termine-le");
    if (event.liveIngressId) await liveRoom().removeInput(event.liveIngressId);
    await prisma.event.update({ where: { id: event.id }, data: { liveEnabled: false, liveIngressId: null } });
  } else if (action === "prepare") {
    if (over) throw new TicketError(409, "Cet événement est déjà passé");
    if (!liveRoom().configured()) throw new TicketError(503, "LiveKit n’est pas configuré sur ce serveur");
    const existing = event.liveIngressId ? await liveRoom().getInput(event.liveIngressId) : null;
    const input = existing ?? (await liveRoom().createInput(event.id, event.title, event.organizerName));
    // Un direct terminé par erreur peut reprendre tant que l'horaire le permet.
    await prisma.event.update({
      where: { id: event.id },
      data: { liveEnabled: true, liveIngressId: input.id, liveEndedAt: null },
    });
  } else {
    if (event.liveIngressId) await liveRoom().removeInput(event.liveIngressId);
    await liveRoom().close(event.id);
    await prisma.event.update({
      where: { id: event.id },
      data: { liveEndedAt: new Date(), liveIngressId: null },
    });
  }
  return broadcastStatus(await reload(event.id));
}
