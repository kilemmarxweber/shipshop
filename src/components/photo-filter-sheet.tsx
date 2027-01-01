"use client";

import { useBackLevel } from "@/components/back-nav-context";
import { Loader2, X } from "lucide-react";
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { toast } from "sonner";

import { fetchJson } from "@/lib/fetch-json";
import { isVideoUrl } from "@/lib/media";
import { cn } from "@/lib/utils";

/**
 * Filtres beauté appliqués au contenu réel de la photo (rendu serveur) :
 * peau lissée, teint doré / lumineux / rosé, éclat, glamour… Les vignettes et
 * l'aperçu sont la vraie photo filtrée. Port de `PhotoFilterSheet` mobile.
 */
const FILTERS = [
  { id: "original", label: "Original", hint: "Sans retouche" },
  { id: "peau-douce", label: "Peau douce", hint: "Peau lissée, teint unifié" },
  { id: "eclat", label: "Éclat", hint: "Lumière douce et radieuse" },
  { id: "teint-dore", label: "Teint doré", hint: "Peau chaude, reflets dorés" },
  { id: "lumineux", label: "Teint lumineux", hint: "Ombres relevées, peau éclatante" },
  { id: "glamour", label: "Glamour", hint: "Maquillage soirée, regard intense" },
  { id: "velours", label: "Velours", hint: "Fini mat, élégant et doux" },
  { id: "rose", label: "Rosé", hint: "Joues rosées, teint frais" },
  { id: "studio", label: "Studio net", hint: "Produit net et lumineux" },
  { id: "chic", label: "N&B chic", hint: "Noir et blanc élégant" },
  { id: "urbain", label: "Urbain", hint: "Teinte froide et mauve, style ville" },
  { id: "vivid", label: "Vivid", hint: "Couleurs vives et contrastées" },
  { id: "cinema", label: "Cinéma", hint: "Chaud et profond, bords assombris" },
  { id: "doux", label: "Doux", hint: "Clair et tendre, ombres relevées" },
  { id: "noir", label: "Noir", hint: "Noir et blanc sombre et marqué" },
] as const;

type FilterId = (typeof FILTERS)[number]["id"];
type Intensity = "leger" | "normal" | "fort";

const INTENSITIES: { id: Intensity; label: string }[] = [
  { id: "leger", label: "Léger" },
  { id: "normal", label: "Normal" },
  { id: "fort", label: "Fort" },
];

/** Photo déjà envoyée sur Kuetu Shop (le serveur ne filtre que celles-là). */
export function canFilterPhoto(url: string | null | undefined) {
  if (!url || isVideoUrl(url)) return false;
  return !/^(blob|data|file):/i.test(url.trim());
}

function previewUri(url: string, filter: FilterId, intensity: Intensity, w: number) {
  if (filter === "original") return url;
  return `/api/media/filter?url=${encodeURIComponent(url)}&filter=${filter}&intensity=${intensity}&w=${w}`;
}

export function PhotoFilterSheet({
  url,
  onClose,
  onApplied,
}: {
  /** null = fermé. Monter avec `key` = url. */
  url: string | null;
  onClose: () => void;
  /** Nouvelle photo filtrée (remplace l'originale). */
  onApplied: (nextUrl: string) => void;
}) {
  const [filter, setFilter] = useState<FilterId>("original");
  const [intensity, setIntensity] = useState<Intensity>("normal");
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [showOriginal, setShowOriginal] = useState(false);
  useBackLevel(url !== null, onClose, { busy });

  useEffect(() => {
    if (!url) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = prev;
      window.removeEventListener("keydown", onKey);
    };
  }, [url, onClose]);

  if (!url || typeof document === "undefined") return null;
  const ready = canFilterPhoto(url);
  const shown = showOriginal ? "original" : filter;
  const bigUri = previewUri(url, shown, intensity, 720);
  const hint = FILTERS.find((item) => item.id === filter)?.hint ?? "";

  async function apply() {
    if (!url || filter === "original") {
      onClose();
      return;
    }
    setBusy(true);
    try {
      const { res, data } = await fetchJson<{ url?: string; error?: string }>(
        "/api/media/filter",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ url, filter, intensity }),
        },
      );
      if (!res.ok || !data?.url) {
        throw new Error(data?.error ?? "Photo filtrée non reçue");
      }
      onApplied(data.url);
      toast.success("Filtre appliqué");
      onClose();
    } catch (cause) {
      toast.error(cause instanceof Error ? cause.message : "Filtre impossible");
    } finally {
      setBusy(false);
    }
  }

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Filtres beauté"
      className="fixed inset-0 z-[200] flex h-[100dvh] flex-col bg-[#07070B] text-white"
    >
      <div className="flex items-center justify-between px-3.5 pt-[max(0.5rem,env(safe-area-inset-top))] pb-2.5">
        <button
          type="button"
          onClick={onClose}
          aria-label="Annuler"
          className="grid size-10 place-items-center rounded-full active:bg-white/10"
        >
          <X className="size-6" />
        </button>
        <p className="text-[17px] font-extrabold">Filtres beauté</p>
        <button
          type="button"
          onClick={() => void apply()}
          disabled={busy || !ready}
          className="inline-flex h-9 min-w-24 items-center justify-center rounded-full bg-[#FF7A1A] px-4 text-sm font-extrabold disabled:opacity-45"
        >
          {busy ? <Loader2 className="size-4 animate-spin" /> : "Appliquer"}
        </button>
      </div>

      <button
        type="button"
        aria-label="Maintenir pour voir l'original"
        className="relative min-h-0 flex-1 touch-none select-none"
        onPointerDown={() => setShowOriginal(true)}
        onPointerUp={() => setShowOriginal(false)}
        onPointerLeave={() => setShowOriginal(false)}
        onPointerCancel={() => setShowOriginal(false)}
        onContextMenu={(event) => event.preventDefault()}
      >
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          key={bigUri}
          src={bigUri}
          alt=""
          draggable={false}
          className="absolute inset-0 size-full object-contain"
          onLoad={() => setLoading(false)}
          onError={() => setLoading(false)}
          ref={(el) => {
            if (el && !el.complete) setLoading(true);
          }}
        />
        {loading ? (
          <span className="pointer-events-none absolute inset-0 grid place-items-center">
            <Loader2 className="size-7 animate-spin" />
          </span>
        ) : null}
        {filter !== "original" ? (
          <span className="pointer-events-none absolute bottom-3 left-1/2 -translate-x-1/2 rounded-full bg-black/60 px-3 py-1 text-xs font-bold">
            {showOriginal ? "Original" : "Maintenir : avant / après"}
          </span>
        ) : null}
      </button>

      <div className="pb-[max(0.75rem,env(safe-area-inset-bottom))]">
        {ready ? (
          <>
            <p className="mt-2.5 text-center text-[13px] font-semibold text-white/75">{hint}</p>
            <div className="mt-2.5 flex justify-center gap-2">
              {INTENSITIES.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setIntensity(item.id)}
                  disabled={filter === "original"}
                  className={cn(
                    "h-8 rounded-full border px-3.5 text-xs font-bold disabled:opacity-40",
                    item.id === intensity
                      ? "border-[#FF7A1A] bg-[#FF7A1A] text-white"
                      : "border-white/20 text-white/80",
                  )}
                >
                  {item.label}
                </button>
              ))}
            </div>
            <div className="mt-3 flex gap-2.5 overflow-x-auto px-3.5 pb-1 [scrollbar-width:none]">
              {FILTERS.map((item) => {
                const active = item.id === filter;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setFilter(item.id)}
                    aria-label={`Filtre ${item.label}`}
                    aria-pressed={active}
                    className="w-[68px] shrink-0"
                  >
                    <span
                      className={cn(
                        "relative block h-[86px] w-[68px] overflow-hidden rounded-xl bg-white/10 ring-2",
                        active ? "ring-[#FF7A1A]" : "ring-transparent",
                      )}
                    >
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={previewUri(url, item.id, "normal", 160)}
                        alt=""
                        loading="lazy"
                        className="size-full object-cover"
                      />
                    </span>
                    <span
                      className={cn(
                        "mt-1 block truncate text-center text-[11px] font-semibold",
                        active ? "text-[#FF7A1A]" : "text-white/75",
                      )}
                    >
                      {item.label}
                    </span>
                  </button>
                );
              })}
            </div>
          </>
        ) : (
          <p className="px-4 py-4 text-center text-sm text-white/70">
            Photo en cours d’envoi — réessaie dans un instant.
          </p>
        )}
      </div>
    </div>,
    document.body,
  );
}
