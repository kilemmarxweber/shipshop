/**
 * Habillage d'un challenge selon sa catégorie : couleurs, icône, libellé.
 * Un challenge lié à un événement prend l'habillage « Événement ».
 * Port de `src/challenge-theme.ts` mobile.
 */
import {
  Baby,
  Cpu,
  Dumbbell,
  Flower2,
  Home,
  Music,
  Shirt,
  Ticket,
  Trophy,
  UtensilsCrossed,
  type LucideIcon,
} from "lucide-react";

export type ChallengeTheme = {
  key: string;
  label: string;
  icon: LucideIcon;
  /** Dégradé de la carte (début → fin). */
  gradient: [string, string];
  /** Couleur vive (bouton, puce). */
  accent: string;
  /** Texte sur l'accent. */
  onAccent: string;
};

const THEMES = {
  mode: { key: "mode", label: "Mode", icon: Shirt, gradient: ["#3B0A2A", "#8E1B5A"], accent: "#FF4FA3", onAccent: "#fff" },
  beaute: { key: "beaute", label: "Beauté", icon: Flower2, gradient: ["#3A0F24", "#B24A72"], accent: "#FF8DB8", onAccent: "#2A0716" },
  maison: { key: "maison", label: "Maison", icon: Home, gradient: ["#10302A", "#1F6B5A"], accent: "#3DDC97", onAccent: "#062018" },
  tech: { key: "tech", label: "Tech", icon: Cpu, gradient: ["#0B1640", "#1E4FD8"], accent: "#4FC3FF", onAccent: "#04122B" },
  alimentation: { key: "alimentation", label: "Saveurs", icon: UtensilsCrossed, gradient: ["#3A1A05", "#B45309"], accent: "#FFB020", onAccent: "#2A1300" },
  sport: { key: "sport", label: "Sport", icon: Dumbbell, gradient: ["#062A12", "#15803D"], accent: "#A3E635", onAccent: "#132800" },
  enfants: { key: "enfants", label: "Enfants", icon: Baby, gradient: ["#2B1B4A", "#7C3AED"], accent: "#FFD84D", onAccent: "#2A1E00" },
  musique: { key: "musique", label: "Musique", icon: Music, gradient: ["#1A0B3B", "#6D28D9"], accent: "#C084FC", onAccent: "#1A0533" },
  event: { key: "event", label: "Événement", icon: Ticket, gradient: ["#2A0F00", "#C2410C"], accent: "#FF7A00", onAccent: "#fff" },
  default: { key: "default", label: "Challenge", icon: Trophy, gradient: ["#1B1B26", "#3A3A52"], accent: "#FF7A00", onAccent: "#fff" },
} satisfies Record<string, ChallengeTheme>;

function normalize(category: string | null | undefined) {
  return (category ?? "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .trim();
}

export function challengeTheme(
  category: string | null | undefined,
  hasEvent = false,
): ChallengeTheme {
  const key = normalize(category);
  if (/mode|vetement|habit|chaussure|sac|wax/.test(key)) return THEMES.mode;
  if (/beaut|cosmet|maquill|parfum|savon|lotion|soin/.test(key)) return THEMES.beaute;
  if (/maison|deco|meuble|cuisine/.test(key)) return THEMES.maison;
  if (/tech|phone|telephon|electro|informat/.test(key)) return THEMES.tech;
  if (/aliment|food|nourrit|boisson|resto/.test(key)) return THEMES.alimentation;
  if (/sport|fitness/.test(key)) return THEMES.sport;
  if (/enfant|bebe|jouet|kids/.test(key)) return THEMES.enfants;
  if (/musi|concert|rumba|danse/.test(key)) return THEMES.musique;
  if (hasEvent || /event|evenement|spectacle|fete/.test(key)) {
    return THEMES.event;
  }
  return THEMES.default;
}

/** « 2 j restants », « 5 h restantes », « Dernière heure ». */
export function timeLeftLabel(endsAt: string | null | undefined, now = Date.now()) {
  if (!endsAt) return null;
  const ms = new Date(endsAt).getTime() - now;
  if (!Number.isFinite(ms) || ms <= 0) return null;
  const hours = Math.floor(ms / 3_600_000);
  if (hours >= 48) return `${Math.floor(hours / 24)} j restants`;
  if (hours >= 1) return `${hours} h restante${hours > 1 ? "s" : ""}`;
  return "Dernière heure";
}

/** « sam. 26 déc. · 19:00 » (heure de Kinshasa). */
export function eventDateLabel(startsAt: string | null | undefined) {
  if (!startsAt) return null;
  const date = new Date(startsAt);
  if (Number.isNaN(date.getTime())) return null;
  const day = new Intl.DateTimeFormat("fr-FR", {
    weekday: "short",
    day: "numeric",
    month: "short",
    timeZone: "Africa/Kinshasa",
  }).format(date);
  const time = new Intl.DateTimeFormat("fr-FR", {
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "Africa/Kinshasa",
  }).format(date);
  return `${day} · ${time}`;
}
