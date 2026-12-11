import { NextResponse } from "next/server";
import { z } from "zod";
import {
  accountMinAge,
  ageFrom,
  ageProfile,
  knownCountryIso,
  parseBirthDate,
  phoneCountryIso,
} from "@/lib/age";
import { prisma, withDbRetry } from "@/lib/prisma";
import { takeDistributedRateLimit } from "@/lib/security/rate-limit";
import { getSession } from "@/lib/session";

const schema = z.object({
  dateOfBirth: z.string().max(10),
  country: z.string().max(2).optional().nullable(),
});

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Date de naissance d'un compte déjà créé (ancien compte, Google, TikTok…).
 * Enregistrée une seule fois : sinon il suffirait de la changer pour vendre.
 * Une erreur se corrige avec le support, pièce d'identité à l'appui.
 */
export async function POST(req: Request) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: "Non authentifié" }, { status: 401 });
  }

  const body = schema.safeParse(await req.json().catch(() => null));
  const birthDate = body.success ? parseBirthDate(body.data.dateOfBirth) : null;
  if (!body.success || !birthDate) {
    return NextResponse.json(
      { error: "Date de naissance invalide", code: "BIRTHDATE_INVALID" },
      { status: 400 },
    );
  }

  const userId = session.user.id;
  const user = await withDbRetry(() =>
    prisma.user.findUnique({
      where: { id: userId },
      select: { birthDate: true, countryCode: true, phone: true },
    }),
  );
  if (!user) {
    return NextResponse.json({ error: "Compte introuvable" }, { status: 404 });
  }
  if (user.birthDate) {
    return NextResponse.json(
      {
        error:
          "Ta date de naissance est déjà enregistrée. Contacte le support pour la corriger.",
        code: "BIRTHDATE_LOCKED",
      },
      { status: 409 },
    );
  }

  // Peu d'essais par jour : on ne cherche pas la date « qui passe ».
  const limited = await takeDistributedRateLimit(
    `birth-date:${userId}`,
    5,
    DAY_MS,
  );
  if (!limited.allowed) {
    return NextResponse.json(
      { error: "Trop d’essais. Réessaie demain.", code: "RATE_LIMITED" },
      { status: 429, headers: { "Retry-After": String(limited.retryAfterSec) } },
    );
  }

  const country = knownCountryIso(body.data.country) ?? user.countryCode;
  const minAge = accountMinAge(country, phoneCountryIso(user.phone));
  if (ageFrom(birthDate) < minAge) {
    // Rien n'est enregistré sur un enfant trop jeune.
    return NextResponse.json(
      {
        error: "Tu ne peux pas encore utiliser un compte ShipShop.",
        code: "AGE_TOO_YOUNG",
      },
      { status: 403 },
    );
  }

  const saved = await withDbRetry(() =>
    prisma.user.updateMany({
      where: { id: userId, birthDate: null },
      data: { birthDate, countryCode: country },
    }),
  );
  if (saved.count === 0) {
    return NextResponse.json(
      {
        error: "Ta date de naissance est déjà enregistrée.",
        code: "BIRTHDATE_LOCKED",
      },
      { status: 409 },
    );
  }
  return NextResponse.json({
    ok: true,
    age: ageProfile({ birthDate, countryCode: country, phone: user.phone }),
  });
}
