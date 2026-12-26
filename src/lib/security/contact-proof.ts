/**
 * Preuve avant de changer une coordonnée : le mot de passe actuel. Un compte
 * sans mot de passe (Google, TikTok…) reçoit un code sur ses coordonnées
 * actuelles. Le code seul ne remplace jamais un mot de passe existant : il
 * arriverait sur le téléphone volé.
 */
import { verifyPassword } from "better-auth/crypto";
import { NextResponse } from "next/server";
import { sendSecurityCode } from "@/lib/messaging/security-code";
import {
  expiresAtFromNow,
  generateOtpCode,
  hashOtp,
  parseAttemptCount,
  registerOtpFailure,
} from "@/lib/password-reset";
import { prisma, withDbRetry } from "@/lib/prisma";
import { takeDistributedRateLimit } from "@/lib/security/rate-limit";
import { logSecurityEvent } from "@/lib/security/security-events";

const WINDOW_MS = 15 * 60_000;
const codeId = (userId: string) => `contact-change:${userId}`;
const attemptsId = (userId: string) => `contact-change-attempts:${userId}`;

export type ContactProof = { currentPassword?: unknown; securityCode?: unknown };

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
    : await takeCode(userId, given.trim());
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
async function takeCode(userId: string, code: string) {
  return withDbRetry(() =>
    prisma.$transaction(async (tx) => {
      const row = await tx.verification.findFirst({
        where: { identifier: codeId(userId) },
        orderBy: { createdAt: "desc" },
      });
      if (!row || row.expiresAt.getTime() < Date.now()) return false;
      const both = { identifier: { in: [codeId(userId), attemptsId(userId)] } };
      if (row.value === hashOtp(code)) {
        // Un seul gagnant si deux demandes arrivent ensemble.
        const used = await tx.verification.deleteMany({ where: { id: row.id } });
        await tx.verification.deleteMany({ where: both });
        return used.count === 1;
      }
      const tries = await tx.verification.findFirst({ where: { identifier: attemptsId(userId) } });
      const next = registerOtpFailure(parseAttemptCount(tries?.value));
      if (next.invalidate) await tx.verification.deleteMany({ where: both });
      else if (tries) {
        await tx.verification.update({ where: { id: tries.id }, data: { value: String(next.attempts) } });
      } else {
        await tx.verification.create({
          data: { identifier: attemptsId(userId), value: String(next.attempts), expiresAt: row.expiresAt },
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
  const limit = await takeDistributedRateLimit(`contact-code:${userId}`, 5, WINDOW_MS);
  if (!limit.allowed) {
    return refusal(429, "RATE_LIMITED", "Trop de demandes. Réessayez plus tard.", "code");
  }
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { name: true, email: true, phone: true },
  });
  if (!user) return NextResponse.json({ error: "Non authentifié" }, { status: 401 });
  const code = generateOtpCode();
  await prisma.$transaction([
    prisma.verification.deleteMany({
      where: { identifier: { in: [codeId(userId), attemptsId(userId)] } },
    }),
    prisma.verification.create({
      data: { identifier: codeId(userId), value: hashOtp(code), expiresAt: expiresAtFromNow() },
    }),
  ]);
  const delivery = await sendSecurityCode({
    phone: user.phone,
    email: user.email,
    subject: "ShipShop — code de vérification",
    title: "Modification de vos coordonnées",
    text:
      `ShipShop — code de vérification\n\nBonjour ${user.name},\nTon code est : ${code}\n` +
      `Il sert à modifier ton numéro ou ton e-mail. Ne le donne à personne.`,
    code,
  });
  if (!delivery.sent.length) {
    return refusal(503, "CODE_NOT_SENT", "Le code n'a pas pu être envoyé. Réessayez.", "code");
  }
  return NextResponse.json({ sent: true });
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
    subject: "ShipShop — coordonnées modifiées",
    title: "Coordonnées modifiées",
    text:
      `Bonjour ${previous.name},\nLe numéro ou l'e-mail de ton compte ShipShop vient d'être modifié.\n` +
      `Si ce n'est pas toi, contacte le support tout de suite.`,
  });
}
