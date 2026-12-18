import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma, withDbRetry } from "@/lib/prisma";
import { takeDistributedRateLimit } from "@/lib/security/rate-limit";
import { getSession } from "@/lib/session";
import {
  compareTermsVersions,
  CURRENT_TERMS_VERSION,
  isTermsVersion,
} from "@/lib/terms";

const schema = z.object({ version: z.string().max(12) });

/**
 * Acceptation des CGU après coup : ancien compte (avant l'enregistrement de
 * l'acceptation) ou nouvelle version publiée. La version est celle que
 * l'écran a affichée ; une version plus ancienne que celle en vigueur est
 * refusée pour que la personne lise le texte actuel.
 */
export async function POST(req: Request) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: "Non authentifié" }, { status: 401 });
  }

  const body = schema.safeParse(await req.json().catch(() => null));
  const version = body.success ? body.data.version.trim() : "";
  if (!isTermsVersion(version)) {
    return NextResponse.json(
      { error: "Version des CGU invalide", code: "TERMS_INVALID" },
      { status: 400 },
    );
  }
  if (compareTermsVersions(version, CURRENT_TERMS_VERSION) < 0) {
    return NextResponse.json(
      {
        error: "Les CGU ont été mises à jour : relis la dernière version.",
        code: "TERMS_OUTDATED",
        currentVersion: CURRENT_TERMS_VERSION,
      },
      { status: 409 },
    );
  }

  const userId = session.user.id;
  const limited = await takeDistributedRateLimit(
    `terms-accept:${userId}`,
    20,
    60 * 60 * 1000,
  );
  if (!limited.allowed) {
    return NextResponse.json(
      { error: "Trop d’essais. Réessaie plus tard.", code: "RATE_LIMITED" },
      { status: 429, headers: { "Retry-After": String(limited.retryAfterSec) } },
    );
  }

  const user = await withDbRetry(() =>
    prisma.user.update({
      where: { id: userId },
      data: { termsVersion: version, termsAcceptedAt: new Date() },
      select: { termsVersion: true, termsAcceptedAt: true },
    }),
  );
  return NextResponse.json({
    ok: true,
    termsVersion: user.termsVersion,
    termsAcceptedAt: user.termsAcceptedAt,
  });
}
