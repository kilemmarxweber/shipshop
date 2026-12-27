"use client";

/**
 * Vidéo longue de l'article, côté boutique (comme dans l'app) : ajouter,
 * suivre l'envoi et la préparation, reprendre un envoi coupé, retirer.
 * Cachée tant que le serveur n'a pas activé les vidéos longues.
 */
import { LoaderCircle, Trash2, Video, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { formatLongDuration } from "@/components/video/long-video-player";
import { askConfirm } from "@/lib/confirm";
import { cn } from "@/lib/utils";
import {
  LONG_VIDEO_MAX_BYTES,
  LONG_VIDEO_MAX_SECONDS,
  deleteLongVideo,
  fetchProductLongVideo,
  readDurationSeconds,
  uploadLongVideo,
  type ProductLongVideo,
  type UploadProgress,
} from "@/lib/video-upload";

function percent(sent: number, total: number) {
  return total > 0 ? Math.min(100, Math.floor((sent / total) * 100)) : 0;
}

function Bar({ value }: { value: number }) {
  return (
    <div
      role="progressbar"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={value}
      className="h-1.5 overflow-hidden rounded-full bg-surface-2"
    >
      <div className="h-full rounded-full bg-trust" style={{ width: `${Math.max(3, value)}%` }} />
    </div>
  );
}

function Action({
  children,
  onClick,
  tone = "soft",
  disabled,
}: {
  children: ReactNode;
  onClick: () => void;
  tone?: "soft" | "solid" | "danger";
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className={cn(
        "flex min-h-11 flex-1 items-center justify-center gap-2 rounded-xl px-3 py-2 text-sm font-bold disabled:opacity-50",
        tone === "solid" && "bg-trust text-trust-foreground",
        tone === "soft" && "bg-surface-2 text-foreground",
        tone === "danger" && "bg-surface-2 text-destructive",
      )}
    >
      {children}
    </button>
  );
}

export function LongVideoCard({ productId }: { productId: string }) {
  const [data, setData] = useState<ProductLongVideo | null>(null);
  const [sending, setSending] = useState<UploadProgress | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [removing, setRemoving] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const cancel = useRef<{ cancelled: boolean; leaving?: boolean }>({ cancelled: false });

  const refresh = useCallback(
    () =>
      fetchProductLongVideo(productId)
        .then(setData)
        .catch(() => undefined),
    [productId],
  );

  useEffect(() => {
    const first = setTimeout(() => void refresh(), 0);
    return () => clearTimeout(first);
  }, [refresh]);

  const status = data?.video?.status;
  useEffect(() => {
    if (sending || (status !== "QUEUED" && status !== "RUNNING")) return;
    const timer = setInterval(() => void refresh(), 3000);
    return () => clearInterval(timer);
  }, [status, sending, refresh]);

  // Quitter la page arrête l'envoi (il reprendra au prochain choix du fichier).
  useEffect(
    () => () => {
      cancel.current.leaving = true;
      cancel.current.cancelled = true;
    },
    [],
  );

  // Fermer l'onglet pendant un envoi : le navigateur demande confirmation.
  const busy = Boolean(sending);
  useEffect(() => {
    if (!busy) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [busy]);

  if (!data?.enabled || !data.canManage) return null;
  const video = data.video;

  const start = async (file: File) => {
    setMessage(null);
    if (file.size > LONG_VIDEO_MAX_BYTES) {
      setMessage("Vidéo trop lourde (1 Go maximum).");
      return;
    }
    const seconds = await readDurationSeconds(file);
    if (seconds !== null && seconds > LONG_VIDEO_MAX_SECONDS + 2) {
      setMessage("Vidéo trop longue (10 min maximum).");
      return;
    }
    cancel.current = { cancelled: false };
    setSending({ sentBytes: 0, totalBytes: file.size });
    try {
      await uploadLongVideo({ productId, file, onProgress: setSending, signal: cancel.current });
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Envoi impossible. Réessaie.");
    } finally {
      await refresh();
      setSending(null);
    }
  };

  const remove = async (id: string, title: string, confirmLabel: string) => {
    if (!(await askConfirm({ title, confirmLabel }))) return;
    setRemoving(true);
    try {
      await deleteLongVideo(id);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Retrait impossible.");
    } finally {
      await refresh();
      setRemoving(false);
    }
  };

  const pick = () => input.current?.click();

  let body: ReactNode;
  if (sending) {
    const p = percent(sending.sentBytes, sending.totalBytes);
    body = (
      <>
        <p className="text-sm font-bold">Envoi de la vidéo… {p} %</p>
        <Bar value={p} />
        <p className="text-sm text-muted-foreground">
          Reste sur cette page. Si le réseau coupe, l’envoi reprend tout seul.
        </p>
        <div className="flex gap-2">
          <Action
            onClick={() =>
              void askConfirm({ title: "Annuler l’envoi de la vidéo ?", confirmLabel: "Annuler l’envoi" }).then(
                (sure) => {
                  if (sure) cancel.current.cancelled = true;
                },
              )
            }
          >
            <X className="size-4" aria-hidden />
            Annuler
          </Action>
        </div>
      </>
    );
  } else if (video?.status === "UPLOADING") {
    const p = percent(video.receivedBytes, video.uploadBytes ?? 0);
    body = (
      <>
        <p className="text-sm font-bold">Envoi interrompu à {p} %.</p>
        <Bar value={p} />
        <p className="text-sm text-muted-foreground">
          Choisis le même fichier : l’envoi reprend où il s’est arrêté.
        </p>
        <div className="flex gap-2">
          <Action tone="solid" onClick={pick}>
            <Video className="size-4" aria-hidden />
            Reprendre
          </Action>
          <Action
            tone="danger"
            disabled={removing}
            onClick={() => void remove(video.id, "Annuler l’envoi de la vidéo ?", "Annuler l’envoi")}
          >
            <X className="size-4" aria-hidden />
            Annuler
          </Action>
        </div>
      </>
    );
  } else if (video?.status === "QUEUED" || video?.status === "RUNNING") {
    body = (
      <>
        <p className="flex items-center gap-2 text-sm font-bold">
          <LoaderCircle className="size-4 animate-spin text-trust" aria-hidden />
          Préparation de la vidéo… {video.progress} %
        </p>
        <Bar value={video.progress} />
        <p className="text-sm text-muted-foreground">
          Elle apparaîtra sur la page de l’article dès qu’elle sera prête.
        </p>
      </>
    );
  } else if (video?.status === "DONE") {
    body = (
      <>
        <div className="flex items-center gap-3">
          {video.posterUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={video.posterUrl} alt="" className="size-16 rounded-xl object-cover" />
          ) : null}
          <div>
            <p className="text-sm font-bold">Vidéo prête</p>
            <p className="text-sm text-muted-foreground">{formatLongDuration(video.durationMs)}</p>
          </div>
        </div>
        <div className="flex gap-2">
          <Action tone="danger" disabled={removing} onClick={() => void remove(video.id, "Retirer la vidéo ?", "Retirer")}>
            <Trash2 className="size-4" aria-hidden />
            Retirer
          </Action>
        </div>
      </>
    );
  } else {
    body = (
      <>
        {video?.status === "FAILED" && video.error ? (
          <p className="text-sm font-semibold text-destructive">{video.error}</p>
        ) : (
          <p className="text-sm text-muted-foreground">
            Montre ton article en détail : jusqu’à 10 min.
          </p>
        )}
        <div className="flex gap-2">
          <Action tone="solid" onClick={pick}>
            <Video className="size-4" aria-hidden />
            {video?.status === "FAILED" ? "Choisir une autre vidéo" : "Ajouter une vidéo"}
          </Action>
        </div>
      </>
    );
  }

  return (
    <section
      aria-label="Vidéo longue"
      className="space-y-3 rounded-2xl border border-border bg-surface p-4"
    >
      <h2 className="text-sm font-black">Vidéo longue</h2>
      {body}
      {message ? (
        <p role="alert" className="text-sm font-semibold text-destructive">
          {message}
        </p>
      ) : null}
      <input
        ref={input}
        type="file"
        accept="video/mp4,video/quicktime,video/webm,.mp4,.mov,.webm,.m4v"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = "";
          if (file) void start(file);
        }}
      />
    </section>
  );
}
