/**
 * Annuaire des Business (phase 7) : règles pures, partagées par l'API et les
 * tests. Entrées de la marketplace, filtres, heures d'ouverture.
 */
import { z } from "zod";
import { parseWorkDays, TIME_HHMM, type ShopHoursFields } from "@/lib/shop-hours";

export const SECTORS = ["COMMERCE", "FOOD", "HEALTH", "OTHER"] as const;
export type Sector = (typeof SECTORS)[number];

export type MarketEntryId = "boutiques" | "restaurants" | "supermarches" | "pharmacies" | "boulangeries" | "specialises";

export type MarketEntry = {
  id: MarketEntryId;
  label: string;
  /** Phrase courte sous le nom (cartes d'entrée). */
  hint: string;
  /** Types de Business rangés ici (identifiants de `business_type`). */
  types: readonly string[];
};

/**
 * Entrées de la marketplace, dans l'ordre d'affichage. Un type absent de ces
 * listes (ajouté plus tard par l'équipe) suit son secteur : voir `entryOfType`.
 * Un Business sans type (créé avant les types) est une boutique.
 */
export const MARKET_ENTRIES: readonly MarketEntry[] = [
  {
    id: "boutiques",
    label: "Boutiques",
    hint: "Mode, beauté, high-tech",
    types: ["boutique", "vetements", "chaussures", "cosmetique", "accessoires", "electronique", "hotel", "autre"],
  },
  {
    id: "restaurants",
    label: "Restaurants",
    hint: "Plats, fast-food, cafés",
    types: ["restaurant", "fast-food", "pizzeria", "cafe", "rotisserie", "traiteur", "glacier"],
  },
  {
    id: "supermarches",
    label: "Supermarchés",
    hint: "Courses, épiceries, boissons",
    types: ["supermarche", "hypermarche", "epicerie", "alimentaire", "surgeles", "boissons", "boucherie", "poissonnerie"],
  },
  {
    id: "pharmacies",
    label: "Pharmacies",
    hint: "Parapharmacie et santé",
    types: ["pharmacie", "parapharmacie", "materiel-medical", "orthopedie", "sante-autorisee"],
  },
  {
    id: "boulangeries",
    label: "Boulangeries",
    hint: "Pain, viennoiseries, gâteaux",
    types: ["boulangerie", "patisserie"],
  },
  {
    id: "specialises",
    label: "Magasins spécialisés",
    hint: "Maison, bricolage, livres, sport",
    types: [
      "specialise",
      "meubles",
      "decoration",
      "informatique",
      "electromenager",
      "quincaillerie",
      "materiaux",
      "librairie",
      "papeterie",
      "sport",
      "jouets",
      "automobile",
    ],
  },
];

const ENTRY_OF_TYPE = new Map(MARKET_ENTRIES.flatMap((entry) => entry.types.map((type) => [type, entry.id] as const)));
const ENTRY_OF_SECTOR: Record<Sector, MarketEntryId> = {
  COMMERCE: "boutiques",
  FOOD: "restaurants",
  HEALTH: "pharmacies",
  OTHER: "boutiques",
};

/** Entrée d'un type de Business (sans type : boutique). */
export function entryOfType(type: { id: string; sector: string } | null | undefined): MarketEntryId {
  if (!type) return "boutiques";
  return ENTRY_OF_TYPE.get(type.id) ?? ENTRY_OF_SECTOR[type.sector as Sector] ?? "boutiques";
}

/** Types rangés dans une entrée, parmi ceux qui existent ; `untyped` : avec les Business sans type. */
export function typesOfEntry(entry: MarketEntryId, types: readonly { id: string; sector: string }[]) {
  return {
    ids: types.filter((type) => entryOfType(type) === entry).map((type) => type.id),
    untyped: entry === "boutiques",
  };
}

export const SORTS = ["near", "popular", "recent"] as const;
export type DirectorySort = (typeof SORTS)[number];

export const PAGE_MAX = 30;
export const RADIUS_MAX_KM = 50;
export const RADIUS_DEFAULT_KM = 10;

const flag = z
  .union([z.literal("1"), z.literal("true"), z.literal("0"), z.literal("false"), z.literal("")])
  .optional()
  .transform((value) => value === "1" || value === "true");
const text = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .transform((value) => value || undefined);
const num = z
  .string()
  .trim()
  .optional()
  .transform((value) => (value ? Number(value) : undefined))
  .pipe(z.number().finite().optional());

/** Filtres de `GET /api/marketplace/businesses` (paramètres de l'adresse). */
export const directoryQuerySchema = z
  .object({
    entry: z.enum(MARKET_ENTRIES.map((entry) => entry.id) as [MarketEntryId, ...MarketEntryId[]]).optional(),
    type: text(40),
    sector: z.enum(SECTORS).optional(),
    category: text(40),
    city: text(60),
    commune: text(60),
    quartier: text(60),
    q: text(60),
    lat: num.pipe(z.number().min(-90).max(90).optional()),
    lng: num.pipe(z.number().min(-180).max(180).optional()),
    radiusKm: num.pipe(z.number().min(0.5).max(RADIUS_MAX_KM).optional()),
    /** Prix en centimes USD : au moins un article dans la fourchette. */
    minPrice: num.pipe(z.number().int().min(0).optional()),
    maxPrice: num.pipe(z.number().int().min(0).optional()),
    open: flag,
    delivery: flag,
    sort: z.enum(SORTS).optional(),
    page: num.pipe(z.number().int().min(0).max(1000).optional()),
    limit: num.pipe(z.number().int().min(1).max(PAGE_MAX).optional()),
    /** Compteurs par entrée, type, ville et commune (premier affichage). */
    facets: flag,
  })
  .transform((query) => {
    const near = query.lat !== undefined && query.lng !== undefined ? { lat: query.lat, lng: query.lng } : null;
    return {
      ...query,
      near,
      radiusKm: near ? (query.radiusKm ?? RADIUS_DEFAULT_KM) : undefined,
      sort: query.sort === "near" && !near ? ("popular" as const) : (query.sort ?? (near ? "near" : "popular")),
      page: query.page ?? 0,
      limit: query.limit ?? 20,
    };
  });
export type DirectoryQuery = z.output<typeof directoryQuerySchema>;

/** Lit les paramètres d'une adresse (`?entry=…&city=…`). */
export function parseDirectoryQuery(params: URLSearchParams) {
  return directoryQuerySchema.safeParse(Object.fromEntries(params.entries()));
}

/**
 * Fuseau d'un Business : celui de son pays ; en RDC, l'ouest (Kinshasa,
 * Kongo-Central, ex-Bandundu, ex-Équateur) est à UTC+1, le reste à UTC+2.
 */
const DRC_WEST = new Set(["CD-KN", "CD-BC", "CD-KG", "CD-KL", "CD-MN", "CD-EQ", "CD-MO", "CD-NU", "CD-SU", "CD-TU"]);
export function shopTimeZone(city: { countryIso: string; provinceId: string | null; timezone?: string | null } | null) {
  if (!city) return "Africa/Kinshasa";
  if (city.countryIso === "CD") {
    return city.provinceId && !DRC_WEST.has(city.provinceId) ? "Africa/Lubumbashi" : "Africa/Kinshasa";
  }
  return city.timezone || "Africa/Kinshasa";
}

const minutes = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));
const WEEKDAYS: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };

/** Jour (0 = dimanche) et minute de la journée dans un fuseau. */
export function localClock(now: Date, timeZone: string) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    weekday: "short",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(now);
  const part = (type: string) => parts.find((item) => item.type === type)?.value ?? "";
  return { day: WEEKDAYS[part("weekday")] ?? 0, minute: Number(part("hour")) * 60 + Number(part("minute")) };
}

/**
 * Ouvert à cet instant ? null : horaires non renseignés (on ne sait pas).
 * Une fermeture avant l'ouverture (18:00 → 02:00) passe minuit : la nuit
 * compte pour le jour où le Business a ouvert.
 */
export function isOpenAt(hours: ShopHoursFields | null | undefined, timeZone: string, now = new Date()): boolean | null {
  if (!hours) return null;
  if (hours.alwaysOpen) return true;
  const days = parseWorkDays(hours.workDays);
  const start = hours.hoursStart ?? "";
  const end = hours.hoursEnd ?? "";
  if (!days.length || !TIME_HHMM.test(start) || !TIME_HHMM.test(end)) return null;
  const { day, minute } = localClock(now, timeZone);
  const from = minutes(start);
  const to = minutes(end);
  if (from === to) return days.includes(day as (typeof days)[number]);
  if (from < to) return days.includes(day as (typeof days)[number]) && minute >= from && minute < to;
  const yesterday = ((day + 6) % 7) as (typeof days)[number];
  return (days.includes(day as (typeof days)[number]) && minute >= from) || (days.includes(yesterday) && minute < to);
}

/** Distance lisible : « 350 m », « 2,4 km ». */
export function distanceLabel(km: number) {
  return km < 1 ? `${Math.max(50, Math.round((km * 1000) / 50) * 50)} m` : `${km.toFixed(1).replace(".", ",")} km`;
}
