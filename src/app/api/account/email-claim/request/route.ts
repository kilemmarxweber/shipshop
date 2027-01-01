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
import { runInBackground } from "@/lib/background";
import { essentialEmailReady, sendDirectEmail } from "@/lib/messaging/direct";
import { expiresAtFromNow, generateOtpCode, hashOtp } from "@/lib/password-reset";
import {
  passwordResetRateLimited,
  takePasswordResetRate,
} from "@/lib/password-reset-rate";
import { prisma, withDbRetry } from "@/lib/prisma";
import { logSecurityEvent } from "@/lib/security/security-events";
import { getSession } from "@/lib/session";
import { refuseWithoutContactProof } from "@/lib/security/contact-proof";
import { hasReachableContact } from "@/lib/security/contact-rules";
import { refusePendingPasswordChange } from "@/lib/security/money-access";

const schema = z.object({
  email: z.string().trim().min(5).max(160),
  currentPassword: z.string().max(128).optional(),
  securityCode: z.string().max(12).optional(),
});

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
      select: { id: true, name: true, email: true, phone: true },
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

  const pending = await refusePendingPasswordChange(user.id);
  if (pending) return pending;
  // Ajouter un e-mail ouvre un second moyen de récupérer le compte.
  if (hasReachableContact(user)) {
    const refused = await refuseWithoutContactProof(user.id, parsed.data!);
    if (refused) return refused;
  }

  // Seule vérification faite avant de répondre : l'envoi part ensuite en
  // arrière-plan, son échec ne peut plus être annoncé ici.
  if (!essentialEmailReady()) {
    console.error("[email-claim] SMTP non configuré : aucun code ne peut partir");
    return NextResponse.json(
      {
        error:
          "L'envoi d'e-mails n'est pas encore activé sur Kuetu Shop. Réessaie plus tard.",
        code: "EMAIL_UNAVAILABLE",
      },
      { status: 503 },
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
  const stored = encodeClaim(hashOtp(code), email);
  await withDbRetry(() =>
    prisma.$transaction(async (tx) => {
      await tx.verification.deleteMany({
        where: { identifier: { in: [otpId, attemptsId] } },
      });
      await tx.verification.create({
        data: {
          identifier: otpId,
          value: stored,
          expiresAt: expiresAtFromNow(EMAIL_CLAIM_CODE_TTL_MINUTES),
        },
      });
    }),
  );

  runInBackground("code e-mail", async () => {
    try {
      await sendDirectEmail({
        to: email,
        subject: "Kuetu Shop — vérifie ton e-mail",
        title: "Code de vérification",
        text:
          `Kuetu Shop — vérification de l'e-mail\n\n` +
          `Bonjour ${user.name},\n` +
          `Ton code est : ${code}\n` +
          `Il expire dans ${EMAIL_CLAIM_CODE_TTL_MINUTES} minutes.\n\n` +
          `Si tu n'as rien demandé, ignore ce message.`,
        code,
        tone: "warning",
        essential: true,
      });
    } catch (cause) {
      const reason = cause instanceof Error ? cause.message : String(cause);
      console.error(`[email-claim] envoi à ${email} échoué : ${reason}`);
      logSecurityEvent({
        type: "email_claim_send_failed",
        severity: "moderate",
        endpoint: "/api/account/email-claim/request",
        method: "POST",
        userId: user.id,
        detail: { reason: reason.slice(0, 200) },
      });
      // Code jamais parti : on l'efface, sauf si un nouveau l'a remplacé.
      await prisma.verification
        .deleteMany({ where: { identifier: otpId, value: stored } })
        .catch(() => undefined);
    }
  });

  return NextResponse.json({
    sent: true,
    expiresInMinutes: EMAIL_CLAIM_CODE_TTL_MINUTES,
  });
}
