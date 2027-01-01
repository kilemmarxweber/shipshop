"use client";

import { Button } from "@/components/ui/button";
import { fetchJson } from "@/lib/fetch-json";
import { Room, RoomEvent, Track, type RemoteTrack } from "livekit-client";
import { useEffect, useRef, useState } from "react";

type Join = {
  state?: string;
  code?: string;
  error?: string;
  url?: string;
  token?: string;
  paid?: boolean;
  previewRemainingMs?: number | null;
};

const clock = (ms: number) => {
  const seconds = Math.ceil(ms / 1000);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
};

/**
 * Le direct lui-même. Demande le droit d'entrer toutes les 20 s ; à la fin des
 * minutes gratuites, coupe et rend la main à l'écran de paiement.
 */
export function LivePlayer({
  eventId,
  onPaywall,
  onOver,
}: {
  eventId: string;
  onPaywall: () => void;
  onOver: () => void;
}) {
  const video = useRef<HTMLVideoElement>(null);
  const audio = useRef<HTMLAudioElement>(null);
  const room = useRef<Room | null>(null);
  const [status, setStatus] = useState<"joining" | "waiting" | "playing">("joining");
  const [message, setMessage] = useState<string | null>(null);
  const [deadline, setDeadline] = useState<number | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [muted, setMuted] = useState(false);
  const handlers = useRef({ onPaywall, onOver });
  useEffect(() => {
    handlers.current = { onPaywall, onOver };
  }, [onPaywall, onOver]);

  useEffect(() => {
    let alive = true;
    let joining = false;

    const leave = () => {
      const current = room.current;
      room.current = null;
      void current?.disconnect();
    };

    async function connect(url: string, token: string) {
      const next = new Room({ adaptiveStream: true });
      next.on(RoomEvent.TrackSubscribed, (track: RemoteTrack) => {
        const element = track.kind === Track.Kind.Video ? video.current : audio.current;
        if (!element) return;
        track.attach(element);
        if (track.kind === Track.Kind.Video) setStatus("playing");
      });
      next.on(RoomEvent.TrackUnsubscribed, (track: RemoteTrack) => {
        track.detach();
        if (track.kind === Track.Kind.Video) setStatus("waiting");
      });
      next.on(RoomEvent.AudioPlaybackStatusChanged, () => setMuted(!next.canPlaybackAudio));
      next.on(RoomEvent.Disconnected, () => {
        if (room.current === next) room.current = null;
      });
      room.current = next;
      setStatus("waiting");
      await next.connect(url, token);
      if (!alive) leave();
    }

    async function join() {
      if (joining) return;
      joining = true;
      try {
        const { res, data } = await fetchJson<Join>(`/api/events/${eventId}/live`, { method: "POST" });
        if (!alive) return;
        if (res.status === 402) {
          leave();
          handlers.current.onPaywall();
          return;
        }
        if (!res.ok || !data) {
          setMessage(data?.error ?? "Direct indisponible");
          return;
        }
        if (data.state !== "LIVE" || !data.url || !data.token) {
          leave();
          handlers.current.onOver();
          return;
        }
        setMessage(null);
        setDeadline(data.previewRemainingMs == null ? null : Date.now() + data.previewRemainingMs);
        if (!room.current) await connect(data.url, data.token);
      } catch {
        if (alive) setMessage("Connexion au direct perdue, nouvel essai…");
        leave();
      } finally {
        joining = false;
      }
    }

    void join();
    const beat = setInterval(() => void join(), 20_000);
    const tick = setInterval(() => setNow(Date.now()), 500);
    return () => {
      alive = false;
      clearInterval(beat);
      clearInterval(tick);
      leave();
    };
  }, [eventId]);

  const remaining = deadline === null ? null : Math.max(0, deadline - now);
  useEffect(() => {
    if (remaining !== 0) return;
    void room.current?.disconnect();
    room.current = null;
    handlers.current.onPaywall();
  }, [remaining]);

  return (
    <div className="relative aspect-video w-full overflow-hidden rounded-2xl bg-black">
      <video ref={video} autoPlay playsInline muted className="size-full object-contain" />
      <audio ref={audio} autoPlay />
      <span className="absolute left-3 top-3 rounded-full bg-red-600 px-2.5 py-1 text-[11px] font-bold uppercase text-white">
        En direct
      </span>
      {remaining !== null ? (
        <span className="absolute right-3 top-3 rounded-full bg-black/70 px-2.5 py-1 text-xs font-semibold tabular-nums text-white">
          Gratuit : {clock(remaining)}
        </span>
      ) : null}
      {status !== "playing" || message ? (
        <p className="absolute inset-0 flex items-center justify-center px-6 text-center text-sm text-white/80">
          {message ?? (status === "joining" ? "Connexion au direct…" : "En attente de l’image…")}
        </p>
      ) : null}
      {muted ? (
        <Button
          type="button"
          className="absolute bottom-3 left-1/2 -translate-x-1/2"
          onClick={() => void room.current?.startAudio().then(() => setMuted(false))}
        >
          Activer le son
        </Button>
      ) : null}
    </div>
  );
}
