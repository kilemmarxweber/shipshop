"use client";

import { AuthInline } from "@/components/auth-inline";
import { usePageBack } from "@/components/back-nav-context";
import { useMyLives, type MyLives } from "@/components/events/my-lives";
import { PageLoader } from "@/components/page-loader";
import { eventPosterUrl } from "@/lib/tickets/posters";
import Link from "next/link";

const STATE: Record<MyLives["events"][number]["state"], string> = {
  LIVE: "En direct",
  SOON: "À venir",
  REPLAY: "Revoir",
  ENDED: "Terminé",
  CANCELLED: "Annulé",
};

export default function MyLivesPage() {
  const { userId, data, failed } = useMyLives();
  usePageBack({ fallbackHref: "/" });

  return (
    <div className="mx-auto max-w-lg px-4 py-6">
      <h1 className="font-heading text-2xl font-bold">Mes directs</h1>
      <p className="mt-1 text-sm text-muted-foreground">
        Les événements que tu as payés, à voir en direct ou à revoir.
      </p>
      {!userId ? (
        <div className="mt-5">
          <AuthInline />
        </div>
      ) : failed ? (
        <p className="mt-6 text-sm text-muted-foreground">Chargement impossible. Réessaie plus tard.</p>
      ) : !data ? (
        <PageLoader />
      ) : (
        <>
          {data.passes.map((pass) => (
            <p key={`${pass.kind}-${pass.endsAt}`} className="mt-4 rounded-xl bg-primary/10 px-3 py-2 text-sm">
              Forfait {pass.kind === "DAY" ? "jour" : "mois"} actif jusqu’au{" "}
              {new Date(pass.endsAt).toLocaleString("fr-FR", { dateStyle: "long", timeStyle: "short" })}
            </p>
          ))}
          {data.events.length ? (
            <ul className="mt-4 space-y-2">
              {data.events.map((event) => (
                <li key={event.id}>
                  <Link href={`/events/${event.id}/direct`} className="flex items-center gap-3 rounded-2xl border border-border p-3">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={eventPosterUrl(event.imageUrl, event.id)} alt="" className="size-14 rounded-xl object-cover" />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-semibold">{event.title}</span>
                      <span className="block truncate text-xs text-muted-foreground">
                        {event.organizerName} · {new Date(event.startsAt).toLocaleDateString("fr-FR")}
                      </span>
                    </span>
                    <span
                      className={`shrink-0 rounded-full px-2.5 py-1 text-xs font-semibold ${
                        event.state === "LIVE" ? "bg-red-600 text-white" : "bg-muted text-foreground"
                      }`}
                    >
                      {STATE[event.state]}
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          ) : (
            <p className="mt-6 text-sm text-muted-foreground">
              Rien pour l’instant. Un billet ou un forfait payé apparaît ici.
            </p>
          )}
        </>
      )}
    </div>
  );
}
