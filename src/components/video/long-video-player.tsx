"use client";

/**
 * Vidéo longue d'un article (jusqu'à 10 min) sur le site.
 * - hls.js (chargé seulement ici, au premier appui sur lecture) ; HLS natif
 *   si hls.js ne peut pas tourner (anciens iPhone) ; sinon MP4 480p de secours ;
 * - menu de qualité (Auto + chaque qualité) ; « économie de données » du
 *   navigateur → 480p au plus ;
 * - reprise là où on s'était arrêté, bouton « Réessayer » si le réseau lâche.
 */
import { ChevronDown, Play, RotateCw } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import type Hls from "hls.js";
import { cn } from "@/lib/utils";
import { dataSaverOn } from "@/lib/video-prefs";

export type LongVideo = {
  id: string;
  status: string;
  durationMs: number | null;
  width: number | null;
  height: number | null;
  hlsUrl: string | null;
  fallbackUrl: string | null;
  posterUrl: string | null;
};

type Level = { index: number; label: string };

const posKey = (id: string) => `long-video-pos:${id}`;

function clock(seconds: number) {
  const s = Math.max(0, Math.floor(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

export function formatLongDuration(ms: number | null | undefined) {
  if (!ms || ms <= 0) return "";
  const total = Math.round(ms / 1000);
  const m = Math.floor(total / 60);
  const s = total % 60;
  return m ? `${m} min ${String(s).padStart(2, "0")}` : `${s} s`;
}

function savedPosition(video: LongVideo) {
  try {
    const at = Number(localStorage.getItem(posKey(video.id)) ?? 0);
    const total = (video.durationMs ?? 0) / 1000;
    return at >= 5 && total > 0 && at < total - 5 ? at : 0;
  } catch {
    return 0;
  }
}

function saveData() {
  const conn = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection;
  return Boolean(conn?.saveData) || dataSaverOn();
}

export function LongVideoPlayer({ video }: { video: LongVideo }) {
  const ref = useRef<HTMLVideoElement>(null);
  const hlsRef = useRef<Hls | null>(null);
  const lastSaved = useRef(0);
  const [open, setOpen] = useState(false);
  const [resume, setResume] = useState(0);
  const [failed, setFailed] = useState(false);
  const [levels, setLevels] = useState<Level[]>([]);
  const [level, setLevel] = useState(-1);
  const [menu, setMenu] = useState(false);

  // Lu après le montage : localStorage n'existe pas au rendu serveur.
  useEffect(() => {
    const id = setTimeout(() => setResume(savedPosition(video)), 0);
    return () => clearTimeout(id);
  }, [video]);

  const start = useCallback(async () => {
    const el = ref.current;
    if (!el) return;
    setFailed(false);
    hlsRef.current?.destroy();
    hlsRef.current = null;
    const from = savedPosition(video);
    const play = () => {
      if (from > 0) el.currentTime = from;
      void el.play().catch(() => undefined);
    };
    // hls.js d'abord (menu de qualité) ; HLS natif du navigateur sinon (anciens
    // iPhone) ; MP4 de secours en dernier.
    const HlsClass = video.hlsUrl ? (await import("hls.js")).default : null;
    if (!HlsClass?.isSupported() || !video.hlsUrl) {
      const native = video.hlsUrl && el.canPlayType("application/vnd.apple.mpegurl");
      el.src = native ? (video.hlsUrl as string) : (video.fallbackUrl ?? "");
      el.addEventListener("loadedmetadata", play, { once: true });
      return;
    }
    const hls = new HlsClass({ capLevelToPlayerSize: true, startPosition: from > 0 ? from : -1 });
    hlsRef.current = hls;
    hls.on(HlsClass.Events.MANIFEST_PARSED, (_e, data) => {
      const list = data.levels
        .map((l, index) => ({ index, label: `${Math.min(l.width, l.height)}p`, height: Math.min(l.width, l.height) }))
        .sort((a, b) => a.height - b.height);
      setLevels(list.map(({ index, label }) => ({ index, label })));
      if (saveData()) {
        const cap = list.filter((l) => l.height <= 480).pop();
        if (cap) hls.autoLevelCapping = cap.index;
      }
      void el.play().catch(() => undefined);
    });
    hls.on(HlsClass.Events.ERROR, (_e, data) => {
      if (!data.fatal) return;
      if (data.type === HlsClass.ErrorTypes.MEDIA_ERROR) hls.recoverMediaError();
      else setFailed(true);
    });
    hls.loadSource(video.hlsUrl);
    hls.attachMedia(el);
  }, [video]);

  useEffect(() => () => hlsRef.current?.destroy(), []);

  useEffect(() => {
    if (open) void start();
  }, [open, start]);

  const chooseLevel = (index: number) => {
    setMenu(false);
    setLevel(index);
    const hls = hlsRef.current;
    if (hls) hls.currentLevel = index;
  };

  const ratio =
    video.width && video.height ? Math.max(0.56, Math.min(1.78, video.width / video.height)) : 16 / 9;

  return (
    <section className="rounded-2xl border border-border bg-surface p-4">
      <div className="mb-3 flex items-center gap-2">
        <p className="flex-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
          Vidéo de l’article
        </p>
        <span className="text-xs font-semibold text-muted-foreground">
          {formatLongDuration(video.durationMs)}
        </span>
      </div>
      <div
        className="relative w-full overflow-hidden rounded-xl bg-black"
        style={{ aspectRatio: String(ratio) }}
      >
        {open ? (
          <>
            <video
              ref={ref}
              controls
              playsInline
              preload="metadata"
              poster={video.posterUrl ?? undefined}
              className="absolute inset-0 size-full object-contain"
              onError={() => {
                if (!hlsRef.current) setFailed(true);
              }}
              onTimeUpdate={(e) => {
                const t = e.currentTarget.currentTime;
                if (Math.abs(t - lastSaved.current) < 5) return;
                lastSaved.current = t;
                try {
                  localStorage.setItem(posKey(video.id), String(Math.floor(t)));
                } catch {
                  /* stockage plein ou interdit */
                }
              }}
              onEnded={() => {
                try {
                  localStorage.setItem(posKey(video.id), "0");
                } catch {
                  /* rien */
                }
              }}
            />
            {failed ? (
              <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-black/75 text-white">
                <p className="text-sm font-semibold">La vidéo ne se charge pas.</p>
                <button
                  type="button"
                  onClick={() => void start()}
                  className="flex items-center gap-2 rounded-xl bg-primary px-4 py-2 text-sm font-bold text-primary-foreground"
                >
                  <RotateCw className="size-4" aria-hidden />
                  Réessayer
                </button>
              </div>
            ) : null}
            {levels.length > 1 ? (
              <div className="absolute right-2 top-2 flex flex-col items-end gap-1">
                <button
                  type="button"
                  aria-label="Qualité de la vidéo"
                  aria-expanded={menu}
                  onClick={() => setMenu((m) => !m)}
                  className="flex items-center gap-1 rounded-lg bg-black/65 px-2.5 py-1 text-xs font-bold text-white"
                >
                  {level < 0 ? "Auto" : levels.find((l) => l.index === level)?.label}
                  <ChevronDown className={cn("size-3.5 transition-transform", menu && "rotate-180")} aria-hidden />
                </button>
                {menu ? (
                  <div className="overflow-hidden rounded-lg bg-black/85 py-1 text-xs font-semibold text-white">
                    {[{ index: -1, label: "Auto (selon le réseau)" }, ...levels].map((l) => (
                      <button
                        key={l.index}
                        type="button"
                        onClick={() => chooseLevel(l.index)}
                        className={cn(
                          "block w-full px-3 py-1.5 text-left hover:bg-white/10",
                          l.index === level && "text-emerald-300",
                        )}
                      >
                        {l.label}
                      </button>
                    ))}
                  </div>
                ) : null}
              </div>
            ) : null}
          </>
        ) : (
          <button
            type="button"
            aria-label="Lire la vidéo de l’article"
            onClick={() => setOpen(true)}
            className="group absolute inset-0 flex items-center justify-center"
          >
            {video.posterUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={video.posterUrl} alt="" className="absolute inset-0 size-full object-cover" />
            ) : null}
            <span className="relative flex size-16 items-center justify-center rounded-full bg-emerald-700/90 shadow-lg transition-transform group-hover:scale-105">
              <Play className="ml-1 size-7 fill-white text-white" aria-hidden />
            </span>
            {resume ? (
              <span className="absolute bottom-2 left-2 rounded-lg bg-black/65 px-2.5 py-1 text-xs font-bold text-white">
                Reprendre à {clock(resume)}
              </span>
            ) : null}
          </button>
        )}
      </div>
    </section>
  );
}

/** Bloc de la page article : seulement une vidéo prête et servie (VIDEO_PIPELINE=on). */
export function ProductLongVideoSection({ productId }: { productId: string }) {
  const [video, setVideo] = useState<LongVideo | null>(null);
  useEffect(() => {
    let alive = true;
    fetch(`/api/videos/product/${encodeURIComponent(productId)}`, { credentials: "include" })
      .then((r) => (r.ok ? r.json() : null))
      .then((data: { live?: boolean; video?: LongVideo | null } | null) => {
        if (!alive) return;
        const v = data?.video;
        setVideo(data?.live && v?.status === "DONE" && (v.hlsUrl || v.fallbackUrl) ? v : null);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [productId]);
  return video ? <LongVideoPlayer key={video.id} video={video} /> : null;
}
