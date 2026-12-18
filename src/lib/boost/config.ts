/**
 * Réglages ShipBoost administrables, versionnés (table boost_configuration).
 *
 * Chaque enregistrement crée une NOUVELLE version : l'historique complet reste
 * consultable. Le moteur lit la dernière version (cache mémoire 60 s) et
 * retombe sur les valeurs par défaut si la table est vide ou illisible.
 */
import { z } from "zod";

export const boostConfigSchema = z
  .object({
    /** Première carte sponsorisée de la page (index 0 = première carte). */
    firstSlot: z.number().int().min(0).max(20),
    /** Une carte sponsorisée au plus toutes les N cartes. */
    slotEvery: z.number().int().min(3).max(30),
    /** Plafond de cartes sponsorisées par page de fil. */
    maxPerPage: z.number().int().min(0).max(6),
    /** Réapparition d'une même campagne : entre min et max contenus parcourus. */
    reappearMin: z.number().int().min(2).max(50),
    reappearMax: z.number().int().min(2).max(80),
    /** Plafonds par visiteur et par campagne. */
    maxServedPerDay: z.number().int().min(1).max(50),
    maxImpressionsPerDay: z.number().int().min(1).max(50),
    maxImpressionsTotal: z.number().int().min(1).max(500),
    /** Impression visible : part minimale de la carte à l'écran et durée. */
    impressionMinRatioPct: z.number().int().min(30).max(100),
    impressionMinMs: z.number().int().min(500).max(5000),
    /** Durée de validité d'un jeton de placement (affichage hors ligne compris). */
    tokenTtlHours: z.number().int().min(1).max(72),
    /** Pacing : accélération si en retard, ralentissement si en avance. */
    pacingBehindBoost: z.number().min(1).max(4),
    pacingAheadSlow: z.number().min(0.05).max(1),
    pacingFarAheadSlow: z.number().min(0.01).max(1),
    /** Objectif par défaut : impressions visibles par jour de campagne et par zone. */
    goalPerDay: z.number().int().min(50).max(100_000),
    /** Arrêt automatique dès que l'objectif d'impressions est atteint. */
    stopOnGoal: z.boolean(),
    /** Élargissement géographique de secours (sauf campagne « zone stricte »). */
    geoFallback: z.boolean(),
    /** Élargir seulement si la campagne a moins de X % du rythme prévu… */
    fallbackBehindRatio: z.number().min(0).max(1),
    /** …et après Y % de sa durée. */
    fallbackAfterElapsed: z.number().min(0).max(1),
    /** Attribution : fenêtre après clic (jours) et après simple vue (heures). */
    clickWindowDays: z.number().int().min(1).max(30),
    viewWindowHours: z.number().int().min(0).max(168),
    /** Attribuer aussi les achats après simple exposition (sinon : clic seul). */
    viewAttribution: z.boolean(),
    /** Anti-abus : événements max par visiteur et par heure. */
    maxEventsPerHour: z.number().int().min(10).max(2000),
    /** Clics max comptés par visiteur, campagne et jour. */
    maxClicksPerDay: z.number().int().min(1).max(20),
    /** Conservation des événements bruts (les agrégats journaliers restent). */
    retentionDays: z.number().int().min(30).max(730),
  })
  .refine((v) => v.reappearMax >= v.reappearMin, {
    message: "reappearMax doit être ≥ reappearMin",
    path: ["reappearMax"],
  });

export type BoostConfig = z.infer<typeof boostConfigSchema>;

export const DEFAULT_BOOST_CONFIG: BoostConfig = {
  firstSlot: 2,
  slotEvery: 6,
  maxPerPage: 3,
  reappearMin: 5,
  reappearMax: 10,
  maxServedPerDay: 6,
  maxImpressionsPerDay: 4,
  maxImpressionsTotal: 25,
  impressionMinRatioPct: 50,
  impressionMinMs: 1000,
  tokenTtlHours: 24,
  pacingBehindBoost: 1.6,
  pacingAheadSlow: 0.5,
  pacingFarAheadSlow: 0.15,
  goalPerDay: 1500,
  stopOnGoal: true,
  geoFallback: true,
  fallbackBehindRatio: 0.5,
  fallbackAfterElapsed: 0.25,
  clickWindowDays: 7,
  viewWindowHours: 24,
  viewAttribution: true,
  maxEventsPerHour: 240,
  maxClicksPerDay: 3,
  retentionDays: 180,
};

/** Fusionne une valeur stockée (éventuellement partielle ou ancienne) avec les défauts. */
export function parseBoostConfig(raw: unknown): BoostConfig {
  const merged = {
    ...DEFAULT_BOOST_CONFIG,
    ...(raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {}),
  };
  const parsed = boostConfigSchema.safeParse(merged);
  return parsed.success ? parsed.data : DEFAULT_BOOST_CONFIG;
}

const CACHE_MS = 60_000;
let cached: { at: number; value: BoostConfig; version: number } | null = null;

export async function loadBoostConfig(): Promise<BoostConfig> {
  if (cached && Date.now() - cached.at < CACHE_MS) return cached.value;
  try {
    const { prisma } = await import("@/lib/prisma");
    const row = await prisma.boostConfiguration.findFirst({
      orderBy: { version: "desc" },
      select: { values: true, version: true },
    });
    const value = parseBoostConfig(row?.values);
    cached = { at: Date.now(), value, version: row?.version ?? 0 };
    return value;
  } catch {
    return cached?.value ?? DEFAULT_BOOST_CONFIG;
  }
}

/** Enregistre une nouvelle version (jamais d'écrasement). */
export async function saveBoostConfig(input: {
  values: unknown;
  changedById: string;
  reason?: string | null;
}) {
  const { prisma } = await import("@/lib/prisma");
  resetBoostConfigCache();
  const current = await loadBoostConfig();
  const next = boostConfigSchema.parse({
    ...current,
    ...(input.values && typeof input.values === "object"
      ? (input.values as Record<string, unknown>)
      : {}),
  });
  // Version suivante ; l'index unique sur `version` refuse un doublon si deux
  // admins enregistrent en même temps (le second réessaie).
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const last = await prisma.boostConfiguration.findFirst({
      orderBy: { version: "desc" },
      select: { version: true },
    });
    try {
      const row = await prisma.boostConfiguration.create({
        data: {
          version: (last?.version ?? 0) + 1,
          values: next,
          changedById: input.changedById,
          reason: input.reason?.slice(0, 300) ?? null,
        },
      });
      cached = { at: Date.now(), value: next, version: row.version };
      return { version: row.version, values: next };
    } catch (error) {
      if (attempt === 2) throw error;
    }
  }
  throw new Error("Enregistrement impossible");
}

/** Tests / admin : vide le cache local. */
export function resetBoostConfigCache() {
  cached = null;
}
