/**
 * Vidéo d'un article à la publication ou à la modification : recette
 * reconstruite côté serveur (textes compris), enregistrée sur l'article,
 * et rendu MP4 lancé (ou repris s'il est déjà fait depuis le « Suivant »,
 * textes compris quand ils ont été posés d'avance pendant la saisie).
 * Un échec ici ne bloque jamais la publication.
 */
import { z } from "zod";
import { Prisma } from "@/generated/prisma/client";
import { formatMoney } from "@/lib/money";
import { prisma } from "@/lib/prisma";
import { legacyMotions, type MontageSpec } from "./build";
import {
  attachMontageToProduct,
  cancelMediaJobsForProduct,
  getMediaJob,
  type MediaJobView,
  type MontageTexts,
} from "./jobs.server";
import { isTemplateId } from "./templates";

/** Champ `montage` envoyé par l'app (nouvelle version) à la publication. */
export const montageInputSchema = z.object({
  templateId: z.string().max(24),
  durationMs: z.number().int().min(6_000).max(60_000).optional().nullable(),
  draftKey: z.string().max(64).optional().nullable(),
});
export type MontageInput = z.infer<typeof montageInputSchema>;

type ProductForMontage = {
  id: string;
  shopId: string;
  title: string;
  priceCents: number;
  currency: string;
  promoPercent?: number | null;
  images: string[];
  soundtrackId: string | null;
  soundtrackStartMs: number;
};

/**
 * Textes posés sur la vidéo, calculés par le serveur : les mêmes pour la
 * passe faite d'avance (brouillon) et à la publication (même empreinte).
 */
export function montageTexts(input: {
  title: string;
  priceCents: number;
  currency: string;
  promoPercent?: number | null;
  shopName?: string | null;
}): MontageTexts {
  return {
    title: input.title,
    priceLabel: formatMoney(input.priceCents, input.currency),
    promoPercent: input.promoPercent ?? null,
    shopName: input.shopName,
  };
}

export async function applyProductMontage(input: {
  userId: string;
  product: ProductForMontage;
  shopName?: string | null;
  montage: MontageInput;
}): Promise<{ montage: MontageSpec; montageJob: MediaJobView } | null> {
  if (!isTemplateId(input.montage.templateId)) return null;
  const { product } = input;
  try {
    const { montage, job } = await attachMontageToProduct({
      userId: input.userId,
      productId: product.id,
      draftKey: input.montage.draftKey,
      request: {
        templateId: input.montage.templateId,
        durationMs: input.montage.durationMs,
        images: product.images,
        soundtrackId: product.soundtrackId,
        soundStartMs: product.soundtrackStartMs,
        shopId: product.shopId,
      },
      texts: montageTexts({ ...product, shopName: input.shopName }),
    });
    await prisma.product.update({
      where: { id: product.id },
      data: {
        montage: montage as unknown as Prisma.InputJsonValue,
        montageStatus: "QUEUED",
        // Anciennes versions de l'app et du site : mouvement d'entrée par photo.
        imageMotions: legacyMotions(montage),
      },
    });
    // Vidéo faite d'avance pendant la saisie (ou finie pendant ces lignes) :
    // l'article l'affiche tout de suite. Relu après l'écriture ci-dessus
    // pour ne jamais laisser « en préparation » une vidéo déjà prête.
    const fresh = (await getMediaJob(input.userId, job.id)) ?? job;
    if (fresh.status === "DONE" && fresh.outputUrl) {
      await prisma.product.update({
        where: { id: product.id },
        data: { montageVideoUrl: fresh.outputUrl, montageStatus: "READY" },
      });
    }
    return { montage, montageJob: fresh };
  } catch (error) {
    console.warn("[product-video] vidéo non lancée", error instanceof Error ? error.message : error);
    return null;
  }
}

/** Vidéo retirée de l'article (retour à l'ancien diaporama). */
export async function clearProductMontage(productId: string) {
  await cancelMediaJobsForProduct(productId);
  await prisma.product.update({
    where: { id: productId },
    data: { montage: Prisma.DbNull, montageStatus: null, montageVideoUrl: null },
  });
}

/** Recette déjà enregistrée sur l'article (modèle et durée), pour la refaire. */
export function storedMontageInput(value: unknown): MontageInput | null {
  if (!value || typeof value !== "object") return null;
  const spec = value as Partial<MontageSpec>;
  if (!isTemplateId(spec.templateId)) return null;
  return { templateId: spec.templateId, durationMs: spec.durationMs ?? null, draftKey: null };
}
