"use client";

import { AuthInline } from "@/components/auth-inline";
import { usePageBack } from "@/components/back-nav-context";
import { LivePaywall } from "@/components/events/live-paywall";
import { LivePlayer } from "@/components/events/live-player";
import { LiveStudio } from "@/components/events/live-studio";
import type { LiveInfo } from "@/components/events/live-types";
import { PageLoader } from "@/components/page-loader";
import { authClient } from "@/lib/auth-client";
import { eventDay, eventTime } from "@/lib/events/when";
import { fetchJson } from "@/lib/fetch-json";
import { eventPosterUrl } from "@/lib/tickets/posters";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useCallback, useEffect, useState } from "react";

export default function EventLivePage() {
  const { id } = useParams<{ id: string }>();
  const { data: session } = authClient.useSession();
  const userId = session?.user?.id ?? null;
  const [info, setInfo] = useState<LiveInfo | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [blocked, setBlocked] = useState(false);

  usePageBack({ fallbackHref: `/events/${id}` });

  const load = useCallback(async () => {
    const { res, data } = await fetchJson<LiveInfo & { error?: string }>(`/api/events/${id}/live`);
    if (!res.ok || !data) {
      setError(data?.error ?? "Introuvable");
      return;
    }
    setError(null);
    setInfo(data);
    setBlocked(!data.paid && data.previewRemainingMs <= 0);
  }, [id]);

  useEffect(() => {
    const first = setTimeout(() => void load().catch(() => setError("Connexion impossible")), 0);
    // En attendant le début, ou pendant le direct : l'état est relu.
    const timer = setInterval(() => {
      if (!document.hidden) void load().catch(() => {});
    }, 15_000);
    return () => {
      clearTimeout(first);
      clearInterval(timer);
    };
  }, [load, userId]);

  if (!info) {
    return error ? <p className="px-4 py-10 text-center text-sm text-muted-foreground">{error}</p> : <PageLoader />;
  }

  const { event, state } = info;
  const poster = eventPosterUrl(event.imageUrl, event.id);
  const starts = new Date(event.startsAt).toLocaleString("fr-FR", { dateStyle: "full", timeStyle: "short" });

  const notice = (title: string, text: string) => (
    <div className="relative aspect-video w-full overflow-hidden rounded-2xl bg-black">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={poster} alt="" className="size-full object-cover opacity-40" />
      <div className="absolute inset-0 flex flex-col items-center justify-center gap-1 px-6 text-center text-white">
        <p className="font-heading text-lg font-bold">{title}</p>
        <p className="text-sm text-white/80">{text}</p>
      </div>
    </div>
  );

  let screen;
  let below = null;
  if (!info.enabled) {
    screen = notice("Pas de direct", "Cet événement n’est pas diffusé.");
  } else if (state === "CANCELLED") {
    screen = notice("Événement annulé", "Les forfaits qui le couvraient sont prolongés d’un jour.");
  } else if (state === "SOON") {
    screen = info.started
      ? notice("Le direct est interrompu", "Reste sur cette page, il reprend dès que l’image revient.")
      : notice("Le direct n’a pas encore commencé", `${starts}. Reste sur cette page, il démarre tout seul.`);
    if (!info.paid) {
      const title = info.previewRemainingMs > 0 ? "5 minutes gratuites, ou prends dès maintenant" : "Continuer à regarder";
      below = <LivePaywall info={info} title={title} onPaid={() => void load()} />;
    }
  } else if (state === "LIVE") {
    if (!userId) {
      screen = notice("En direct maintenant", "Connecte-toi : 5 minutes gratuites t’attendent.");
      below = <AuthInline onSuccess={() => void load()} />;
    } else if (blocked) {
      screen = notice("Tes 5 minutes gratuites sont terminées", "Prends un billet ou un forfait pour continuer.");
      below = <LivePaywall info={info} title="Continuer à regarder" onPaid={() => void load()} />;
    } else {
      screen = (
        <LivePlayer
          // Après un achat, on rentre avec un accès sans limite.
          key={info.paid ? "paid" : "free"}
          eventId={event.id}
          onPaywall={() => {
            setBlocked(true);
            void load().catch(() => {});
          }}
          onOver={() => void load().catch(() => {})}
        />
      );
      if (!info.paid) below = <LivePaywall info={info} title="Continuer sans coupure" onPaid={() => void load()} />;
    }
  } else if (state === "REPLAY") {
    if (info.replayUrl) {
      screen = <ReplayVideo src={info.replayUrl} poster={poster} />;
    } else {
      const onSale = (info.passes.replayCents ?? 0) > 0;
      screen = notice(
        "Rediffusion",
        userId
          ? onSale
            ? "Paie une fois pour revoir cet événement."
            : "Réservée à ceux qui avaient un billet ou un forfait pour ce direct."
          : onSale
            ? "Connecte-toi pour la revoir."
            : "Connecte-toi avec le compte qui a payé pour la revoir.",
      );
      if (!userId) below = <AuthInline onSuccess={() => void load()} />;
      else if (onSale) below = <LivePaywall info={info} title="Revoir cet événement" onPaid={() => void load()} />;
    }
  } else {
    screen = notice(
      "Le direct est terminé",
      info.paid ? "La rediffusion apparaîtra ici dès que l’organisateur l’aura envoyée." : "Merci d’avoir regardé.",
    );
  }

  return (
    <div className="mx-auto max-w-2xl px-4 py-6">
      {screen}
      <h1 className="mt-4 font-heading text-xl font-bold">{event.title}</h1>
      <p className="text-sm text-muted-foreground">
        {event.organizerName} · {event.venue}, {event.city}
      </p>
      <p className="mt-1 text-sm font-bold">
        Début : {eventDay(event.startsAt)} à {eventTime(event.startsAt)}
      </p>
      {info.paid && !info.staff ? (
        <p className="mt-2 text-sm font-medium text-emerald-700 dark:text-emerald-400">
          Accès payé : regarde sans limite, la rediffusion est dans{" "}
          <Link href="/events/mine" className="underline">
            Mes directs
          </Link>
          .
        </p>
      ) : null}
      {below ? <div className="mt-5">{below}</div> : null}
      {info.staff ? <LiveStudio eventId={event.id} startsAt={event.startsAt} onChange={() => void load().catch(() => {})} /> : null}
      <Link href={`/events/${event.id}`} className="mt-5 block text-center text-sm text-primary">
        Voir l’événement
      </Link>
    </div>
  );
}

/**
 * Le lien signé change à chaque relecture de la page : on garde le premier pour
 * ne pas relancer la vidéo.
 */
function ReplayVideo({ src, poster }: { src: string; poster: string }) {
  const [first] = useState(src);
  return (
    <video
      src={first}
      poster={poster}
      controls
      playsInline
      controlsList="nodownload"
      className="aspect-video w-full rounded-2xl bg-black"
    />
  );
}
