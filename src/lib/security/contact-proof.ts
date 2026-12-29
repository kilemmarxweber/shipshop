/**
 * Preuve avant de changer une coordonnée : le mot de passe actuel. Un compte
 * sans mot de passe (Google, TikTok…) reçoit un code sur ses coordonnées
 * actuelles. Le code seul ne remplace jamais un mot de passe existant : il
 * arriverait sur le téléphone volé.
 */
import { verifyPassword } from "better-auth/crypto";
import { NextResponse } from "next/server";
import { hasRealEmail } from "@/lib/email-claim";
import { sendSecurityCode } from "@/lib/messaging/security-code";
import {
  expiresAtFromNow,
  generateOtpCode,
  hashOtp,
  parseAttemptCount,
  passwordResetTtlMinutes,
  registerOtpFailure,
} from "@/lib/password-reset";
import { prisma, withDbRetry } from "@/lib/prisma";
import { reachablePhone } from "@/lib/phone";
import { takeDistributedRateLimit } from "@/lib/security/rate-limit";
import { logSecurityEvent } from "@/lib/security/security-events";
import { maskEmail } from "@/lib/social-link";

const WINDOW_MS = 15 * 60_000;
/** Codes distincts : un code de coordonnées ne sert pas au PIN, et inversement. */
type Scope = "contact-change" | "pin-proof";
const codeId = (scope: Scope, userId: string) => `${scope}:${userId}`;
const attemptsId = (scope: Scope, userId: string) => `${scope}-attempts:${userId}`;

export type ContactProof = { currentPassword?: unknown; securityCode?: unknown };

export const hasPassword = async (userId: string) => Boolean(await passwordHash(userId));

async function passwordHash(userId: string) {
  const account = await withDbRetry(() =>
    prisma.account.findFirst({
      where: { userId, providerId: "credential" },
      select: { password: true },
    }),
  );
  return account?.password ?? null;
}

function refusal(status: number, code: string, error: string, method: "password" | "code") {
  return NextResponse.json({ error, code, method }, { status });
}

/** Null : preuve acceptée. Sinon la réponse à renvoyer. */
export async function refuseWithoutContactProof(userId: string, proof: ContactProof) {
  const hash = await passwordHash(userId);
  const method = hash ? "password" : "code";
  const given = hash ? proof.currentPassword : proof.securityCode;
  if (typeof given !== "string" || !given) {
    return refusal(
      403,
      "CONTACT_PROOF_REQUIRED",
      hash
        ? "Confirmez votre mot de passe pour modifier le numéro ou l'e-mail (mettez l'application à jour, ou passez par le site)"
        : "Un code de vérification est nécessaire pour modifier le numéro ou l'e-mail (mettez l'application à jour, ou passez par le site)",
      method,
    );
  }
  const limit = await takeDistributedRateLimit(`contact-proof:${userId}`, 10, WINDOW_MS);
  if (!limit.allowed) {
    return refusal(429, "RATE_LIMITED", "Trop d'essais. Réessayez plus tard.", method);
  }
  const ok = hash
    ? await verifyPassword({ hash, password: given })
    : await takeCode("contact-change", userId, given.trim());
  if (ok) return null;
  logSecurityEvent({ type: "contact_proof_failed", severity: "moderate", userId });
  return refusal(
    400,
    "CONTACT_PROOF_INVALID",
    hash ? "Mot de passe incorrect" : "Code incorrect ou expiré",
    method,
  );
}

/** Vérifie et consomme le code ; détruit après trop d'essais. */
async function takeCode(scope: Scope, userId: string, code: string) {
  return withDbRetry(() =>
    prisma.$transaction(async (tx) => {
      const row = await tx.verification.findFirst({
        where: { identifier: codeId(scope, userId) },
        orderBy: { createdAt: "desc" },
      });
      if (!row || row.expiresAt.getTime() < Date.now()) return false;
      const both = { identifier: { in: [codeId(scope, userId), attemptsId(scope, userId)] } };
      if (row.value === hashOtp(code)) {
        // Un seul gagnant si deux demandes arrivent ensemble.
        const used = await tx.verification.deleteMany({ where: { id: row.id } });
        await tx.verification.deleteMany({ where: both });
        return used.count === 1;
      }
      const tries = await tx.verification.findFirst({ where: { identifier: attemptsId(scope, userId) } });
      const next = registerOtpFailure(parseAttemptCount(tries?.value));
      if (next.invalidate) await tx.verification.deleteMany({ where: both });
      else if (tries) {
        await tx.verification.update({ where: { id: tries.id }, data: { value: String(next.attempts) } });
      } else {
        await tx.verification.create({
          data: { identifier: attemptsId(scope, userId), value: String(next.attempts), expiresAt: row.expiresAt },
        });
      }
      return false;
    }),
  );
}

/** Code pour un compte sans mot de passe, envoyé aux coordonnées actuelles. */
export async function sendContactCode(userId: string) {
  if (await passwordHash(userId)) {
    return refusal(409, "USE_PASSWORD", "Confirmez avec votre mot de passe", "password");
  }
  return sendCode("contact-change", userId, {
    title: "Modification de vos coordonnées",
    purpose: "modifier ton numéro ou ton e-mail",
    byEmail: false,
  });
}

async function sendCode(
  scope: Scope,
  userId: string,
  /** `byEmail` : le téléphone ne sert que si l'e-mail manque ou n'est pas parti. */
  input: { title: string; purpose: string; byEmail: boolean },
) {
  const limit = await takeDistributedRateLimit(`${scope}-send:${userId}`, 5, WINDOW_MS);
  if (!limit.allowed) {
    return refusal(429, "RATE_LIMITED", "Trop de demandes. Réessayez plus tard.", "code");
  }
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { name: true, email: true, phone: true },
  });
  if (!user) return NextResponse.json({ error: "Non authentifié" }, { status: 401 });
  const code = generateOtpCode();
  const minutes = passwordResetTtlMinutes();
  await prisma.$transaction([
    prisma.verification.deleteMany({
      where: { identifier: { in: [codeId(scope, userId), attemptsId(scope, userId)] } },
    }),
    prisma.verification.create({
      data: { identifier: codeId(scope, userId), value: hashOtp(code), expiresAt: expiresAtFromNow(minutes) },
    }),
  ]);
  const message = {
    subject: "Kwetu Shop — code de vérification",
    title: input.title,
    text:
      `Kwetu Shop — code de vérification\n\nBonjour ${user.name},\nTon code est : ${code}\n` +
      `Il sert à ${input.purpose} et expire dans ${minutes} minutes. Ne le donne à personne.`,
    code,
  };
  const emailOnly = input.byEmail && hasRealEmail(user.email);
  let delivery = await sendSecurityCode({
    ...message,
    phone: emailOnly ? null : user.phone,
    email: user.email,
  });
  if (!delivery.sent.length && emailOnly && reachablePhone(user.phone)) {
    delivery = await sendSecurityCode({ ...message, phone: user.phone, email: null });
  }
  if (!delivery.sent.length) {
    return refusal(503, "CODE_NOT_SENT", "Le code n'a pas pu être envoyé. Réessayez.", "code");
  }
  return NextResponse.json({
    sent: true,
    expiresInMinutes: minutes,
    /** Affiché à l'écran : adresse masquée, ou null si le code est parti au téléphone. */
    email: delivery.sent.includes("email") ? maskEmail(user.email) : null,
  });
}

/** Où part le code du PIN : l'e-mail du compte, sinon son téléphone. */
export async function pinCodeBy(userId: string) {
  const user = await withDbRetry(() =>
    prisma.user.findUnique({ where: { id: userId }, select: { email: true } }),
  );
  return hasRealEmail(user?.email) ? ("email" as const) : ("phone" as const);
}

/** Code pour le PIN, par e-mail : création sans mot de passe, ou PIN oublié. */
export async function sendPinCode(userId: string, purpose: "create" | "reset") {
  if (purpose === "create" && (await passwordHash(userId))) {
    return refusal(409, "USE_PASSWORD", "Confirmez avec votre mot de passe", "password");
  }
  return sendCode("pin-proof", userId, {
    title: "Code PIN du portefeuille",
    purpose: purpose === "create" ? "créer le code PIN de ton portefeuille" : "réinitialiser ton code PIN",
    byEmail: true,
  });
}

/**
 * Preuve du titulaire avant de poser un PIN. Création : mot de passe, ou code
 * pour un compte sans mot de passe. PIN oublié (`withCode`) : les deux.
 */
export async function refuseWithoutPinProof(
  userId: string,
  proof: ContactProof,
  { withCode }: { withCode: boolean },
) {
  const hash = await passwordHash(userId);
  const needCode = withCode || !hash;
  const password = typeof proof.currentPassword === "string" ? proof.currentPassword : "";
  const code = typeof proof.securityCode === "string" ? proof.securityCode.trim() : "";
  if (hash && !password) {
    return refusal(403, "OWNER_PROOF_REQUIRED", "Confirmez votre mot de passe", "password");
  }
  if (needCode && !code) {
    return refusal(403, "OWNER_PROOF_REQUIRED", "Entrez le code de vérification reçu", "code");
  }
  const limit = await takeDistributedRateLimit(`pin-proof:${userId}`, 10, WINDOW_MS);
  if (!limit.allowed) {
    return refusal(429, "RATE_LIMITED", "Trop d'essais. Réessayez plus tard.", hash ? "password" : "code");
  }
  // Le mot de passe d'abord : un mauvais mot de passe ne consomme pas le code.
  if (hash && !(await verifyPassword({ hash, password }))) {
    logSecurityEvent({ type: "pin_proof_failed", severity: "moderate", userId });
    return refusal(400, "OWNER_PROOF_INVALID", "Mot de passe incorrect", "password");
  }
  if (needCode && !(await takeCode("pin-proof", userId, code))) {
    logSecurityEvent({ type: "pin_proof_failed", severity: "moderate", userId });
    return refusal(400, "OWNER_PROOF_INVALID", "Code incorrect ou expiré", "code");
  }
  return null;
}

/** Prévient l'ancienne adresse et l'ancien numéro : seul moyen de s'en apercevoir. */
export async function noticeContactChange(previous: {
  name: string;
  email: string | null;
  phone: string | null;
}) {
  await sendSecurityCode({
    phone: previous.phone,
    email: previous.email,
    subject: "Kwetu Shop — coordonnées modifiées",
    title: "Coordonnées modifiées",
    text:
      `Bonjour ${previous.name},\nLe numéro ou l'e-mail de ton compte Kwetu Shop vient d'être modifié.\n` +
      `Si ce n'est pas toi, contacte le support tout de suite.`,
  });
}
