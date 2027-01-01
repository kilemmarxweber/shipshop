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
  passes: { dayCents: number; monthCents: number };
  ticket: { onSale: boolean; fromCents: number | null };
};
