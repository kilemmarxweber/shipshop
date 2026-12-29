import { NextResponse } from "next/server";
import { z } from "zod";
import {
  accountCountry,
  accountMinAge,
  ageFrom,
  ageProfile,
  birthDateText,
  parseBirthDate,
  phoneCountryIso,
  sellerMinAge,
} from "@/lib/age";
import { prisma, withDbRetry } from "@/lib/prisma";
import { takeDistributedRateLimit } from "@/lib/security/rate-limit";
import { logSecurityEvent } from "@/lib/security/security-events";
import { getSession } from "@/lib/session";

const schema = z.object({
  dateOfBirth: z.string().max(10),
  country: z.string().max(2).optional().nullable(),
});

const DAY_MS = 24 * 60 * 60 * 1000;
/** Une date déjà enregistrée se modifie 2 fois par an au plus. */
const MAX_CHANGES = 2;
const CHANGE_WINDOW_MS = 365 * DAY_MS;

/**
 * Date de naissance du compte : ajout (ancien compte, Google, TikTok…) ou
 * modification depuis le profil.
 *
 * - Jamais sous l'âge minimum d'un compte : rien n'est enregistré.
 * - Vendeur (boutique ou dossier de vérification) : la nouvelle date doit
 *   donner l'âge requis pour vendre dans son pays (18 ans au moins).
 * - Date vérifiée sur la pièce d'identité (vendeur approuvé) : verrouillée,
 *   seul le support la corrige.
 * - 2 modifications par an au plus, chacune journalisée : on ne cherche pas
 *   la date « qui passe ».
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
      select: {
        birthDate: true,
        countryCode: true,
        phone: true,
        sellerKyc: { select: { status: true } },
        _count: { select: { ownedShops: true } },
      },
    }),
  );
  if (!user) {
    return NextResponse.json({ error: "Compte introuvable" }, { status: 404 });
  }

  const previous = user.birthDate;
  const country =
    user.countryCode ?? accountCountry(body.data.country, user.phone);
  const profile = (date: Date) =>
    ageProfile({ birthDate: date, countryCode: country, phone: user.phone });

  // Même date : rien à faire (ni essai décompté, ni journal).
  if (previous && birthDateText(previous) === birthDateText(birthDate)) {
    return NextResponse.json({
      ok: true,
      changed: false,
      age: profile(previous),
    });
  }

  if (previous && user.sellerKyc?.status === "APPROVED") {
    return NextResponse.json(
      {
        error:
          "Ta date de naissance a été vérifiée avec ta pièce d’identité. Contacte le support pour la corriger.",
        code: "BIRTHDATE_VERIFIED",
      },
      { status: 409 },
    );
  }

  // Peu d'essais par jour, valides ou non.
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

  const age = ageFrom(birthDate);
  if (age < accountMinAge(country)) {
    // Rien n'est enregistré sur un enfant trop jeune.
    return NextResponse.json(
      {
        error: "Tu ne peux pas encore utiliser un compte Kwetu Shop.",
        code: "AGE_TOO_YOUNG",
      },
      { status: 403 },
    );
  }

  const seller =
    user._count.ownedShops > 0 ||
    (user.sellerKyc != null && user.sellerKyc.status !== "NONE");
  const minSeller = sellerMinAge(country, phoneCountryIso(user.phone));
  if (seller && age < minSeller) {
    return NextResponse.json(
      {
        error: `Tu vends sur Kwetu Shop : il faut avoir au moins ${minSeller} ans dans ton pays.`,
        code: "SELLER_UNDERAGE",
        minAge: minSeller,
      },
      { status: 403 },
    );
  }

  if (previous) {
    const changes = await takeDistributedRateLimit(
      `birth-date-change:${userId}`,
      MAX_CHANGES,
      CHANGE_WINDOW_MS,
    );
    if (!changes.allowed) {
      return NextResponse.json(
        {
          error:
            "Tu as déjà modifié ta date de naissance cette année. Contacte le support pour la corriger.",
          code: "BIRTHDATE_CHANGE_LIMIT",
        },
        { status: 429 },
      );
    }
  }

  // Écriture conditionnelle : deux envois en même temps ne se doublent pas.
  const saved = await withDbRetry(() =>
    prisma.user.updateMany({
      where: { id: userId, birthDate: previous },
      data: { birthDate, countryCode: country },
    }),
  );
  if (saved.count === 0) {
    return NextResponse.json(
      {
        error: "Ta date de naissance vient de changer. Recharge ton profil.",
        code: "BIRTHDATE_CONFLICT",
      },
      { status: 409 },
    );
  }

  if (previous) {
    // Pas la date dans le journal : seulement ce qui doit alerter.
    const crossed = ageFrom(previous) < minSeller && age >= minSeller;
    logSecurityEvent({
      type: "account.birth_date_changed",
      severity: crossed ? "moderate" : "low",
      endpoint: "/api/account/birth-date",
      method: "POST",
      userId,
      detail: { seller, becameSellerAge: crossed },
    });
  }

  return NextResponse.json({
    ok: true,
    changed: true,
    age: profile(birthDate),
  });
}
