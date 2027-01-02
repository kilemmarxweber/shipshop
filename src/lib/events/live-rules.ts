/**
 * Règles des directs d'événements, sans base ni réseau.
 *
 * Un compte regarde 5 minutes gratuites, à partir de sa première ouverture du
 * direct. Ensuite : un billet de l'événement ou un forfait qui couvre son
 * horaire. Qui a payé revoit la rediffusion sans limite.
 */
export const PREVIEW_MS = 5 * 60_000;
/** Le public peut entrer un peu avant l'heure ; avant, seule l'équipe voit la caméra. */
export const LIVE_OPEN_BEFORE_MS = 15 * 60_000;
/** Un concert qui déborde reste en direct ; passé ce délai il est terminé. */
export const LIVE_GRACE_MS = 2 * 60 * 60_000;

export const PASS_MS = { DAY: 24 * 60 * 60_000, MONTH: 30 * 24 * 60 * 60_000 } as const;
export type PassKind = keyof typeof PASS_MS;

export type LiveState = "CANCELLED" | "SOON" | "LIVE" | "ENDED" | "REPLAY";

type Timed = {
  status: string;
  startsAt: Date;
  endsAt: Date;
  liveEndedAt?: Date | null;
  replayPath?: string | null;
};

/** La caméra n'est interrogée que dans la fenêtre du direct. */
export function liveWindowOpen(event: Timed, now = Date.now()) {
  if (event.status === "CANCELLED" || event.liveEndedAt) return false;
  return now >= event.startsAt.getTime() - LIVE_OPEN_BEFORE_MS && now <= event.endsAt.getTime() + LIVE_GRACE_MS;
}

export function liveState(event: Timed, cameraOn: boolean, now = Date.now()): LiveState {
  if (event.status === "CANCELLED") return "CANCELLED";
  if (event.liveEndedAt || now > event.endsAt.getTime() + LIVE_GRACE_MS) {
    return event.replayPath ? "REPLAY" : "ENDED";
  }
  return cameraOn && liveWindowOpen(event, now) ? "LIVE" : "SOON";
}

/** La part des artistes n'est versée qu'un jour après la fin du forfait. */
export const SHARE_DELAY_MS = 24 * 60 * 60_000;
export const DEFAULT_ORGANIZER_SHARE_BPS = 6000;
/** Prix de départ du forfait mois ; l'admin le change quand il veut. */
export const DEFAULT_MONTH_PASS_CENTS = 1000;
/** Prix de départ pour revoir un événement passé ; 0 = non proposé, l'admin le change. */
export const DEFAULT_REPLAY_CENTS = 200;

/**
 * Terminé : la fin annoncée est passée, les billets ne se vendent plus. Un direct
 * commencé et pas encore arrêté peut déborder (deux heures au plus).
 */
export function eventOver(
  event: { endsAt: Date; liveEnabled?: boolean; liveStartedAt?: Date | null; liveEndedAt?: Date | null },
  now = Date.now(),
) {
  const running = event.liveEnabled && event.liveStartedAt && !event.liveEndedAt;
  return now > event.endsAt.getTime() + (running ? LIVE_GRACE_MS : 0);
}

/** Un forfait ouvre sa période ; une rediffusion achetée n'ouvre que son événement. */
export function passOpens(
  pass: { kind: string; eventId: string | null; startsAt: Date; endsAt: Date },
  event: { id: string; startsAt: Date; endsAt: Date },
) {
  return pass.kind === "REPLAY" ? pass.eventId === event.id : passCovers(pass, event);
}

/**
 * Sans compte : aucun compte d'organisateur n'a été choisi (la fiche porte alors
 * celui de l'admin qui l'a créée), ou ce compte a été supprimé.
 */
export function hasOrganizerAccount(event: {
  organizerUserId: string;
  createdByUserId: string;
  organizer: { email: string };
}) {
  return (
    event.organizerUserId !== event.createdByUserId &&
    !event.organizer.email.endsWith("@deleted.placeholder.invalid")
  );
}

/** Part des artistes sur un forfait ; le reste revient à la plateforme. */
export function organizerShareCents(priceCents: number, bps: number) {
  const kept = Math.min(10_000, Math.max(0, Math.trunc(bps)));
  return Math.floor((priceCents * kept) / 10_000);
}

/** Partage égal au centime près : les premiers reçoivent le centime restant. */
export function splitEqually(total: number, parts: number) {
  if (parts <= 0) return [];
  const base = Math.floor(total / parts);
  const rest = total - base * parts;
  return Array.from({ length: parts }, (_, index) => base + (index < rest ? 1 : 0));
}

/** Un forfait ouvre les directs dont l'horaire touche sa période. */
export function passCovers(
  pass: { startsAt: Date; endsAt: Date },
  event: { startsAt: Date; endsAt: Date },
) {
  return (
    pass.startsAt.getTime() <= event.endsAt.getTime() + LIVE_GRACE_MS &&
    pass.endsAt.getTime() >= event.startsAt.getTime()
  );
}

/** Minutes gratuites restantes ; pas encore entamées : la totalité. */
export function previewRemainingMs(startedAt: Date | null | undefined, now = Date.now()) {
  if (!startedAt) return PREVIEW_MS;
  return Math.max(0, PREVIEW_MS - (now - startedAt.getTime()));
}

/**
 * Même jour chez le spectateur. `tz` est `Date.getTimezoneOffset()` (Kinshasa :
 * -60), comme dans les rapports.
 */
export function sameLocalDay(a: number, b: number, tz: number) {
  const day = (time: number) => Math.floor((time - tz * 60_000) / 86_400_000);
  return day(a) === day(b);
}

export function parseTz(raw: string | null) {
  const value = Number(raw);
  return raw !== null && raw !== "" && Number.isInteger(value) && Math.abs(value) <= 840 ? value : -60;
}
