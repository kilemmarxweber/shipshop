"use client";

import { useBackLevel } from "@/components/back-nav-context";
import { ArrowRight, ChevronLeft, Megaphone, Pause, PlayCircle, Play, Plus, Trash2, Volume2, VolumeX } from "lucide-react";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { createPortal } from "react-dom";

import { useI18n } from "@/components/i18n-provider";
import { fetchJson } from "@/lib/fetch-json";
import { resolvePartnerStoryHref } from "@/lib/growth/story-href";
import type { GrowthSurface } from "@/lib/growth/use-growth-surface";
import { isVideoUrl } from "@/lib/media";
import { cn } from "@/lib/utils";
import { prefetchVideoSources, usePlayableVideoSrc } from "@/lib/video-sources";

export type ViewerStory = NonNullable<GrowthSurface["stories"]>[number] & {
  createdAt?: string;
};

/** Auteur affiché en en-tête (stories vendeur). Absent = stories partenaires. */
export type StoryAuthor = {
  name: string;
  logoUrl?: string | null;
  /** Vendeur connecté : peut retirer ou ajouter des stories. */
  canManage?: boolean;
  onAdd?: () => void;
  onDelete?: (storyId: string) => void;
};

function timeAgo(iso: string | null | undefined) {
  if (!iso) return null;
  const ms = Date.now() - new Date(iso).getTime();
  if (!Number.isFinite(ms)) return null;
  const minutes = Math.max(0, Math.round(ms / 60000));
  if (minutes < 1) return "à l’instant";
  if (minutes < 60) return `il y a ${minutes} min`;
  return `il y a ${Math.round(minutes / 60)} h`;
}

/** Durée d'une story photo (comme un statut WhatsApp). */
const PHOTO_MS = 6000;
/** Plafond d'une story vidéo ; la fin de la vidéo passe à la suivante. */
const VIDEO_MS = 15000;
const SWIPE_PX = 50;
const HOLD_MS = 220;
const NOTICE_KEY = "ss.storyAutoplayNoticeSeen";

function readNoticeSeen() {
  try {
    return window.localStorage.getItem(NOTICE_KEY) === "1";
  } catch {
    return true; // Safari privé : pas de stockage → on ne bloque pas la lecture.
  }
}

function trackClick(id: string) {
  void fetchJson(`/api/growth/campaigns/${id}/event`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ kind: "click" }),
    keepalive: true,
  });
}

/**
 * Stories partenaires en plein écran (port de `StoryViewer` mobile) :
 * lecture auto en boucle, barres de progression, toucher gauche / droite,
 * glisser ← →, maintenir pour mettre en pause, flèches et Échap au clavier.
 * Fonctionne au doigt (iOS / Android) comme à la souris (Chrome, Safari, Firefox).
 */
export function StoryViewer({
  stories,
  startIndex,
  onClose,
  author,
}: {
  stories: ViewerStory[];
  /** null = fermé. */
  startIndex: number | null;
  onClose: () => void;
  author?: StoryAuthor;
}) {
  if (startIndex === null || stories.length === 0 || typeof document === "undefined") return null;
  return createPortal(
    <StoryPlayer
      key={startIndex}
      stories={stories}
      startIndex={Math.min(startIndex, stories.length - 1)}
      onClose={onClose}
      author={author}
    />,
    document.body,
  );
}

function StoryPlayer({
  stories,
  startIndex,
  onClose,
  author,
}: {
  stories: ViewerStory[];
  startIndex: number;
  onClose: () => void;
  author?: StoryAuthor;
}) {
  const { t } = useI18n();
  const router = useRouter();
  useBackLevel(true, onClose);
  const [{ index: rawIndex, cycle }, setPos] = useState({ index: startIndex, cycle: 0 });
  // Une story retirée raccourcit la liste : rester dans les bornes.
  const index = Math.min(rawIndex, Math.max(0, stories.length - 1));
  const [held, setHeld] = useState(false);
  const [hidden, setHidden] = useState(false);
  const [notice, setNotice] = useState(() => !readNoticeSeen());
  /** Son coupé seulement si le navigateur refuse la lecture sonore automatique. */
  const [muted, setMuted] = useState(false);
  const video = useRef<HTMLVideoElement>(null);
  const root = useRef<HTMLDivElement>(null);
  const gesture = useRef<{ x: number; y: number; at: number; swiped: boolean; timer: number | null } | null>(null);

  const story = stories[index];
  const uri = story?.mediaUrl?.trim() || null;
  const isVideo = Boolean(uri && isVideoUrl(uri));
  // Version 480p / 720p selon la connexion, si le serveur en a une.
  const playUri = usePlayableVideoSrc(isVideo ? uri : null);
  useEffect(() => prefetchVideoSources(stories.map((s) => s.mediaUrl)), [stories]);
  const duration = isVideo ? VIDEO_MS : PHOTO_MS;
  const paused = held || notice || hidden;
  const coarse = typeof window !== "undefined" && window.matchMedia?.("(pointer: coarse)").matches;

  // Boucle : après la dernière on revient à la première, et inversement.
  const go = useCallback(
    (direction: 1 | -1) => {
      setPos((current) => ({
        index: (current.index + direction + stories.length) % stories.length,
        cycle: current.cycle + 1,
      }));
    },
    [stories.length],
  );

  // Page figée derrière (iOS Safari : html + body), focus pour le clavier.
  useEffect(() => {
    const html = document.documentElement;
    const prev = { html: html.style.overflow, body: document.body.style.overflow };
    html.style.overflow = "hidden";
    document.body.style.overflow = "hidden";
    root.current?.focus({ preventScroll: true });
    return () => {
      html.style.overflow = prev.html;
      document.body.style.overflow = prev.body;
    };
  }, []);

  // Clavier : ← → et Échap.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "ArrowRight") go(1);
      else if (event.key === "ArrowLeft") go(-1);
      else if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [go, onClose]);

  // Onglet masqué / app en arrière-plan : pause.
  useEffect(() => {
    const onVisibility = () => setHidden(document.visibilityState === "hidden");
    document.addEventListener("visibilitychange", onVisibility);
    return () => document.removeEventListener("visibilitychange", onVisibility);
  }, []);

  // Vidéo : lecture avec le son ; si le navigateur la refuse (iOS, Chrome sans
  // geste récent), on relance en muet et on propose « Activer le son ».
  useEffect(() => {
    const el = video.current;
    if (!el) return;
    el.muted = muted;
    if (paused) {
      el.pause();
      return;
    }
    const playing = el.play();
    if (!playing) return;
    playing.catch((error: unknown) => {
      if (error instanceof DOMException && error.name === "NotAllowedError" && !el.muted) {
        el.muted = true;
        setMuted(true);
        void el.play().catch(() => undefined);
      }
    });
  }, [paused, muted, index, cycle]);

  function closeNotice() {
    try {
      window.localStorage.setItem(NOTICE_KEY, "1");
    } catch {
      /* stockage indisponible */
    }
    setNotice(false);
  }

  function clearHold() {
    const g = gesture.current;
    if (g?.timer) window.clearTimeout(g.timer);
  }

  function onPointerDown(event: ReactPointerEvent<HTMLDivElement>) {
    if (event.pointerType === "mouse" && event.button !== 0) return;
    clearHold();
    const timer = window.setTimeout(() => setHeld(true), HOLD_MS);
    gesture.current = { x: event.clientX, y: event.clientY, at: Date.now(), swiped: false, timer };
  }

  function onPointerMove(event: ReactPointerEvent<HTMLDivElement>) {
    const g = gesture.current;
    if (!g || g.swiped) return;
    const dx = event.clientX - g.x;
    const dy = event.clientY - g.y;
    if (Math.abs(dx) > 15 || Math.abs(dy) > 30) clearHold();
    if (Math.abs(dx) >= SWIPE_PX && Math.abs(dx) > Math.abs(dy)) {
      g.swiped = true;
      go(dx < 0 ? 1 : -1);
    }
  }

  function onPointerUp(event: ReactPointerEvent<HTMLDivElement>) {
    const g = gesture.current;
    gesture.current = null;
    if (!g) return;
    clearHold();
    if (held) {
      setHeld(false);
      return;
    }
    if (g.swiped || Date.now() - g.at > 600) return;
    const box = event.currentTarget.getBoundingClientRect();
    go(event.clientX - box.left < box.width / 3 ? -1 : 1);
  }

  function onPointerCancel() {
    clearHold();
    gesture.current = null;
    setHeld(false);
  }

  if (!story) return null;

  const { href, external } = resolvePartnerStoryHref(story);
  const hasCta = Boolean(story.productId || story.ctaUrl?.trim());
  const ctaLabel = story.productId
    ? t("discover.storyCtaProduct")
    : external
      ? t("discover.storyCtaLink")
      : t("discover.storyCtaDiscover");

  function runCta() {
    if (!author) trackClick(story.id);
    if (external) {
      window.open(href, "_blank", "noopener,noreferrer");
      return;
    }
    onClose();
    router.push(href);
  }

  return (
    <div
      ref={root}
      role="dialog"
      aria-modal="true"
      aria-label={t("discover.storiesHeading")}
      tabIndex={-1}
      className="fixed inset-0 z-[200] flex h-[100dvh] touch-none select-none flex-col overflow-hidden overscroll-contain bg-black text-white outline-none [-webkit-touch-callout:none]"
    >
      {/* Média */}
      {uri ? (
        isVideo ? (
          <video
            key={`${story.id}:${cycle}`}
            ref={video}
            src={playUri ?? uri}
            playsInline
            preload="auto"
            className="absolute inset-0 size-full object-cover"
            onEnded={() => go(1)}
          />
        ) : (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            key={story.id}
            src={uri}
            alt=""
            draggable={false}
            className="absolute inset-0 size-full object-cover"
          />
        )
      ) : (
        <div className="absolute inset-0 bg-gradient-to-br from-[#0F8A5F] to-[#0B3D2A]" />
      )}
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0 bg-[linear-gradient(to_bottom,rgba(0,0,0,0.55)_0%,transparent_25%,transparent_55%,rgba(0,0,0,0.8)_100%)]"
      />

      {/* Zone de toucher : gauche = précédente, droite = suivante, maintenir = pause. */}
      <div
        className="absolute inset-0"
        aria-hidden
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerCancel}
        onPointerLeave={(event) => {
          if (event.pointerType === "mouse" && gesture.current) onPointerCancel();
        }}
        onContextMenu={(event) => event.preventDefault()}
      />

      {/* En-tête : progression, retour, statut. */}
      <div className="pointer-events-none relative px-3 pt-[max(0.5rem,env(safe-area-inset-top))]">
        <div className="flex gap-1">
          {stories.map((row, i) => (
            <div key={row.id} className="h-[3px] flex-1 overflow-hidden rounded-full bg-white/35">
              {i < index ? (
                <div className="size-full bg-white" />
              ) : i === index ? (
                <div
                  key={`${index}:${cycle}`}
                  className="ss-story-fill size-full bg-white"
                  style={{
                    animationDuration: `${duration}ms`,
                    animationPlayState: paused ? "paused" : "running",
                  }}
                  onAnimationEnd={() => go(1)}
                />
              ) : null}
            </div>
          ))}
        </div>
        <div className="mt-2.5 flex items-center gap-2.5">
          <button
            type="button"
            onClick={onClose}
            aria-label={t("discover.storyClose")}
            className="pointer-events-auto -ml-1 grid size-10 place-items-center rounded-full active:bg-white/15"
          >
            <ChevronLeft className="size-6" />
          </button>
          {author ? (
            <span className="grid size-8 shrink-0 place-items-center overflow-hidden rounded-full border-2 border-white bg-[#222] text-sm font-black">
              {author.logoUrl ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={author.logoUrl} alt="" className="size-full object-cover" />
              ) : (
                author.name.trim().slice(0, 1).toUpperCase() || "S"
              )}
            </span>
          ) : (
            <span className="grid size-8 shrink-0 place-items-center rounded-full bg-[#00C853]">
              <Megaphone className="size-4" aria-hidden />
            </span>
          )}
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-extrabold">
              {author ? author.name : t("discover.storiesHeading")}
            </p>
            <p className="truncate text-xs text-white/75">
              {author ? (timeAgo(story.createdAt) ?? "Story") : t("discover.storySponsored")} · {index + 1}/
              {stories.length}
            </p>
          </div>
          {author?.canManage && author.onAdd ? (
            <button
              type="button"
              onClick={author.onAdd}
              aria-label="Ajouter une story"
              className="pointer-events-auto grid size-9 place-items-center rounded-full bg-black/35 active:bg-white/15"
            >
              <Plus className="size-5" />
            </button>
          ) : null}
          {author?.canManage && author.onDelete ? (
            <button
              type="button"
              onClick={() => author.onDelete?.(story.id)}
              aria-label="Retirer cette story"
              className="pointer-events-auto grid size-9 place-items-center rounded-full bg-black/35 active:bg-white/15"
            >
              <Trash2 className="size-[18px]" />
            </button>
          ) : null}
          {isVideo ? (
            <button
              type="button"
              onClick={() => setMuted((value) => !value)}
              aria-label={muted ? t("discover.storySoundOn") : t("discover.storySoundOff")}
              className="pointer-events-auto grid size-10 place-items-center rounded-full bg-black/35 active:bg-white/15"
            >
              {muted ? <VolumeX className="size-5" /> : <Volume2 className="size-5" />}
            </button>
          ) : null}
          <span className="inline-flex items-center gap-1 rounded-full bg-black/40 px-2.5 py-1 text-[11px] font-bold">
            {paused ? <Pause className="size-3" aria-hidden /> : <Play className="size-3" aria-hidden />}
            {paused ? t("discover.storyPaused") : t("discover.storyAuto")}
          </span>
        </div>
      </div>

      {/* Contenu */}
      <div className="pointer-events-none relative mt-auto px-5 pb-[max(1.25rem,calc(env(safe-area-inset-bottom)+0.75rem))]">
        {story.category ? (
          <span className="inline-block rounded-full bg-white/20 px-2.5 py-1 text-[11px] font-bold uppercase tracking-wide">
            {story.category}
          </span>
        ) : null}
        {story.title ? (
          <h2 className="mt-2 line-clamp-3 text-2xl font-black leading-tight text-balance drop-shadow">
            {story.title}
          </h2>
        ) : null}
        {story.body ? (
          <p className="mt-1.5 line-clamp-4 text-sm leading-snug text-white/90">{story.body}</p>
        ) : null}
        {hasCta ? (
          <button
            type="button"
            onClick={runCta}
            className="pointer-events-auto mt-4 inline-flex h-12 w-full items-center justify-center gap-2 rounded-full bg-white text-[15px] font-extrabold text-[#0B2A1E] active:scale-[0.98]"
          >
            {ctaLabel}
            <ArrowRight className="size-[18px]" />
          </button>
        ) : null}
        <p className="mt-3 text-center text-[11px] text-white/60">
          {coarse ? t("discover.storyHelp") : t("discover.storyHelpDesktop")}
        </p>
      </div>

      {notice ? (
        <div className="absolute inset-0 grid place-items-center bg-black/60 p-6">
          <div className="w-full max-w-sm rounded-3xl bg-white p-6 text-center text-[#0B2A1E] shadow-2xl">
            <span className="mx-auto grid size-14 place-items-center rounded-full bg-[#00C853]/12">
              <PlayCircle className="size-8 text-[#0F8A5F]" aria-hidden />
            </span>
            <h3 className="mt-3 text-lg font-black">{t("discover.storyNoticeTitle")}</h3>
            <p className="mt-1.5 text-sm leading-snug text-[#4A5A52]">
              {author
                ? "Les stories défilent toutes seules et en boucle, comme les statuts WhatsApp ou les stories Facebook. Le son des vidéos est activé."
                : t("discover.storyNoticeText")}
            </p>
            <button
              type="button"
              onClick={closeNotice}
              autoFocus
              className={cn(
                "mt-5 h-12 w-full rounded-full bg-[#0F8A5F] text-[15px] font-extrabold text-white",
                "active:scale-[0.98]",
              )}
            >
              {t("discover.storyNoticeOk")}
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
