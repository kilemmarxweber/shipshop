/**
 * Modèles de vidéo produit. Chacun sait faire une vidéo avec une seule photo
 * (plusieurs plans sur la même image) ou avec plusieurs photos.
 * Copie identique côté app : ShipShop/src/montage/templates.ts.
 */

export type ShotMotion =
  | "zoom-in"
  | "zoom-out"
  | "pan-left"
  | "pan-right"
  | "pan-up"
  | "pan-down"
  | "punch"
  | "still";

/** Transition à l'entrée d'un plan. */
export type MontageTransition = "cut" | "fade" | "slide-left" | "slide-up" | "zoom" | "flash";

/** Cadrage d'un plan : centre (0 à 1) et grossissement (1 = image entière). */
export type Focus = { x: number; y: number; zoom: number };

export type TemplateId =
  | "vitrine"
  | "defile"
  | "flash-promo"
  | "nouveaute"
  | "details"
  | "catalogue"
  | "story"
  | "marche";

export type MontageTemplate = {
  id: TemplateId;
  label: string;
  detail: string;
  /** Énergie attendue du son (1 calme, 3 énergique). */
  energy: 1 | 2 | 3;
  /** Temps par plan quand il y a plusieurs photos. */
  beatsPerCut: number;
  /** Temps par plan pour une seule photo (plans sur la même image). */
  singleBeatsPerCut: number;
  motions: readonly ShotMotion[];
  transitions: readonly MontageTransition[];
  /** Plans successifs sur une seule photo. */
  singleShots: readonly Focus[];
  /** Mosaïque d'ouverture (3 photos ou plus). */
  grid?: boolean;
  badge?: string;
  /** Titre : en haut, au centre ou en bas. */
  titleAt: "top" | "center" | "bottom";
  bigPrice?: boolean;
  look?: "warm";
};

const FULL: Focus = { x: 0.5, y: 0.5, zoom: 1 };

/** Plans « détails » : image entière, trois zones, puis entière. */
const DETAIL_SHOTS: readonly Focus[] = [
  FULL,
  { x: 0.38, y: 0.36, zoom: 1.7 },
  { x: 0.5, y: 0.52, zoom: 1.9 },
  { x: 0.62, y: 0.66, zoom: 1.7 },
  { x: 0.5, y: 0.5, zoom: 1.15 },
];

export const MONTAGE_TEMPLATES: readonly MontageTemplate[] = [
  {
    id: "vitrine",
    label: "Vitrine",
    detail: "Zooms lents, fondus",
    energy: 1,
    beatsPerCut: 4,
    singleBeatsPerCut: 4,
    motions: ["zoom-in", "zoom-out"],
    transitions: ["fade"],
    singleShots: [FULL],
    titleAt: "bottom",
  },
  {
    id: "defile",
    label: "Défilé",
    detail: "Glissements en rythme",
    energy: 3,
    beatsPerCut: 2,
    singleBeatsPerCut: 2,
    motions: ["zoom-in", "zoom-out"],
    transitions: ["slide-left", "cut"],
    singleShots: [FULL],
    titleAt: "top",
  },
  {
    id: "flash-promo",
    label: "Flash promo",
    detail: "Coupes sur chaque temps",
    energy: 3,
    beatsPerCut: 1,
    singleBeatsPerCut: 1,
    motions: ["punch"],
    transitions: ["flash", "cut"],
    singleShots: [FULL],
    badge: "PROMO",
    titleAt: "top",
    bigPrice: true,
  },
  {
    id: "nouveaute",
    label: "Nouveauté",
    detail: "Badge « Nouveau », fondus",
    energy: 2,
    beatsPerCut: 4,
    singleBeatsPerCut: 4,
    motions: ["zoom-out", "zoom-in"],
    transitions: ["fade"],
    singleShots: [FULL],
    badge: "NOUVEAU",
    titleAt: "bottom",
  },
  {
    id: "details",
    label: "Détails",
    detail: "Plusieurs plans sur chaque photo",
    energy: 2,
    beatsPerCut: 2,
    singleBeatsPerCut: 2,
    motions: ["zoom-in", "still"],
    transitions: ["cut", "fade"],
    singleShots: DETAIL_SHOTS,
    titleAt: "bottom",
  },
  {
    id: "catalogue",
    label: "Catalogue",
    detail: "Mosaïque puis chaque photo",
    energy: 2,
    beatsPerCut: 2,
    singleBeatsPerCut: 2,
    motions: ["zoom-in", "zoom-out"],
    transitions: ["slide-up", "cut"],
    singleShots: [FULL],
    grid: true,
    titleAt: "top",
  },
  {
    id: "story",
    label: "Story",
    detail: "Glissements vers le haut, grand titre",
    energy: 2,
    beatsPerCut: 4,
    singleBeatsPerCut: 4,
    motions: ["zoom-in", "zoom-out"],
    transitions: ["slide-up"],
    singleShots: [FULL],
    titleAt: "center",
  },
  {
    id: "marche",
    label: "Marché",
    detail: "Coupes rapides, ton chaud",
    energy: 3,
    beatsPerCut: 2,
    singleBeatsPerCut: 2,
    motions: ["zoom-in", "zoom-out"],
    transitions: ["cut"],
    singleShots: [FULL],
    titleAt: "bottom",
    look: "warm",
  },
];

export function templateById(id: string | null | undefined): MontageTemplate {
  return MONTAGE_TEMPLATES.find((tpl) => tpl.id === id) ?? MONTAGE_TEMPLATES[0]!;
}

export function isTemplateId(id: unknown): id is TemplateId {
  return typeof id === "string" && MONTAGE_TEMPLATES.some((tpl) => tpl.id === id);
}

const FASHION = ["Mode", "Vêtements", "Chaussures", "Sacs & bijoux"];

/** Modèle proposé d'office selon la catégorie, la promo et le nombre de photos. */
export function defaultTemplateId(input: {
  category?: string | null;
  imageCount: number;
  promoPercent?: number | null;
}): TemplateId {
  if ((input.promoPercent ?? 0) >= 10) return "flash-promo";
  if (input.imageCount === 1) {
    if (input.category === "Aliment") return "marche";
    return FASHION.includes(input.category ?? "") ? "defile" : "details";
  }
  switch (input.category) {
    case "Mode":
    case "Vêtements":
    case "Chaussures":
    case "Sacs & bijoux":
    case "Auto":
      return "defile";
    case "Aliment":
      return "marche";
    case "Gaming":
    case "Sport":
      return "story";
    case "Maison":
      return input.imageCount >= 4 ? "catalogue" : "vitrine";
    case "Beauté":
    case "Parfum":
    case "Savon":
    case "Lotion":
    case "Coiffure":
    case "Santé":
    case "Tech":
    case "Livres":
      return "vitrine";
    default:
      return input.imageCount >= 4 ? "catalogue" : "nouveaute";
  }
}

/** Durée par défaut : courte pour aller vite (15 s pour 1 photo, 30 s sinon). */
export function defaultDurationMs(imageCount: number) {
  return imageCount <= 1 ? 15_000 : 30_000;
}

export const MONTAGE_DURATIONS = [15_000, 30_000, 60_000] as const;
