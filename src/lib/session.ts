import { headers } from "next/headers";
import { isAPIError } from "better-auth/api";
import { auth } from "@/lib/auth";
import { prisma, withDbRetry } from "@/lib/prisma";

const SESSION_COOKIE = "better-auth.session_token";

/** Les routes métier lisent le cookie. L'app native envoie le jeton bearer. */
export function sessionHeaders(incoming: Headers) {
  const authorization = incoming.get("authorization");
  if (!authorization?.toLowerCase().startsWith("bearer ")) return incoming;
  const token = authorization.slice(7).trim();
  if (!token || token.includes(";")) return incoming;
  const secure = (process.env.BETTER_AUTH_URL ?? "").startsWith("https://");
  const name = `${secure ? "__Secure-" : ""}${SESSION_COOKIE}`;
  const current = incoming.get("cookie") ?? "";
  const already = current
    .split(";")
    .some((part) => part.trim().startsWith(`${name}=`));
  if (already) return incoming;
  const next = new Headers(incoming);
  const pair = `${name}=${token}`;
  next.set("cookie", current ? `${current}; ${pair}` : pair);
  return next;
}

/**
 * Session optionnelle. Better Auth peut throw APIError (DB / refresh race) —
 * on renvoie null pour que les routes traitent l’anonyme sans crasher SSR/Sentry.
 */
export async function getSession() {
  const requestHeaders = sessionHeaders(await headers());
  try {
    return await withDbRetry(() =>
      auth.api.getSession({
        headers: requestHeaders,
      }),
    );
  } catch (error) {
    if (isAPIError(error)) {
      console.warn("[getSession]", error.message || error.status);
      return null;
    }
    if (
      error instanceof Error &&
      /Failed to get session|ECONNREFUSED|Connection terminated|P1001|P1017|08P01/i.test(
        error.message,
      )
    ) {
      console.warn("[getSession]", error.message);
      return null;
    }
    throw error;
  }
}

export async function requireSession() {
  const session = await getSession();
  if (!session) {
    throw new Error("UNAUTHORIZED");
  }
  return session;
}

export async function requireOrgMember(organizationId: string) {
  const session = await requireSession();
  const member = await prisma.member.findFirst({
    where: {
      organizationId,
      userId: session.user.id,
    },
  });
  if (!member) {
    throw new Error("FORBIDDEN");
  }
  return { session, member };
}

export async function getOrCreateWallet(userId: string) {
  return prisma.wallet.upsert({
    where: { userId },
    create: { userId, balanceCents: 0, currency: "USD" },
    update: {},
  });
}
