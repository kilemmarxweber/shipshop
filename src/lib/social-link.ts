import { AsyncLocalStorage } from "node:async_hooks";
import { createHash, randomBytes } from "node:crypto";

import { hasRealEmail } from "@/lib/email-claim";
import { isMobileCallbackPath } from "@/lib/mobile-auth-paths";
import { expiresAtFromNow } from "@/lib/password-reset";
import { prisma, withDbRetry } from "@/lib/prisma";

/**
 * Connexion Google / Facebook dont l'e-mail appartient déjà à un compte
 * Kuetu Shop qui n'a pas encore ce réseau. Better Auth refuse (pas de fusion
 * implicite) : on garde l'identité sociale derrière un ticket à usage unique
 * pour que l'app propose « Relier à ton compte » avec une preuve (code e-mail,
 * mot de passe, ou e-mail déjà vérifié des deux côtés).
 */

export const SOCIAL_LINK_TTL_MINUTES = 15;
export const LINK_PROVIDERS = ["google", "facebook"] as const;
export type LinkProvider = (typeof LINK_PROVIDERS)[number];

export type PendingSocialLink = {
  providerId: LinkProvider;
  accountId: string;
  userId: string;
  email: string;
  /** Le réseau certifie l'adresse (Google email_verified). */
  providerEmailVerified: boolean;
};

export type StoredSocialLink = PendingSocialLink & { codeHash?: string };

const scope = new AsyncLocalStorage<{ pending?: PendingSocialLink }>();

/** Une requête /api/auth : ce qui est noté pendant le callback y reste lisible. */
export function runWithSocialLinkScope<T>(fn: () => Promise<T>) {
  return scope.run({}, fn);
}

export function currentPendingSocialLink() {
  return scope.getStore()?.pending;
}

/**
 * Appelé depuis mapProfileToUser : si ce compte social n'est relié à personne
 * mais que son e-mail a déjà un compte, Better Auth va répondre
 * account_not_linked — on note de quoi proposer la liaison.
 */
export async function noteSocialProfile(
  providerId: LinkProvider,
  input: { accountId?: string | null; email?: string | null; emailVerified?: boolean },
) {
  const store = scope.getStore();
  if (!store) return;
  const email = input.email?.trim().toLowerCase() ?? "";
  const accountId = input.accountId ? String(input.accountId) : "";
  if (!accountId || !hasRealEmail(email)) return;
  try {
    const [linked, owner] = await withDbRetry(() =>
      Promise.all([
        prisma.account.findUnique({
          where: { providerId_accountId: { providerId, accountId } },
          select: { id: true },
        }),
        prisma.user.findFirst({ where: { email }, select: { id: true } }),
      ]),
    );
    if (linked || !owner) return;
    store.pending = {
      providerId,
      accountId,
      userId: owner.id,
      email,
      providerEmailVerified: input.emailVerified === true,
    };
  } catch {
    // Jamais bloquant : sans note, l'app retombe sur le message classique.
  }
}

function ticketHash(ticket: string) {
  return createHash("sha256").update(ticket).digest("hex");
}

export function socialLinkIdentifier(ticket: string) {
  return `social-link:${ticketHash(ticket)}`;
}

export function socialLinkAttemptsIdentifier(ticket: string) {
  return `social-link-attempts:${ticketHash(ticket)}`;
}

export function isTicket(value: unknown): value is string {
  return typeof value === "string" && /^[A-Za-z0-9_-]{20,64}$/.test(value);
}

export function isLinkProvider(value: unknown): value is LinkProvider {
  return LINK_PROVIDERS.includes(value as LinkProvider);
}

async function parkSocialLink(pending: PendingSocialLink) {
  const ticket = randomBytes(24).toString("base64url");
  await withDbRetry(() =>
    prisma.verification.create({
      data: {
        identifier: socialLinkIdentifier(ticket),
        value: JSON.stringify(pending),
        expiresAt: expiresAtFromNow(SOCIAL_LINK_TTL_MINUTES),
      },
    }),
  );
  return ticket;
}

export async function readSocialLink(ticket: string) {
  const row = await withDbRetry(() =>
    prisma.verification.findFirst({
      where: { identifier: socialLinkIdentifier(ticket) },
      select: { id: true, value: true, expiresAt: true },
    }),
  );
  if (!row || row.expiresAt.getTime() < Date.now()) return null;
  try {
    const link = JSON.parse(row.value) as StoredSocialLink;
    if (!isLinkProvider(link.providerId) || !link.accountId || !link.userId) {
      return null;
    }
    return { rowId: row.id, expiresAt: row.expiresAt, link };
  } catch {
    return null;
  }
}

/** k•••@gmail.com : assez pour se reconnaître, sans exposer l'adresse. */
export function maskEmail(email: string) {
  const [local = "", domain = ""] = email.split("@");
  return `${local.slice(0, 1)}•••@${domain}`;
}

/**
 * Refus account_not_linked vers le pont mobile : on y ajoute le ticket.
 * Toute autre réponse (web, succès, autre erreur) passe telle quelle.
 */
export async function attachSocialLinkTicket(
  response: Response,
  pending: PendingSocialLink | undefined,
) {
  if (!pending || response.status < 300 || response.status >= 400) {
    return response;
  }
  const location = response.headers.get("location");
  if (!location) return response;
  let url: URL;
  try {
    url = new URL(location);
  } catch {
    return response;
  }
  if (
    !isMobileCallbackPath(url.pathname) ||
    url.searchParams.get("error") !== "account_not_linked"
  ) {
    return response;
  }
  try {
    const ticket = await parkSocialLink(pending);
    url.searchParams.set("link", ticket);
    url.searchParams.set("provider", pending.providerId);
  } catch {
    return response;
  }
  const headers = new Headers(response.headers);
  headers.set("location", url.toString());
  return new Response(null, { status: response.status, headers });
}

export const LINK_PROVIDER_LABEL: Record<LinkProvider, string> = {
  google: "Google",
  facebook: "Facebook",
};

/**
 * Sans code ni mot de passe seulement si l'adresse est prouvée des deux
 * côtés : Google la certifie et le compte Kuetu Shop l'a déjà vérifiée.
 */
export function canQuickLink(
  link: PendingSocialLink,
  user: { email: string; emailVerified: boolean },
) {
  return (
    link.providerEmailVerified &&
    user.emailVerified &&
    user.email.trim().toLowerCase() === link.email
  );
}
