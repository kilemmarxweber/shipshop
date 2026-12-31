"use client";

import { useBackLevel } from "@/components/back-nav-context";
import {
  LIVE_QUALITY_PROFILES,
  maybeOnMobileData,
  profileForChoice,
  uploadGbPerHour,
  type LiveCaptureSettings,
  type LiveQualityChoice,
  type LiveQualityProfileId,
  type LiveSoundMode,
} from "@/lib/growth/live-quality";
import { cn } from "@/lib/utils";
import { Check, Leaf, Mic, Music, Sparkles, Tv, Video, X, type LucideIcon } from "lucide-react";

const perHour = (id: LiveQualityProfileId) =>
  `Jusqu’à ${uploadGbPerHour(id).toLocaleString("fr-FR", { maximumFractionDigits: 1 })} Go par heure`;

const QUALITIES: { id: LiveQualityProfileId; title: string; sub: string; icon: LucideIcon }[] = [
  { id: "high", title: "Full HD", sub: perHour("high"), icon: Tv },
  { id: "standard", title: "HD", sub: perHour("standard"), icon: Video },
  { id: "economy", title: "Économie", sub: perHour("economy"), icon: Leaf },
];

const SOUNDS: { id: LiveSoundMode; title: string; sub: string; icon: LucideIcon }[] = [
  { id: "voice", title: "Voix", sub: "Retire l’écho et les bruits de fond", icon: Mic },
  {
    id: "concert",
    title: "Concert",
    sub: "Garde la musique telle quelle. Mets un casque si un invité monte.",
    icon: Music,
  },
];

/** Qualité de l'image et son du live (diffuseur). */
export function LiveCameraPicker({
  open,
  busy,
  settings,
  filmed,
  onChoice,
  onSound,
  onClose,
}: {
  open: boolean;
  busy: boolean;
  settings: LiveCaptureSettings;
  /** Taille réellement filmée, null caméra coupée. */
  filmed: { width: number; height: number } | null;
  onChoice: (choice: LiveQualityChoice) => void;
  onSound: (sound: LiveSoundMode) => void;
  onClose: () => void;
}) {
  useBackLevel(open, onClose, { busy });
  if (!open) return null;
  return (
    <>
      <button
        type="button"
        aria-label="Fermer"
        className="absolute inset-0 z-[40] bg-black/55"
        onClick={onClose}
      />
      <div
        role="dialog"
        aria-label="Caméra et son"
        data-no-like
        className="absolute inset-x-3 bottom-[max(1rem,env(safe-area-inset-bottom))] z-[41] max-h-[80%] overflow-y-auto rounded-3xl border border-white/15 bg-[#121218]/96 p-4 shadow-2xl backdrop-blur-xl sm:left-auto sm:w-96"
        onPointerUp={(event) => event.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3">
          <div>
            <p className="text-base font-extrabold text-white">Caméra et son</p>
            <p className="text-[13px] font-semibold text-white/65">
              {filmed
                ? `Ta caméra filme en ${filmed.width}×${filmed.height}`
                : "Caméra coupée"}
            </p>
          </div>
          <button
            type="button"
            aria-label="Fermer la fenêtre"
            onClick={onClose}
            className="-mt-1.5 -mr-1.5 grid size-11 shrink-0 place-items-center rounded-full text-white/80 hover:text-white"
          >
            <X className="size-5" />
          </button>
        </div>
        <Group label="Qualité de l’image">
          <Choice
            icon={Sparkles}
            title="Automatique"
            sub={`Ici : ${LIVE_QUALITY_PROFILES[profileForChoice("auto", maybeOnMobileData())].label}`}
            on={settings.choice === "auto"}
            disabled={busy}
            onPick={() => onChoice("auto")}
          />
          {QUALITIES.map((row) => (
            <Choice
              key={row.id}
              {...row}
              on={settings.choice === row.id}
              disabled={busy}
              onPick={() => onChoice(row.id)}
            />
          ))}
        </Group>
        <Group label="Son">
          {SOUNDS.map((row) => (
            <Choice
              key={row.id}
              {...row}
              on={settings.sound === row.id}
              disabled={busy}
              onPick={() => onSound(row.id)}
            />
          ))}
        </Group>
      </div>
    </>
  );
}

function Group({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div role="radiogroup" aria-label={label} className="mt-4 space-y-2">
      <p className="text-sm font-extrabold text-white">{label}</p>
      {children}
    </div>
  );
}

function Choice({
  icon: Icon,
  title,
  sub,
  on,
  disabled,
  onPick,
}: {
  icon: LucideIcon;
  title: string;
  sub: string;
  on: boolean;
  disabled: boolean;
  onPick: () => void;
}) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={on}
      disabled={disabled}
      onClick={onPick}
      className={cn(
        "flex min-h-14 w-full cursor-pointer items-center gap-3 rounded-2xl border px-3.5 py-2 text-left text-white transition-colors disabled:cursor-default disabled:opacity-60",
        on ? "border-[#00D68F]/55 bg-[#00D68F]/12" : "border-white/8 bg-white/5 hover:bg-white/10",
      )}
    >
      <Icon className={cn("size-5 shrink-0", on && "text-[#7dffb3]")} />
      <span className="min-w-0 flex-1">
        <span className="block text-[15px] font-extrabold">{title}</span>
        <span className="block text-xs font-semibold text-white/65">{sub}</span>
      </span>
      {on ? <Check className="size-5 shrink-0 text-[#00D68F]" /> : null}
    </button>
  );
}
