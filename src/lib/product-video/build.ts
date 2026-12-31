/**
 * Recette d'une vidéo produit : plans calés sur les temps de la musique,
 * cadrages, transitions et textes. La même recette sert à l'aperçu en
 * direct (app, site) et au rendu MP4 (ffmpeg) : les deux utilisent
 * `shotTransform` pour le même mouvement à l'image près (fonctions marquées
 * « worklet » : l'app les exécute sur le fil d'animation).
 * Copie identique côté app : ShipShop/src/montage/build.ts.
 */
import {
  defaultDurationMs,
  templateById,
  type Focus,
  type MontageTransition,
  type ShotMotion,
  type TemplateId,
} from "./templates";

export const MONTAGE_SPEC_VERSION = 1;
export const END_CARD_MS = 2_500;
const MIN_CUT_MS = 450;
const MIN_DURATION_MS = 6_000;
const MAX_DURATION_MS = 60_000;

export type MontageCut = {
  image: number;
  startMs: number;
  endMs: number;
  motion: ShotMotion;
  focus: Focus;
  /** Transition à l'entrée de ce plan. */
  transition: MontageTransition;
};

export type MontageText = {
  kind: "title" | "price" | "badge" | "cta";
  text: string;
  startMs: number;
  endMs: number;
  position: "top" | "center" | "bottom";
  size: "m" | "l" | "xl";
};

export type MontageSpec = {
  v: typeof MONTAGE_SPEC_VERSION;
  templateId: TemplateId;
  durationMs: number;
  bpm: number;
  beatMs: number;
  imageCount: number;
  grid: { startMs: number; endMs: number; images: number[] } | null;
  cuts: MontageCut[];
  texts: MontageText[];
  endCard: { startMs: number; endMs: number } | null;
  look: "warm" | null;
};

export type MontageInput = {
  templateId?: string | null;
  imageCount: number;
  durationMs?: number | null;
  /** Tempo du son (sinon 100). */
  bpm?: number | null;
  /** Son disponible à partir du point de départ (ms). */
  trackMs?: number | null;
  title?: string | null;
  /** Prix déjà mis en forme : « 25 000 FC ». */
  priceLabel?: string | null;
  promoPercent?: number | null;
  shopName?: string | null;
};

function clamp(v: number, min: number, max: number) {
  "worklet";
  return Math.min(max, Math.max(min, v));
}

function shorten(text: string, max: number) {
  const clean = text.replace(/\s+/g, " ").trim();
  return clean.length > max ? `${clean.slice(0, max - 1).trimEnd()}…` : clean;
}

export function buildMontage(input: MontageInput): MontageSpec {
  const tpl = templateById(input.templateId);
  const n = clamp(Math.round(input.imageCount || 1), 1, 12);
  let durationMs = clamp(input.durationMs ?? defaultDurationMs(n), MIN_DURATION_MS, MAX_DURATION_MS);
  if (input.trackMs && input.trackMs >= MIN_DURATION_MS) {
    durationMs = Math.min(durationMs, input.trackMs);
  }
  durationMs = Math.round(durationMs);
  const bpm = clamp(Math.round(input.bpm ?? 100), 60, 180);
  const beatMs = 60_000 / bpm;
  const floorBeat = (t: number) => Math.floor(t / beatMs) * beatMs;

  // Image de fin (logo, « Disponible sur Kuetu Shop ») sur un temps.
  let contentEnd = durationMs;
  let endCard: MontageSpec["endCard"] = null;
  if (durationMs >= 10_000) {
    const start = Math.round(floorBeat(durationMs - END_CARD_MS));
    endCard = { startMs: start, endMs: durationMs };
    contentEnd = start;
  }

  // Mosaïque d'ouverture (Catalogue, 3 photos ou plus).
  let contentStart = 0;
  let grid: MontageSpec["grid"] = null;
  if (tpl.grid && n >= 3) {
    let beats = 4;
    while (beats * beatMs < 1_800) beats += 2;
    const end = Math.round(Math.min(beats * beatMs, contentEnd / 3));
    grid = { startMs: 0, endMs: end, images: [0, 1, 2, 3].filter((i) => i < n) };
    contentStart = end;
  }

  // Durée d'un plan : temps du modèle, assez long pour être vu, assez court
  // pour montrer chaque photo au moins une fois.
  let cutBeats = n === 1 ? tpl.singleBeatsPerCut : tpl.beatsPerCut;
  while (cutBeats * beatMs < MIN_CUT_MS) cutBeats *= 2;
  const available = contentEnd - contentStart;
  if (n > 1 && cutBeats * beatMs * n > available) {
    cutBeats = Math.max(1, Math.floor(available / n / beatMs));
    while (cutBeats * beatMs < MIN_CUT_MS && cutBeats < 8) cutBeats += 1;
  }
  const cutMs = cutBeats * beatMs;

  const cuts: MontageCut[] = [];
  let t = contentStart;
  for (let i = 0; t < contentEnd - 1; i += 1) {
    let end = t + cutMs;
    // Reste trop court : il rallonge le dernier plan.
    if (contentEnd - end < cutMs * 0.75) end = contentEnd;
    const round = Math.floor(i / n);
    const image = n === 1 ? 0 : i % n;
    const focus =
      n === 1
        ? tpl.singleShots[i % tpl.singleShots.length]!
        : round === 0 || tpl.singleShots.length < 2
          ? { x: 0.5, y: 0.5, zoom: 1 }
          : tpl.singleShots[(round % (tpl.singleShots.length - 1)) + 1]!;
    let transition: MontageTransition =
      i === 0 && !grid ? "cut" : tpl.transitions[Math.max(0, i - 1) % tpl.transitions.length]!;
    // Une seule photo : un glissement la montrerait deux fois côte à côte.
    if (n === 1 && (transition === "slide-left" || transition === "slide-up")) transition = "cut";
    cuts.push({
      image,
      startMs: Math.round(t),
      endMs: Math.round(end),
      motion: tpl.motions[i % tpl.motions.length]!,
      focus,
      transition,
    });
    t = end;
  }

  const texts: MontageText[] = [];
  const holdMs = Math.max(2_500, 4 * beatMs);
  const title = input.title ? shorten(input.title, 42) : "";
  if (title) {
    texts.push({
      kind: "title",
      text: title,
      startMs: 0,
      endMs: Math.round(Math.min(contentEnd, holdMs)),
      position: tpl.titleAt,
      size: tpl.titleAt === "center" ? "xl" : "l",
    });
  }
  if (tpl.badge) {
    const promo = input.promoPercent && input.promoPercent > 0 ? `-${Math.round(input.promoPercent)} %` : null;
    const text = tpl.badge === "PROMO" ? (promo ?? "PROMO") : tpl.badge;
    texts.push({
      kind: "badge",
      text,
      startMs: 0,
      endMs: tpl.badge === "PROMO" ? contentEnd : Math.round(Math.min(contentEnd, holdMs + beatMs)),
      position: "top",
      size: "m",
    });
  }
  const price = input.priceLabel ? shorten(input.priceLabel, 24) : "";
  if (price) {
    const lastStart = cuts.length ? cuts[cuts.length - 1]!.startMs : contentStart;
    const start = Math.min(lastStart, Math.round(Math.max(contentStart, contentEnd - holdMs)));
    texts.push({
      kind: "price",
      text: price,
      startMs: start,
      endMs: endCard ? durationMs : contentEnd,
      position: tpl.bigPrice ? "center" : "bottom",
      size: tpl.bigPrice ? "xl" : "l",
    });
  }
  if (endCard) {
    const shop = input.shopName ? shorten(input.shopName, 28) : "";
    texts.push({
      kind: "cta",
      text: shop ? `${shop} · sur Kuetu Shop` : "Disponible sur Kuetu Shop",
      startMs: endCard.startMs,
      endMs: endCard.endMs,
      position: "bottom",
      size: "m",
    });
  }

  return {
    v: MONTAGE_SPEC_VERSION,
    templateId: tpl.id,
    durationMs,
    bpm,
    beatMs,
    imageCount: n,
    grid,
    cuts,
    texts,
    endCard,
    look: tpl.look ?? null,
  };
}

/** Durée d'une transition (ms) : courte, jamais plus d'un demi-temps. */
export function transitionMs(transition: MontageTransition, beatMs: number) {
  if (transition === "cut") return 0;
  if (transition === "flash") return Math.round(Math.min(180, beatMs * 0.4));
  return Math.round(Math.min(320, beatMs * 0.45));
}

/** Courbe douce (début et fin lents). */
export function ease(t: number) {
  "worklet";
  return (1 - Math.cos(Math.PI * clamp(t, 0, 1))) / 2;
}

/** Grossissement ajouté par un mouvement : léger, la photo garde sa taille. */
export const MOTION_ZOOM = 0.05;

/**
 * Cadrage à l'instant t (0 → 1) d'un plan : grossissement et centre de la
 * vue dans l'image (0 à 1). Aucun mouvement ne glisse sur le côté (les
 * anciens « pan » ne font plus que zoomer). Le centre reste dans l'image.
 */
export function shotTransform(motion: ShotMotion, focus: Focus, t: number) {
  "worklet";
  let grow = 0;
  if (motion === "zoom-in" || motion === "pan-left" || motion === "pan-up") grow = ease(t);
  else if (motion === "zoom-out" || motion === "pan-right" || motion === "pan-down") grow = 1 - ease(t);
  else if (motion === "punch") grow = (1 - Math.min(1, t / 0.25)) ** 2;
  const zoom = focus.zoom * (1 + MOTION_ZOOM * grow);
  const half = 0.5 / zoom;
  return {
    zoom,
    cx: clamp(focus.x, half, 1 - half),
    cy: clamp(focus.y, half, 1 - half),
  };
}

/** Plan affiché à un instant donné (ou null : mosaïque / image de fin). */
export function cutAt(spec: MontageSpec, ms: number) {
  for (let i = 0; i < spec.cuts.length; i += 1) {
    const cut = spec.cuts[i]!;
    if (ms >= cut.startMs && ms < cut.endMs) return { cut, index: i };
  }
  return null;
}

/** Mouvement d'entrée simple (ancien format) par photo, pour les anciennes versions. */
export function legacyMotions(spec: MontageSpec): string[] {
  const map: Partial<Record<ShotMotion, string>> = {
    "zoom-in": "zoom-in",
    "zoom-out": "zoom-out",
    "pan-left": "pan-left",
    "pan-right": "pan-right",
    "pan-up": "pan-up",
    punch: "zoom-in",
    "pan-down": "pan-up",
    still: "zoom-in",
  };
  return Array.from({ length: spec.imageCount }, (_, image) => {
    const cut = spec.cuts.find((row) => row.image === image);
    return `+${map[cut?.motion ?? "zoom-in"] ?? "zoom-in"}`;
  });
}
