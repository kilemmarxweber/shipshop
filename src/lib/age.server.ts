import { NextResponse } from "next/server";
import { ageProfile, type SellerAgeStatus } from "@/lib/age";
import { prisma, withDbRetry } from "@/lib/prisma";

export function sellerAgeMessage(status: SellerAgeStatus, minAge: number) {
  return status === "SELLER_UNDERAGE"
    ? `Il faut avoir ${minAge} ans pour vendre dans ton pays. Tu peux continuer à acheter.`
    : "Indique d’abord ta date de naissance pour vendre (mets l’application à jour si la question n’apparaît pas).";
}

export async function loadSellerAge(userId: string) {
  const user = await withDbRetry(() =>
    prisma.user.findUnique({
      where: { id: userId },
      select: { birthDate: true, countryCode: true, phone: true },
    }),
  );
  return ageProfile(user ?? { birthDate: null, countryCode: null, phone: null });
}

/**
 * À appeler avant tout ce qui fait d'un compte un vendeur (boutique, dossier
 * KYC). Renvoie la réponse de refus, ou null si la personne est majeure.
 */
export async function refuseUnderageSeller(userId: string) {
  const { sellerStatus, sellerMinAge } = await loadSellerAge(userId);
  if (sellerStatus === "OK") return null;
  return NextResponse.json(
    {
      error: sellerAgeMessage(sellerStatus, sellerMinAge),
      code: sellerStatus,
      minAge: sellerMinAge,
    },
    { status: 403 },
  );
}
