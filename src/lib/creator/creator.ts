/**
 * ShopCreator — règles sans base de données (contrat : ShipShop/docs/shopcreator-contrat-serveur.md).
 *
 * - Le lien d'un promoteur porte son code : `/product/:id?via=CODE` (paramètre
 *   déjà utilisé par le site, gardé). Le code est l'identifiant du compte.
 * - La vente va au dernier promoteur dont l'acheteur a ouvert le lien (ou le
 *   produit dans son live) pour ce produit dans les 7 jours (décision du 31 déc. 2026).
 * - Le taux est figé sur la commande au paiement ; la commission est versée à la
 *   remise, avec le vendeur (CGU 18.1).
 */
import { z } from "zod";

import { creatorFeeCents } from "@/lib/platform-fee-math";

export const CREATOR_CODE_FORMAT = /^[A-Za-z0-9_-]{3,32}$/;
export const ATTRIBUTION_DAYS = 7;
export const ATTRIBUTION_MS = ATTRIBUTION_DAYS * 86_400_000;
/** Deux envois de la même ouverture (réseau coupé, renvoi) : comptés une fois. */
export const VISIT_DEDUPE_MS = 30 * 60_000;
/** Une demande refusée ou retirée peut être refaite après ce délai. */
export const PROMOTER_RETRY_MS = 7 * 86_400_000;

/** Code public d'un compte (null : compte de test à l'identifiant hors format). */
export function creatorCodeOf(userId: string | null | undefined) {
  return userId && CREATOR_CODE_FORMAT.test(userId) ? userId : null;
}

/** Heure d'ouverture : heure du serveur moins l'âge annoncé, borné à 0–7 jours. */
export function visitOpenedAt(now: Date, ageMs: number | null | undefined) {
  const age = Number.isFinite(ageMs) ? Math.min(ATTRIBUTION_MS, Math.max(0, Math.floor(ageMs as number))) : 0;
  return new Date(now.getTime() - age);
}

/** Commission d'une vente : comme la retenue faite au vendeur (hors livraison). */
export function creatorGainCents(productCents: number, bps: number | null | undefined) {
  return creatorFeeCents(productCents, bps ?? 0);
}

export const visitBodySchema = z
  .object({
    productId: z.string().trim().min(1).max(64),
    code: z.string().trim().regex(CREATOR_CODE_FORMAT).optional(),
    liveId: z.string().trim().min(1).max(64).optional(),
    ageMs: z.number().finite().optional(),
  })
  .refine((body) => Boolean(body.code) !== Boolean(body.liveId), {
    message: "Un code ou un live, jamais les deux",
  });

export type VisitBody = z.infer<typeof visitBodySchema>;

export class CreatorError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code: string,
  ) {
    super(message);
  }
}

/** Nom donné à « vendre les articles des autres », comme dans l'application. */
export const PROMO_NAME = "Partage et gagne";
