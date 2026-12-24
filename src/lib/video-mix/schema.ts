import { z } from "zod";

/**
 * Réglages du mixage envoyés avec un article « vidéo seulement » (champ
 * facultatif `videoMix` de POST/PATCH /api/products). Le passage de la
 * musique est `soundtrackStartMs` de l'article. `null` (PATCH) : plus de
 * mixage, retour à la vidéo d'origine.
 */
export const videoMixInputSchema = z
  .object({
    /** Volumes en % (0 à 200). originalVolume 0 = son d'origine coupé. */
    musicVolume: z.number().int().min(0).max(200).optional(),
    originalVolume: z.number().int().min(0).max(200).optional(),
    fadeIn: z.boolean().optional(),
    fadeOut: z.boolean().optional(),
    /**
     * Brouillon du studio (POST) : le mixage lancé d'avance au « Suivant »
     * est repris s'il correspond (même vidéo, même son, mêmes réglages).
     */
    draftKey: z
      .string()
      .regex(/^[A-Za-z0-9_-]{8,64}$/)
      .optional()
      .nullable(),
  })
  .strict();

/** Mixage d'avance du brouillon (POST /api/video-mix). */
export const draftVideoMixSchema = z
  .object({
    draftKey: z.string().regex(/^[A-Za-z0-9_-]{8,64}$/),
    videos: z.array(z.string().min(1).max(500)).min(1).max(12),
    soundtrackId: z.string().min(1).max(64),
    soundStartMs: z.number().int().min(0).max(3_600_000).optional(),
    settings: videoMixInputSchema.optional(),
  })
  .strict();

export type VideoMixInput = z.infer<typeof videoMixInputSchema>;
