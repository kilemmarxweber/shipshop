/** Réponse de `GET /api/events/:id/live`. */
export type LiveInfo = {
  event: {
    id: string;
    title: string;
    imageUrl: string | null;
    organizerName: string;
    venue: string;
    city: string;
    currency: string;
    startsAt: string;
    endsAt: string;
  };
  enabled: boolean;
  state: "CANCELLED" | "SOON" | "LIVE" | "ENDED" | "REPLAY";
  started: boolean;
  staff: boolean;
  paid: boolean;
  previewRemainingMs: number;
  hasReplay: boolean;
  replayUrl: string | null;
  /** replayCents : revoir cet événement passé sans billet ni forfait (0 : non proposé). */
  passes: { dayCents: number; monthCents: number; replayCents?: number };
  ticket: { onSale: boolean; fromCents: number | null };
};
