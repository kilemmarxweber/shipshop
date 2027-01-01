import { NextResponse } from "next/server";
import { z } from "zod";

import { runInBackground } from "@/lib/background";
import { essentialEmailReady, sendDirectEmail } from "@/lib/messaging/direct";
import { generateOtpCode, hashOtp } from "@/lib/password-reset";
import {
  passwordResetRateLimited,
  takePasswordResetRate,
} from "@/lib/password-reset-rate";
import { prisma, withDbRetry } from "@/lib/prisma";
import { logSecurityEvent } from "@/lib/security/security-events";
import {
  LINK_PROVIDER_LABEL,
  isTicket,
  maskEmail,
  readSocialLink,
  socialLinkAttemptsIdentifier,
} from "@/lib/social-link";

const schema = z.object({ ticket: z.string().refine(isTicket) });

/**
 * Envoie un code à l'e-mail du compte existant : le recevoir prouve que ce
 * compte est le tien, Google/Facebook pourra alors y être relié.
 */
export async function POST(req: Request) {
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Lien invalide", code: "LINK_INVALID" },
      { status: 400 },
    );
  }
  const { ticket } = parsed.data;

  const found = await readSocialLink(ticket);
  const user = found
    ? await withDbRetry(() =>
        prisma.user.findUnique({
          where: { id: found.link.userId },
          select: { id: true, name: true, email: true },
        }),
      )
    : null;
  if (!found || !user) {
    return NextResponse.json(
      {
        error: "Ce lien a expiré : reconnecte-toi pour réessayer.",
        code: "LINK_EXPIRED",
      },
      { status: 410 },
    );
  }

  if (!essentialEmailReady()) {
    console.error("[social-link] SMTP non configuré : aucun code ne peut partir");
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
    `social-link:${user.id}`,
  );
  if (!limited.allowed) return passwordResetRateLimited(limited);

  const code = generateOtpCode();
  // Le code s'éteint avec le lien, ouvert avant cet envoi.
  const expiresInSeconds = Math.max(0, Math.floor((found.expiresAt.getTime() - Date.now()) / 1000));
  await withDbRetry(() =>
    prisma.$transaction([
      prisma.verification.update({
        where: { id: found.rowId },
        data: {
          value: JSON.stringify({ ...found.link, codeHash: hashOtp(code) }),
        },
      }),
      prisma.verification.deleteMany({
        where: { identifier: socialLinkAttemptsIdentifier(ticket) },
      }),
    ]),
  );

  const label = LINK_PROVIDER_LABEL[found.link.providerId];
  // Envoi après la réponse : l'app passe à l'écran du code sans attendre SMTP.
  runInBackground("code liaison réseau", async () => {
    try {
      await sendDirectEmail({
        to: user.email,
        subject: `Kuetu Shop — relier ${label} à ton compte`,
        title: "Code de connexion",
        text:
          `Kuetu Shop — relier ${label}\n\n` +
          `Bonjour ${user.name},\n` +
          `Ton code pour relier ${label} à ton compte Kuetu Shop : ${code}\n` +
          `Il expire dans ${Math.max(1, Math.ceil(expiresInSeconds / 60))} minutes.\n\n` +
          `Si tu n'as rien demandé, ignore ce message : sans ce code, rien n'est relié.`,
        code,
        tone: "warning",
        essential: true,
      });
    } catch (cause) {
      const reason = cause instanceof Error ? cause.message : String(cause);
      console.error(`[social-link] envoi échoué : ${reason}`);
      logSecurityEvent({
        type: "social_link_send_failed",
        severity: "moderate",
        endpoint: "/api/account/social-link/request",
        method: "POST",
        userId: user.id,
        detail: { provider: found.link.providerId, reason: reason.slice(0, 200) },
      });
    }
  });

  return NextResponse.json({
    sent: true,
    emailHint: maskEmail(user.email),
    expiresInSeconds,
  });
}
