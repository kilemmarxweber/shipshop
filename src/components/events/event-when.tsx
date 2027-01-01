import { eventDay, eventTime } from "@/lib/events/when";
import { CalendarDays, Clock } from "lucide-react";

/** Date de début et heure de lancement d'un événement, bien en vue avant l'achat. */
export function EventWhen({ startsAt, endsAt, live }: { startsAt: string; endsAt?: string; live?: boolean }) {
  return (
    <div className={`mt-3 rounded-2xl border bg-surface p-3 ${live ? "border-red-600/50" : "border-border"}`}>
      <div className="flex flex-wrap gap-x-6 gap-y-2">
        <div>
          <p className="flex items-center gap-1.5 text-[11px] font-bold uppercase text-muted-foreground">
            <CalendarDays className="size-3.5" /> Date de début
          </p>
          <p className="font-heading text-base font-extrabold">{eventDay(startsAt)}</p>
        </div>
        <div>
          <p className="flex items-center gap-1.5 text-[11px] font-bold uppercase text-muted-foreground">
            <Clock className="size-3.5" /> Heure de lancement
          </p>
          <p className="font-heading text-base font-extrabold">{eventTime(startsAt)}</p>
        </div>
      </div>
      {live ? (
        <p className="mt-2 text-sm font-extrabold text-red-600">● Diffusé en direct à partir de cette heure</p>
      ) : null}
      {endsAt ? (
        <p className="mt-1 text-xs text-muted-foreground">
          Fin : {eventDay(endsAt)} à {eventTime(endsAt)}
        </p>
      ) : null}
    </div>
  );
}
