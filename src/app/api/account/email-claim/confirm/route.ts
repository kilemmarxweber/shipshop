import { recordContactChange } from "@/lib/security/contact-review";
import { NextResponse } from "next/server";
import { z } from "zod";

import { auth } from "@/lib/auth";
import {
  decodeClaim,
  emailClaimAttemptsIdentifier,
  emailClaimIdentifier,
  hasRealEmail,
  isPlaceholderEmail,
} from "@/lib/email-claim";
import {
  hashOtp,
  parseAttemptCount,
  registerOtpFailure,
} from "@/lib/password-reset";
import {
  passwordResetRateLimited,
  takePasswordResetRate,
} from "@/lib/password-reset-rate";
import { prisma, withDbRetry } from "@/lib/prisma";
import { closeReview, needsReview } from "@/lib/security/account-review";
import { CONTACT_REVIEW_MESSAGE, sendContactToReview } from "@/lib/security/account-review-actions";
import { logSecurityEvent } from "@/lib/security/security-events";
import { getSession } from "@/lib/session";

const schema = z.object({
  code: z
    .string()
    .trim()
    .regex(/^\d{6}$/),
});

function fail(status: number, code: string, error: string) {
  return NextResponse.json({ error, code }, { status });
}

/** Le compte social a-t-il déjà une activité qu'une fusion ferait perdre ? */
async function hasActivity(userId: string) {
  const [orders, shops, wallet] = await Promise.all([
    prisma.order.count({ where: { buyerId: userId } }),
    prisma.shop.count({ where: { ownerUserId: userId } }),
    prisma.wallet.findUnique({
      where: { userId },
      select: { balanceCents: true, usdCents: true, cdfCents: true, kwCents: true },
    }),
  ]);
  const money = wallet
    ? wallet.balanceCents + wallet.usdCents + wallet.cdfCents + wallet.kwCents
    : 0;
  return orders > 0 || shops > 0 || money !== 0;
}

/**
 * Valide le code reçu par e-mail.
 * - E-mail libre : il devient l'e-mail (vérifié) du compte connecté, après
 *   validation d'un admin si le code PIN a changé il y a moins de 48 h.
 * - E-mail d'un compte existant : le code prouve qu'il t'appartient ; les
 *   connexions sociales (TikTok…) sont rattachées à ce compte et une session
 *   est ouverte dessus. Le compte social, vide, est supprimé.
 */
export async function POST(req: Request) {
  const session = await getSession();
  if (!session) return fail(401, "UNAUTHENTICATED", "Non authentifié");
  const me = session.user.id;

  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return fail(400, "OTP_INVALID", "Code invalide");

  const limited = await takePasswordResetRate(
    req,
    "confirm",
    `email-claim:${me}`,
  );
  if (!limited.allowed) return passwordResetRateLimited(limited);

  const otpId = emailClaimIdentifier(me);
  const attemptsId = emailClaimAttemptsIdentifier(me);
  const codeHash = hashOtp(parsed.data.code);

  const gate = await withDbRetry(() =>
    prisma.$transaction(async (tx) => {
      const row = await tx.verification.findFirst({
        where: { identifier: otpId },
        orderBy: { createdAt: "desc" },
        select: { value: true, expiresAt: true },
      });
      const claim = row ? decodeClaim(row.value) : null;
      if (!row || !claim) return { state: "expired" as const };
      if (row.expiresAt.getTime() < Date.now()) {
        await tx.verification.deleteMany({
          where: { identifier: { in: [otpId, attemptsId] } },
        });
        return { state: "expired" as const };
      }
      if (claim.codeHash !== codeHash) {
        const attempt = await tx.verification.findFirst({
          where: { identifier: attemptsId },
          select: { id: true, value: true },
        });
        const next = registerOtpFailure(parseAttemptCount(attempt?.value));
        if (next.invalidate) {
          await tx.verification.deleteMany({
            where: { identifier: { in: [otpId, attemptsId] } },
          });
          return { state: "expired" as const };
        }
        if (attempt) {
          await tx.verification.update({
            where: { id: attempt.id },
            data: { value: String(next.attempts) },
          });
        } else {
          await tx.verification.create({
            data: {
              identifier: attemptsId,
              value: String(next.attempts),
              expiresAt: row.expiresAt,
            },
          });
        }
        return { state: "invalid" as const };
      }
      await tx.verification.deleteMany({
        where: { identifier: { in: [otpId, attemptsId] } },
      });
      return { state: "ok" as const, email: claim.email };
    }),
  );

  if (gate.state === "expired") {
    return fail(400, "OTP_EXPIRED", "Code expiré, demande un nouveau code");
  }
  if (gate.state === "invalid") return fail(400, "OTP_INVALID", "Code incorrect");
  const email = gate.email;

  const current = await withDbRetry(() =>
    prisma.user.findUnique({ where: { id: me }, select: { name: true, email: true, phone: true } }),
  );
  if (!current) return fail(401, "UNAUTHENTICATED", "Non authentifié");
  if (hasRealEmail(current.email)) {
    return fail(409, "EMAIL_ALREADY_SET", "Ton compte a déjà un e-mail");
  }

  const target = await withDbRetry(() =>
    prisma.user.findFirst({
      where: { email, NOT: { id: me } },
      select: { id: true },
    }),
  );

  // E-mail libre : on l'attache au compte connecté.
  if (!target) {
    if (await needsReview(me, "contact", current)) {
      await sendContactToReview(me, { email, emailVerified: true });
      return NextResponse.json({ status: "review", email, message: CONTACT_REVIEW_MESSAGE });
    }
    await withDbRetry(() =>
      prisma.user.update({
        where: { id: me },
        data: { email, emailVerified: true },
      }),
    );
    await closeReview(me, "contact");
    await recordContactChange({
      userId: me,
      name: current.name,
      before: current,
      after: { phone: current.phone, email },
      proof: "email_code",
    });
    return NextResponse.json({ status: "updated", email });
  }

  // Fusion réservée aux comptes ouverts par un réseau social (e-mail fictif) :
  // un compte téléphone perdrait sa connexion par numéro.
  if (!isPlaceholderEmail(current.email)) {
    return fail(409, "EMAIL_TAKEN", "Cet e-mail est déjà utilisé par un autre compte");
  }

  // E-mail d'un compte existant : rattacher les connexions sociales.
  if (await withDbRetry(() => hasActivity(me))) {
    return fail(
      409,
      "MERGE_BLOCKED",
      "Ce compte a déjà des commandes, une boutique ou un solde : contacte le support pour le fusionner.",
    );
  }

  const [mine, theirs] = await withDbRetry(() =>
    Promise.all([
      prisma.account.findMany({
        where: { userId: me, providerId: { not: "credential" } },
        select: { id: true, providerId: true, accountId: true },
      }),
      prisma.account.findMany({
        where: { userId: target.id },
        select: { providerId: true, accountId: true },
      }),
    ]),
  );
  const clash = mine.find((acc) =>
    theirs.some(
      (row) => row.providerId === acc.providerId && row.accountId !== acc.accountId,
    ),
  );
  if (clash) {
    return fail(
      409,
      "PROVIDER_ALREADY_LINKED",
      `Un autre compte ${clash.providerId} est déjà lié à cet e-mail.`,
    );
  }

  await withDbRetry(() =>
    prisma.$transaction([
      prisma.account.updateMany({
        where: { id: { in: mine.map((acc) => acc.id) } },
        data: { userId: target.id },
      }),
      prisma.user.update({
        where: { id: target.id },
        data: { emailVerified: true },
      }),
      prisma.session.deleteMany({ where: { userId: me } }),
    ]),
  );
  // Compte social désormais vide : on le retire (sans bloquer la fusion).
  await prisma.user.delete({ where: { id: me } }).catch(() => undefined);

  const ctx = await auth.$context;
  const fresh = await ctx.internalAdapter.createSession(target.id);
  logSecurityEvent({
    type: "email_claim_merged",
    severity: "low",
    endpoint: "/api/account/email-claim/confirm",
    method: "POST",
    userId: target.id,
    detail: { providers: mine.map((acc) => acc.providerId) },
  });

  return NextResponse.json({ status: "merged", email, token: fresh.token });
}
