import { prisma, withDbRetry } from "@/lib/prisma";
import {
  DEFAULT_FEE_SETTINGS,
  feeRatesOn,
  type FeeChange,
  type PlatformFeeSettingsRow,
} from "@/lib/platform-fee-math";

export * from "@/lib/platform-fee-math";

let settingsCache: { at: number; value: PlatformFeeSettingsRow } | null = null;
const SETTINGS_TTL_MS = 5_000;

/** Changements de taux, gardés dans le journal des paiements (`requestId` y est indexé). */
const RATES_LOG = { requestId: "platform-fee-settings", action: "FEE_SETTINGS_CHANGED" } as const;

let datedCache: { at: number; value: Promise<{ current: PlatformFeeSettingsRow; changes: FeeChange[] }> } | null = null;

export function invalidatePlatformFeeSettingsCache() {
  settingsCache = null;
  datedCache = null;
}

export async function ensurePlatformFeeSettings() {
  return withDbRetry(() =>
    prisma.platformFeeSettings.upsert({
      where: { id: "default" },
      create: { id: "default" },
      update: {},
    }),
  );
}

export async function getPlatformFeeSettings(): Promise<PlatformFeeSettingsRow> {
  const now = Date.now();
  if (settingsCache && now - settingsCache.at < SETTINGS_TTL_MS) {
    return settingsCache.value;
  }
  try {
    const row = await ensurePlatformFeeSettings();
    settingsCache = { at: now, value: row };
    return row;
  } catch {
    return DEFAULT_FEE_SETTINGS;
  }
}

/**
 * Lecteur de taux par date : une commande garde les taux du jour où elle a été
 * passée (CGU, article 9), même si l'équipe les change avant sa remise. Une
 * seule lecture pour toute une liste. Base indisponible : erreur, jamais un
 * versement à un autre taux.
 */
export async function loadFeeRates() {
  const now = Date.now();
  if (!datedCache || now - datedCache.at >= SETTINGS_TTL_MS) {
    const value = (async () => {
      // Réglages d'abord : un changement fait entre les deux lectures est dans le journal.
      const current = await ensurePlatformFeeSettings();
      const rows = await withDbRetry(() =>
        prisma.paymentAudit.findMany({ where: RATES_LOG, select: { createdAt: true, detail: true } }),
      );
      const changes = rows.map((row) => ({
        at: row.createdAt,
        before: (row.detail as { before?: FeeChange["before"] } | null)?.before ?? {},
      }));
      return { current, changes };
    })();
    datedCache = { at: now, value };
    value.catch(() => {
      if (datedCache?.value === value) datedCache = null;
    });
  }
  const { current, changes } = await datedCache.value;
  return (date: Date) => feeRatesOn(date, current, changes);
}

/** Enregistre de nouveaux taux et garde les anciens pour les commandes déjà passées. */
export async function updatePlatformFeeSettings(
  data: Partial<Omit<PlatformFeeSettingsRow, "id" | "updatedAt">>,
  actorUserId: string,
) {
  await ensurePlatformFeeSettings();
  const updated = await withDbRetry(() =>
    prisma.$transaction(async (tx) => {
      // Deux enregistrements au même instant : l'un après l'autre.
      await tx.$queryRaw`SELECT "id" FROM "platform_fee_settings" WHERE "id" = 'default' FOR UPDATE`;
      const current = await tx.platformFeeSettings.findUniqueOrThrow({ where: { id: "default" } });
      const keys = (Object.keys(data) as (keyof typeof data)[]).filter((key) => data[key] !== current[key]);
      if (!keys.length) return current;
      await tx.paymentAudit.create({
        data: {
          ...RATES_LOG,
          actorUserId,
          actorType: "OWNER",
          detail: {
            before: Object.fromEntries(keys.map((key) => [key, current[key]])),
            after: Object.fromEntries(keys.map((key) => [key, data[key]])),
          },
        },
      });
      return tx.platformFeeSettings.update({ where: { id: "default" }, data });
    }),
  );
  invalidatePlatformFeeSettingsCache();
  return updated;
}
