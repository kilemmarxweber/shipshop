import { NextResponse } from "next/server";
import { z } from "zod";

import {
  EMAIL_CLAIM_CODE_TTL_MINUTES,
  emailClaimAttemptsIdentifier,
  emailClaimIdentifier,
  encodeClaim,
  hasRealEmail,
  normalizeClaimEmail,
} from "@/lib/email-claim";
import { sendDirectEmail } from "@/lib/messaging/direct";
import { expiresAtFromNow, generateOtpCode, hashOtp } from "@/lib/password-reset";
import {
  passwordResetRateLimited,
  takePasswordResetRate,
} from "@/lib/password-reset-rate";
import { prisma, withDbRetry } from "@/lib/prisma";
import { logSecurityEvent } from "@/lib/security/security-events";
import { getSession } from "@/lib/session";

const schema = z.object({ email: z.string().trim().min(5).max(160) });

/**
 * Compte connecté sans vraie adresse (TikTok, téléphone) : envoie un code à
 * l'e-mail choisi. La réponse ne dit pas si un compte existe déjà avec cet
 * e-mail : on ne le révèle qu'une fois le code validé.
 */
export async function POST(req: Request) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: "Non authentifié" }, { status: 401 });
  }

  const parsed = schema.safeParse(await req.json().catch(() => null));
  const email = parsed.success ? normalizeClaimEmail(parsed.data.email) : null;
  if (!email) {
    return NextResponse.json(
      { error: "E-mail invalide", code: "EMAIL_INVALID" },
      { status: 400 },
    );
  }

  const user = await withDbRetry(() =>
    prisma.user.findUnique({
      where: { id: session.user.id },
      select: { id: true, name: true, email: true },
    }),
  );
  if (!user) {
    return NextResponse.json({ error: "Non authentifié" }, { status: 401 });
  }
  if (hasRealEmail(user.email)) {
    return NextResponse.json(
      { error: "Ton compte a déjà un e-mail", code: "EMAIL_ALREADY_SET" },
      { status: 409 },
    );
  }

  const limited = await takePasswordResetRate(
    req,
    "request",
    `email-claim:${user.id}`,
  );
  if (!limited.allowed) return passwordResetRateLimited(limited);

  const code = generateOtpCode();
  const otpId = emailClaimIdentifier(user.id);
  const attemptsId = emailClaimAttemptsIdentifier(user.id);
  await withDbRetry(() =>
    prisma.$transaction(async (tx) => {
      await tx.verification.deleteMany({
        where: { identifier: { in: [otpId, attemptsId] } },
      });
      await tx.verification.create({
        data: {
          identifier: otpId,
          value: encodeClaim(hashOtp(code), email),
          expiresAt: expiresAtFromNow(EMAIL_CLAIM_CODE_TTL_MINUTES),
        },
      });
    }),
  );

  try {
    await sendDirectEmail({
      to: email,
      subject: "ShipShop — vérifie ton e-mail",
      title: "Code de vérification",
      text:
        `ShipShop — vérification de l'e-mail\n\n` +
        `Bonjour ${user.name},\n` +
        `Ton code est : ${code}\n` +
        `Il expire dans ${EMAIL_CLAIM_CODE_TTL_MINUTES} minutes.\n\n` +
        `Si tu n'as rien demandé, ignore ce message.`,
    });
  } catch {
    logSecurityEvent({
      type: "email_claim_send_failed",
      severity: "moderate",
      endpoint: "/api/account/email-claim/request",
      method: "POST",
      userId: user.id,
      detail: {},
    });
    return NextResponse.json(
      { error: "E-mail non envoyé, réessaie", code: "SEND_FAILED" },
      { status: 502 },
    );
  }

  return NextResponse.json({
    sent: true,
    expiresInMinutes: EMAIL_CLAIM_CODE_TTL_MINUTES,
  });
}
