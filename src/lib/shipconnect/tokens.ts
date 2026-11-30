import type { ExternalConnection } from "@/generated/prisma/client";
import { decryptSecret, encryptSecret } from "@/lib/crypto";
import { prisma } from "@/lib/prisma";

/** Prefer ShipConnect-encrypted tokens; fall back to Better Auth Account token. */
export async function resolveConnectionToken(
  connection: ExternalConnection,
): Promise<string | null> {
  if (connection.accessTokenEnc) {
    try {
      return decryptSecret(connection.accessTokenEnc);
    } catch {
      // May already be a provider token / Better Auth ciphertext passthrough
      if (!connection.accessTokenEnc.startsWith("v1:")) {
        return connection.accessTokenEnc;
      }
    }
  }

  const meta = connection.meta as {
    tokenSource?: string;
    providerId?: string;
  } | null;
  if (meta?.tokenSource === "account" && meta.providerId) {
    const account = await prisma.account.findFirst({
      where: {
        userId: connection.userId,
        providerId: meta.providerId,
      },
      select: { accessToken: true },
    });
    return account?.accessToken ?? null;
  }

  return null;
}

export function sealToken(plain: string) {
  return encryptSecret(plain);
}
