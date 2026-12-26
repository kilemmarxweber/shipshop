import { NextResponse } from "next/server";
import { passwordForceChangeIdentifier } from "@/lib/password-reset";
import { prisma, withDbRetry } from "@/lib/prisma";

export const PASSWORD_CHANGE_REQUIRED = {
  error: "Choisissez d'abord votre propre mot de passe pour utiliser le portefeuille",
  code: "PASSWORD_CHANGE_REQUIRED",
};

/** Mot de passe provisoire encore en place : quelqu'un d'autre le connaît. */
export async function hasPendingPasswordChange(userId: string) {
  const row = await withDbRetry(() =>
    prisma.verification.findFirst({
      where: { identifier: passwordForceChangeIdentifier(userId), expiresAt: { gt: new Date() } },
      select: { id: true },
    }),
  );
  return Boolean(row);
}

export async function refusePendingPasswordChange(userId: string) {
  return (await hasPendingPasswordChange(userId))
    ? NextResponse.json(PASSWORD_CHANGE_REQUIRED, { status: 403 })
    : null;
}
