"use client";

import { useI18n } from "@/components/i18n-provider";
import {
    exceedsRecommendedVideoSize,
    mediaUploadToastMessage,
    uploadCompressedMedia,
} from "@/lib/compress-media";
import { canFilterPhoto, PhotoFilterSheet } from "@/components/photo-filter-sheet";
import { askConfirm } from "@/lib/confirm";
import { iosInlineVideo } from "@/lib/ios-inline-video";
import {
    isVideoUrl,
    looksLikeImageFile,
    looksLikeVideoFile,
    PRODUCT_VIDEO_MAX_SECONDS,
} from "@/lib/media";
import {
    formatRatio,
    probeImageFile,
    probeImageUrl,
    recommendedRatioLabel,
    type ImageProbe,
} from "@/lib/product-image-intel";
import { useAppConfig } from "@/lib/use-app-config";
import { cn } from "@/lib/utils";
import {
    Camera,
    Film,
    ImageIcon,
    Loader2,
    Plus,
    Scan,
    Sparkles,
    Star,
    X,
} from "lucide-react";
import {
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
  type Ref,
} from "react";
import { toast } from "sonner";

const ACCEPT = "image/*,video/*";

function normalizeCameraFile(file: File, kind: "image" | "video") {
  const hasExt = /\.[a-z0-9]{2,5}$/i.test(file.name);
  const type = file.type || (kind === "video" ? "video/mp4" : "image/jpeg");
  if (hasExt && file.type) return file;
  const ext = kind === "video" ? "mp4" : "jpg";
  return new File([file], file.name && hasExt ? file.name : `camera.${ext}`, {
    type,
    lastModified: file.lastModified,
  });
}

/** Ouvre la galerie ou la caméra depuis le studio de publication. */
export type MediaUploaderHandle = {
  pick: () => void;
  photo: () => void;
  video: () => void;
};

type Props = {
  ref?: Ref<MediaUploaderHandle>;
  urls: string[];
  onChange: (urls: string[]) => void;
  max?: number;
  onBusyChange?: (busy: boolean) => void;
  /** Catégorie produit pour recommandations de ratio */
  category?: string;
};

export function MediaUploader({
  ref,
  urls,
  onChange,
  max,
  onBusyChange,
  category = "divers",
}: Props) {
  const { t } = useI18n();
  const cfg = useAppConfig();
  const cap = max ?? cfg.maxImages;
  const inputRef = useRef<HTMLInputElement>(null);
  const cameraPhotoRef = useRef<HTMLInputElement>(null);
  const cameraVideoRef = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);
  const [probes, setProbes] = useState<Record<string, ImageProbe>>({});
  const [active, setActive] = useState<string | null>(null);
  /** Photo ouverte dans les filtres beauté. */
  const [filtering, setFiltering] = useState<string | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const cameraSupported = useMemo(() => {
    if (typeof window === "undefined") return false;
    const media = navigator.mediaDevices?.getUserMedia;
    const mobile =
      /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent) ||
      (navigator.maxTouchPoints ?? 0) > 1;
    return Boolean(media) || mobile;
  }, []);

  useEffect(() => {
    let alive = true;
    void (async () => {
      const next: Record<string, ImageProbe> = { ...probes };
      for (const url of urls) {
        if (isVideoUrl(url) || next[url]) continue;
        try {
          next[url] = await probeImageUrl(url, category);
        } catch {
          /* ignore */
        }
      }
      if (alive) setProbes(next);
    })();
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- urls/category drive re-probe
  }, [urls.join("|"), category]);

  async function removeAt(index: number) {
    if (!(await askConfirm({ title: "Retirer ce média ?", confirmLabel: "Retirer" }))) return;
    onChange(urls.filter((_, i) => i !== index));
  }

  function setPrimary(index: number) {
    if (index <= 0) return;
    const next = [...urls];
    const [item] = next.splice(index, 1);
    next.unshift(item);
    onChange(next);
    toast.success("Photo principale définie");
  }

  async function onFiles(
    files: FileList | null,
    opts?: { cameraKind?: "image" | "video" },
  ) {
    if (!files?.length) return;
    const remaining = cap - urls.length;
    if (remaining <= 0) {
      toast.error(`Maximum ${cap} médias`);
      return;
    }

    const list = Array.from(files)
      .slice(0, remaining)
      .map((file) =>
        opts?.cameraKind
          ? normalizeCameraFile(file, opts.cameraKind)
          : file.name
            ? file
            : normalizeCameraFile(
                file,
                looksLikeVideoFile(file) ? "video" : "image",
              ),
      );
    setUploading(true);
    onBusyChange?.(true);
    setMenuOpen(false);
    toast.message("Analyse + envoi des médias…");
    const next = [...urls];
    let succeededFiles = 0;
    let warnedRecommendedSize = false;

    try {
      for (const file of list) {
        if (!looksLikeImageFile(file) && !looksLikeVideoFile(file)) {
          toast.error(`${file.name || "fichier"} : image ou vidéo uniquement`);
          continue;
        }

        if (looksLikeImageFile(file)) {
          try {
            const probe = await probeImageFile(file, category);
            if (probe.warning) toast.warning(probe.warning);
            else toast.message(probe.tip);
          } catch {
            /* ignore */
          }
        }

        if (!warnedRecommendedSize && exceedsRecommendedVideoSize(file)) {
          warnedRecommendedSize = true;
          toast.warning(
            `Vidéo > 10 Mo : recommandé pour la fluidité. Import autorisé, découpe max ${PRODUCT_VIDEO_MAX_SECONDS}s.`,
          );
        }

        try {
          const uploaded = await uploadCompressedMedia(file, "product");
          succeededFiles += 1;
          if (uploaded.posterUrl && !next.includes(uploaded.posterUrl)) {
            next.push(uploaded.posterUrl);
          }
          if (uploaded.url && !next.includes(uploaded.url)) {
            next.push(uploaded.url);
          }
        } catch (error) {
          toast.error(mediaUploadToastMessage(error, t));
        }
      }
    } finally {
      setUploading(false);
      onBusyChange?.(false);
      if (inputRef.current) inputRef.current.value = "";
      if (cameraPhotoRef.current) cameraPhotoRef.current.value = "";
      if (cameraVideoRef.current) cameraVideoRef.current.value = "";
    }

    if (list.length > 1) {
      toast.message(`${succeededFiles}/${list.length} fichier(s) ajouté(s)`);
    }
    onChange(next);
  }

  function openImport() {
    if (inputRef.current) inputRef.current.value = "";
    inputRef.current?.click();
    setMenuOpen(false);
  }

  function openCameraPhoto() {
    if (cameraPhotoRef.current) cameraPhotoRef.current.value = "";
    cameraPhotoRef.current?.click();
    setMenuOpen(false);
  }

  function openCameraVideo() {
    if (cameraVideoRef.current) cameraVideoRef.current.value = "";
    cameraVideoRef.current?.click();
    setMenuOpen(false);
  }

  useImperativeHandle(ref, () => ({
    pick: openImport,
    photo: openCameraPhoto,
    video: openCameraVideo,
  }));

  const activeProbe = active ? probes[active] : null;

  return (
    <div className="relative space-y-2">
      <div className="flex items-start gap-2 rounded-xl border border-trust/30 bg-trust/10 px-3 py-2.5 text-[12px] leading-snug text-foreground">
        <Scan className="mt-0.5 size-4 shrink-0 text-trust" />
        <p>
          Fiche produit en <strong>contain</strong> — ta photo n’est jamais
          forcée ni coupée. Conseil ratio&nbsp;: ~
          {recommendedRatioLabel(category)}. Recadrage optionnel côté mobile ;
          ici l’app s’adapte à l’image.
        </p>
      </div>

      {uploading ? (
        <div
          role="status"
          className="flex items-center gap-3 rounded-xl border border-trust/40 bg-trust/10 px-3 py-2.5 text-sm font-semibold text-foreground"
        >
          <Loader2 className="size-4 shrink-0 animate-spin text-trust" />
          <span>Envoi du média — patiente, ne clique pas encore.</span>
        </div>
      ) : null}
      <input
        ref={inputRef}
        type="file"
        accept={ACCEPT}
        multiple
        className="sr-only"
        onChange={(e) => onFiles(e.target.files)}
      />
      <input
        ref={cameraPhotoRef}
        type="file"
        accept="image/*"
        capture="environment"
        className="sr-only"
        onChange={(e) => onFiles(e.target.files, { cameraKind: "image" })}
      />
      <input
        ref={cameraVideoRef}
        type="file"
        accept="video/*"
        capture="environment"
        className="sr-only"
        onChange={(e) => onFiles(e.target.files, { cameraKind: "video" })}
      />

      <div className="relative space-y-2">
        <div className="flex gap-2">
          <button
            type="button"
            disabled={uploading || urls.length >= cap}
            onClick={openImport}
            className={cn(
              "flex min-h-11 flex-1 items-center justify-center gap-2 rounded-xl border border-dashed border-border bg-surface-2 text-sm font-semibold transition hover:border-primary/40 hover:bg-muted/40",
              (uploading || urls.length >= cap) && "opacity-50",
            )}
          >
            {uploading ? (
              <Loader2 className="size-4 animate-spin" />
            ) : (
              <Plus className="size-4" />
            )}
            {uploading ? "Chargement…" : "Importer"}
          </button>
          {cameraSupported ? (
            <button
              type="button"
              disabled={uploading || urls.length >= cap}
              onClick={() => setMenuOpen((open) => !open)}
              aria-expanded={menuOpen}
              className={cn(
                "flex min-h-11 items-center justify-center gap-2 rounded-xl border border-dashed border-border bg-surface-2 px-4 text-sm font-semibold transition hover:border-primary/40 hover:bg-muted/40",
                (uploading || urls.length >= cap) && "opacity-50",
              )}
            >
              <Camera className="size-4" />
              Caméra
            </button>
          ) : null}
        </div>
        {menuOpen && cameraSupported ? (
          <div className="absolute inset-x-0 z-20 overflow-hidden rounded-xl border border-border bg-surface-2 shadow-lg">
            <button
              type="button"
              disabled={uploading || urls.length >= cap}
              onClick={openCameraPhoto}
              className="flex min-h-11 w-full items-center gap-2 px-3 text-left text-sm font-semibold hover:bg-muted/40"
            >
              <Camera className="size-4" />
              Prendre une photo
            </button>
            <button
              type="button"
              disabled={uploading || urls.length >= cap}
              onClick={openCameraVideo}
              className="flex min-h-11 w-full items-center gap-2 border-t border-border px-3 text-left text-sm font-semibold hover:bg-muted/40"
            >
              <Film className="size-4" />
              Filmer une vidéo
            </button>
          </div>
        ) : null}
      </div>

      <p className="text-[11px] text-muted-foreground">
        {urls.length}/{cap}
        {urls.length > 0
          ? " — 1re = couverture. Touchez une vignette pour détails · ★ pour principale."
          : " — au moins une image pour publier."}
      </p>

      {urls.length > 0 ? (
        <ul className="grid grid-cols-3 gap-2 pt-1">
          {urls.map((src, index) => {
            const video = isVideoUrl(src);
            const probe = probes[src];
            return (
              <li
                key={`${src}-${index}`}
                className="relative aspect-square overflow-hidden rounded-xl bg-surface-2 ring-1 ring-border"
              >
                <button
                  type="button"
                  className="size-full text-left"
                  onClick={() => setActive(src)}
                >
                  {video ? (
                    <div className="relative size-full bg-black">
                      <video
                        src={src}
                        className="pointer-events-none size-full object-cover"
                        muted
                        {...iosInlineVideo}
                        preload="metadata"
                      />
                      <Film className="pointer-events-none absolute bottom-1.5 left-1.5 size-4 text-white drop-shadow" />
                    </div>
                  ) : (
                    <div className="size-full">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={src}
                        alt=""
                        loading="lazy"
                        decoding="async"
                        className="size-full object-cover"
                      />
                      <ImageIcon className="sr-only" />
                    </div>
                  )}
                </button>
                {index === 0 ? (
                  <span className="pointer-events-none absolute bottom-1.5 left-1.5 rounded-md bg-emerald-500/90 px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wide text-[#04281c]">
                    Couverture
                  </span>
                ) : (
                  <button
                    type="button"
                    disabled={uploading}
                    onClick={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      setPrimary(index);
                    }}
                    className="absolute bottom-1.5 left-1.5 z-20 grid size-7 place-items-center rounded-full bg-black/75 text-amber-300"
                    aria-label="Définir comme principale"
                  >
                    <Star className="size-3.5" />
                  </button>
                )}
                {probe && !video ? (
                  <span className="pointer-events-none absolute bottom-1.5 right-1.5 rounded-md bg-black/70 px-1.5 py-0.5 text-[9px] font-bold text-white">
                    {formatRatio(probe.ratio)}
                  </span>
                ) : null}
                {probe?.warning ? (
                  <span className="pointer-events-none absolute top-1.5 left-1.5 rounded-full bg-amber-400 px-1.5 text-[9px] font-bold text-black">
                    !
                  </span>
                ) : null}
                <button
                  type="button"
                  disabled={uploading}
                  onClick={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    removeAt(index);
                  }}
                  className="absolute top-0 right-0 z-20 grid size-11 place-items-center text-white disabled:opacity-40"
                  aria-label={`Retirer le média ${index + 1}`}
                >
                  <span className="grid size-8 place-items-center rounded-full bg-black/80 shadow-md ring-1 ring-white/25 transition hover:bg-destructive">
                    <X className="size-3.5" strokeWidth={2.5} />
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      ) : null}

      {active && activeProbe ? (
        <div className="space-y-2 rounded-xl border border-border bg-surface-2 p-3">
          <div className="flex items-start justify-between gap-2">
            <div>
              <p className="text-sm font-bold">Aperçu · contain</p>
              <p className="text-[11px] text-muted-foreground">
                {activeProbe.width}×{activeProbe.height} ·{" "}
                {formatRatio(activeProbe.ratio)}
              </p>
            </div>
            <button
              type="button"
              className="text-xs font-semibold text-muted-foreground"
              onClick={() => setActive(null)}
            >
              Fermer
            </button>
          </div>
          {activeProbe.warning ? (
            <p className="rounded-lg bg-amber-500/15 px-2 py-1.5 text-[11px] text-amber-200">
              {activeProbe.warning}
            </p>
          ) : null}
          <p className="text-[11px] text-muted-foreground">{activeProbe.tip}</p>
          {canFilterPhoto(active) ? (
            <button
              type="button"
              disabled={uploading}
              onClick={() => {
                setFiltering(active);
                setActive(null);
              }}
              className="inline-flex h-9 w-full items-center justify-center gap-1.5 rounded-lg bg-primary/12 text-xs font-bold text-primary disabled:opacity-50"
            >
              <Sparkles className="size-4" />
              Filtres beauté
            </button>
          ) : null}
          <div className="flex h-36 items-center justify-center overflow-hidden rounded-xl bg-black/80">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={active}
              alt=""
              className="max-h-full max-w-full object-contain"
            />
          </div>
        </div>
      ) : null}

      {filtering ? (
        <PhotoFilterSheet
          key={filtering}
          url={filtering}
          onClose={() => setFiltering(null)}
          onApplied={(nextUrl) => {
            const target = filtering;
            onChange(urls.map((item) => (item === target ? nextUrl : item)));
          }}
        />
      ) : null}
    </div>
  );
}
