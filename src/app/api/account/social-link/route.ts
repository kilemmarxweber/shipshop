import { NextResponse } from "next/server";

import { prisma, withDbRetry } from "@/lib/prisma";
import {
  canQuickLink,
  isTicket,
  maskEmail,
  readSocialLink,
} from "@/lib/social-link";

/**
 * État d'un ticket « Relier à ton compte » : quelles preuves l'app peut
 * proposer. Pas de session ici, la personne n'est pas encore connectée.
 */
export async function GET(req: Request) {
  const ticket = new URL(req.url).searchParams.get("ticket");
  if (!isTicket(ticket)) {
    return NextResponse.json(
      { error: "Lien invalide", code: "LINK_INVALID" },
      { status: 400 },
    );
  }

  const found = await readSocialLink(ticket);
  const [user, credential] = found
    ? await withDbRetry(() =>
        Promise.all([
          prisma.user.findUnique({
            where: { id: found.link.userId },
            select: { email: true, emailVerified: true },
          }),
          prisma.account.findFirst({
            where: {
              userId: found.link.userId,
              providerId: "credential",
              password: { not: null },
            },
            select: { id: true },
          }),
        ]),
      )
    : [null, null];

  if (!found || !user) {
    return NextResponse.json(
      {
        error: "Ce lien a expiré : reconnecte-toi pour réessayer.",
        code: "LINK_EXPIRED",
      },
      { status: 410 },
    );
  }

  return NextResponse.json({
    provider: found.link.providerId,
    emailHint: maskEmail(user.email),
    quick: canQuickLink(found.link, user),
    hasPassword: Boolean(credential),
    expiresAt: found.expiresAt.toISOString(),
  });
}
