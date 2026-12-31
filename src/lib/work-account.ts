/**
 * Comptes de travail : livreur ou responsable d'un partenaire de livraison.
 * Aucun des deux n'ouvre de boutique, et leur profil montre leur espace de
 * travail. Le livreur achète comme tout le monde ; le partenaire consulte
 * seulement : son argent vient des livraisons, et va à sa société. La règle
 * est appliquée ici, côté serveur ; l'app et le site ne font que l'afficher.
 */
import { NextResponse } from "next/server";
import { assertChipShopOwner } from "@/lib/kyc";
import { prisma, withDbRetry } from "@/lib/prisma";

export type WorkAccount = {
  /** Espace montré au profil ; null : profil acheteur ou vendeur habituel. */
  role: "courier" | "partner" | null;
  courier: boolean;
  partner: boolean;
  canOpenShop: boolean;
  /** Faux pour un partenaire : il regarde « Découvrir » sans acheter. */
  canBuy: boolean;
  /** Boutique fermée : pourquoi ce compte n'en ouvre pas une autre. */
  closedShopMessage?: string | null;
};

const ORDINARY: WorkAccount = { role: null, courier: false, partner: false, canOpenShop: true, canBuy: true };

export async function workAccount(userId: string): Promise<WorkAccount> {
  const [profile, member] = await Promise.all([
    withDbRetry(() =>
      prisma.courier.findUnique({ where: { userId }, select: { archivedAt: true } }),
    ),
    withDbRetry(() =>
      prisma.courierCompanyMember.findFirst({
        where: { userId, company: { endedAt: null } },
        select: { id: true },
      }),
    ),
  ]);
  const courier = Boolean(profile && !profile.archivedAt);
  const partner = Boolean(member);
  if (!courier && !partner) return ORDINARY;

  // L'équipe Kwetu Shop garde son profil et ses droits.
  const platform = await assertChipShopOwner(userId);
  if (platform.isOwner) return { role: null, courier, partner, canOpenShop: true, canBuy: true };

  // Déjà vendeur avant de devenir livreur : il garde son profil de boutique.
  const shop = await withDbRetry(() =>
    prisma.shop.findFirst({
      where: { ownerUserId: userId, isActive: true, isOccasionStall: false },
      select: { id: true },
    }),
  );
  const role = shop ? null : partner ? "partner" : "courier";
  return { role, courier, partner, canOpenShop: false, canBuy: role !== "partner" };
}

export function workShopMessage(work: Pick<WorkAccount, "courier" | "canBuy">) {
  return work.courier && work.canBuy
    ? "Un compte livreur ne peut pas ouvrir de Business. Tu peux acheter normalement avec ce compte."
    : "Un compte partenaire de livraison ne peut pas ouvrir de Business.";
}

/** À appeler avant toute création de boutique : réponse de refus, ou null. */
export async function refuseWorkAccountShop(userId: string) {
  const work = await workAccount(userId);
  if (work.canOpenShop) return null;
  return NextResponse.json(
    { error: workShopMessage(work), code: "WORK_ACCOUNT" },
    { status: 403 },
  );
}

/** À appeler avant tout achat ou versement : réponse de refus, ou null. */
export async function refuseWorkAccountPurchase(
  userId: string,
  message = "Un compte partenaire de livraison ne fait pas d'achats : il gère les livraisons de sa société.",
) {
  const work = await workAccount(userId);
  if (work.canBuy) return null;
  return NextResponse.json({ error: message, code: "WORK_ACCOUNT" }, { status: 403 });
}
