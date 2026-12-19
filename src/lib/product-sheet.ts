/**
 * Temps réellement passé sur la fiche produit.
 *
 * L'app et le site envoient une tranche toutes les ~10 s tant que la fiche est
 * à l'écran (POST /api/products/[id]/dwell, source « product »). Le serveur
 * garde une ligne par visite et ne crédite jamais plus que le temps écoulé
 * depuis la tranche précédente : un client modifié ne peut pas gonfler le temps.
 */
import { prisma, withDbRetry } from "@/lib/prisma";

/** Revenir sur la fiche dans les 30 min prolonge la même visite. */
export const SHEET_VISIT_GAP_MS = 30 * 60_000;
/** Au-delà, l'écran est resté ouvert sans être regardé. */
export const SHEET_VISIT_MAX_MS = 30 * 60_000;
/** Tranche maximale acceptée (même limite que la route). */
export const SHEET_SLICE_MAX_MS = 20_000;
/** Tolérance réseau entre deux tranches. */
const SLACK_MS = 1_500;

/** Temps à ajouter à une visite (fonction pure, testée). */
export function creditedSheetMs(input: {
  deltaMs: number;
  /** Temps depuis la tranche précédente ; null = première tranche */
  elapsedMs: number | null;
  /** Temps déjà compté dans cette visite */
  durationMs: number;
}) {
  const asked = Math.min(SHEET_SLICE_MAX_MS, Math.max(0, Math.round(input.deltaMs)));
  const plausible =
    input.elapsedMs == null ? asked : Math.min(asked, Math.max(0, input.elapsedMs) + SLACK_MS);
  return Math.max(0, Math.min(plausible, SHEET_VISIT_MAX_MS - input.durationMs));
}

export async function recordSheetTime(input: {
  userId: string;
  productId: string;
  deltaMs: number;
  now?: Date;
}) {
  const now = input.now ?? new Date();
  const { userId, productId } = input;
  return withDbRetry(() =>
    prisma.$transaction(async (tx) => {
      // Deux tranches simultanées : une seule visite, aucun temps compté deux fois.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`sheet:${userId}:${productId}`}))`;
      const last = await tx.productSheetVisit.findFirst({
        where: {
          userId,
          productId,
          lastAt: { gte: new Date(now.getTime() - SHEET_VISIT_GAP_MS) },
        },
        orderBy: { lastAt: "desc" },
        select: { id: true, durationMs: true, lastAt: true },
      });
      const creditMs = creditedSheetMs({
        deltaMs: input.deltaMs,
        elapsedMs: last ? now.getTime() - last.lastAt.getTime() : null,
        durationMs: last?.durationMs ?? 0,
      });
      if (last) {
        await tx.productSheetVisit.update({
          where: { id: last.id },
          data: {
            durationMs: { increment: creditMs },
            lastAt: now > last.lastAt ? now : last.lastAt,
          },
        });
      } else {
        await tx.productSheetVisit.create({
          data: {
            userId,
            productId,
            durationMs: creditMs,
            startedAt: new Date(now.getTime() - creditMs),
            lastAt: now,
          },
        });
      }
      return { newVisit: !last, creditMs };
    }),
  );
}
