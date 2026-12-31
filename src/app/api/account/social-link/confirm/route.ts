import { verifyPassword } from "better-auth/crypto";
import { NextResponse } from "next/server";
import { z } from "zod";

import { auth } from "@/lib/auth";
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
import { logSecurityEvent } from "@/lib/security/security-events";
import {
  LINK_PROVIDER_LABEL,
  canQuickLink,
  isTicket,
  readSocialLink,
  socialLinkAttemptsIdentifier,
  socialLinkIdentifier,
} from "@/lib/social-link";

const ticket = z.string().refine(isTicket);
const schema = z.discriminatedUnion("method", [
  z.object({ ticket, method: z.literal("quick") }),
  z.object({
    ticket,
    method: z.literal("code"),
    code: z
      .string()
      .trim()
      .regex(/^\d{6}$/),
  }),
  z.object({
    ticket,
    method: z.literal("password"),
    password: z.string().min(1).max(200),
  }),
]);

function fail(status: number, code: string, error: string) {
  return NextResponse.json({ error, code }, { status });
}

const expired = () =>
  fail(410, "LINK_EXPIRED", "Ce lien a expiré : reconnecte-toi pour réessayer.");

/** Mauvais code / mot de passe : au 5e essai le ticket est détruit. */
async function registerFailure(value: string, expiresAt: Date) {
  const id = socialLinkIdentifier(value);
  const attemptsId = socialLinkAttemptsIdentifier(value);
  return withDbRetry(() =>
    prisma.$transaction(async (tx) => {
      const attempt = await tx.verification.findFirst({
        where: { identifier: attemptsId },
        select: { id: true, value: true },
      });
      const next = registerOtpFailure(parseAttemptCount(attempt?.value));
      if (next.invalidate) {
        await tx.verification.deleteMany({
          where: { identifier: { in: [id, attemptsId] } },
        });
        return true;
      }
      if (attempt) {
        await tx.verification.update({
          where: { id: attempt.id },
          data: { value: String(next.attempts) },
        });
      } else {
        await tx.verification.create({
          data: { identifier: attemptsId, value: String(next.attempts), expiresAt },
        });
      }
      return false;
    }),
  );
}

/**
 * Relie Google/Facebook au compte existant une fois la preuve donnée, puis
 * ouvre une session dessus. Preuves acceptées :
 * - quick : adresse vérifiée par Google ET par le compte Kuetu Shop ;
 * - code : code reçu sur l'e-mail du compte ;
 * - password : mot de passe du compte.
 */
export async function POST(req: Request) {
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return fail(400, "INVALID_INPUT", "Requête invalide");
  }
  const body = parsed.data;

  const found = await readSocialLink(body.ticket);
  if (!found) return expired();
  const { link } = found;

  const limited = await takePasswordResetRate(
    req,
    "confirm",
    `social-link:${link.userId}`,
  );
  if (!limited.allowed) return passwordResetRateLimited(limited);

  const user = await withDbRetry(() =>
    prisma.user.findUnique({
      where: { id: link.userId },
      select: { id: true, email: true, emailVerified: true },
    }),
  );
  if (!user) return expired();

  let proven = false;
  if (body.method === "quick") {
    if (!canQuickLink(link, user)) {
      return fail(
        403,
        "PROOF_REQUIRED",
        "Confirme avec un code par e-mail ou ton mot de passe.",
      );
    }
    proven = true;
  } else if (body.method === "code") {
    proven = Boolean(link.codeHash) && link.codeHash === hashOtp(body.code);
  } else {
    const credential = await withDbRetry(() =>
      prisma.account.findFirst({
        where: { userId: user.id, providerId: "credential" },
        select: { password: true },
      }),
    );
    proven = credential?.password
      ? await verifyPassword({ hash: credential.password, password: body.password })
      : false;
  }

  if (!proven) {
    if (await registerFailure(body.ticket, found.expiresAt)) return expired();
    return body.method === "password"
      ? fail(400, "PASSWORD_INVALID", "Mot de passe incorrect")
      : fail(400, "OTP_INVALID", "Code incorrect");
  }

  // Usage unique : deux validations simultanées n'en gagnent qu'une.
  const consumed = await withDbRetry(() =>
    prisma.verification.deleteMany({ where: { id: found.rowId } }),
  );
  if (consumed.count === 0) return expired();
  await prisma.verification
    .deleteMany({
      where: { identifier: socialLinkAttemptsIdentifier(body.ticket) },
    })
    .catch(() => undefined);

  const label = LINK_PROVIDER_LABEL[link.providerId];
  const existing = await withDbRetry(() =>
    prisma.account.findUnique({
      where: {
        providerId_accountId: {
          providerId: link.providerId,
          accountId: link.accountId,
        },
      },
      select: { userId: true },
    }),
  );
  if (existing && existing.userId !== user.id) {
    return fail(
      409,
      "PROVIDER_ALREADY_LINKED",
      `Ce compte ${label} est déjà relié à un autre compte Kuetu Shop.`,
    );
  }

  const ctx = await auth.$context;
  if (!existing) {
    await ctx.internalAdapter.linkAccount({
      providerId: link.providerId,
      accountId: link.accountId,
      userId: user.id,
    });
  }

  // L'adresse est désormais prouvée (code reçu, ou certifiée par Google).
  const sameEmail = user.email.trim().toLowerCase() === link.email;
  const mailboxProven =
    sameEmail && (body.method === "code" || link.providerEmailVerified);
  if (mailboxProven && !user.emailVerified) {
    await withDbRetry(() =>
      prisma.$transaction([
        prisma.user.update({
          where: { id: user.id },
          data: { emailVerified: true },
        }),
        // Adresse jamais vérifiée jusqu'ici : les sessions ouvertes avant
        // n'étaient peut-être pas celles du titulaire de la boîte mail.
        ...(body.method === "password"
          ? []
          : [prisma.session.deleteMany({ where: { userId: user.id } })]),
      ]),
    );
  }

  const fresh = await ctx.internalAdapter.createSession(user.id);
  logSecurityEvent({
    type: "social_link_confirmed",
    severity: "low",
    endpoint: "/api/account/social-link/confirm",
    method: "POST",
    userId: user.id,
    detail: { provider: link.providerId, proof: body.method },
  });

  return NextResponse.json({
    status: "linked",
    provider: link.providerId,
    token: fresh.token,
  });
}
