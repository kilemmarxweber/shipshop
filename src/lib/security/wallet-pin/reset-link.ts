/**
 * Lien « annuler la demande » envoyé quand un nouveau PIN est demandé. Il est
 * propre au compte et sert sans connexion : il ne peut que garder l'ancien
 * code. Seul le dernier lien vaut, jusqu'à l'activation du nouveau PIN.
 */
import { createHash, randomBytes } from "node:crypto";
import { publicAppUrl } from "@/lib/email/email-layout";
import { prisma, withDbRetry } from "@/lib/prisma";

const PREFIX = "pin-reset-cancel:";
const identifierOf = (token: string) => PREFIX + createHash("sha256").update(token).digest("hex");

const linksOf = (userId: string) => ({ identifier: { startsWith: PREFIX }, value: userId });

/** Bouton de l'alerte. Sans lien, elle part quand même : on annule aussi dans le portefeuille. */
export async function createCancelLink(userId: string, expiresAt: Date) {
  const token = randomBytes(24).toString("base64url");
  try {
    await withDbRetry(() =>
      prisma.$transaction([
        prisma.verification.deleteMany({ where: linksOf(userId) }),
        prisma.verification.create({ data: { identifier: identifierOf(token), value: userId, expiresAt } }),
      ]),
    );
  } catch (cause) {
    console.error("[pin] lien d'annulation non créé", cause);
    return undefined;
  }
  return { href: `${publicAppUrl()}/pin-reset/${token}`, label: "Annuler la demande" };
}

/** Après la décision d'un admin : plus rien à annuler une fois le code actif. */
export async function endCancelLink(userId: string, expiresAt: Date) {
  await prisma.verification.updateMany({ where: linksOf(userId), data: { expiresAt } });
}

/** Compte du lien ; null s'il est inconnu, remplacé ou expiré. */
export async function cancelLinkUser(token: string) {
  if (!/^[A-Za-z0-9_-]{20,80}$/.test(token)) return null;
  const row = await withDbRetry(() =>
    prisma.verification.findFirst({
      where: { identifier: identifierOf(token), expiresAt: { gt: new Date() } },
      select: { value: true },
    }),
  );
  return row?.value ?? null;
}
