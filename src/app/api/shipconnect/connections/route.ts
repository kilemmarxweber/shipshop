import { prisma } from "@/lib/prisma";
import { getSession } from "@/lib/session";
import { platformCatalog } from "@/lib/shipconnect/platforms";
import { publicConnection } from "@/lib/shipconnect/serialize";
import { NextResponse } from "next/server";

export async function GET() {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: "Non authentifié" }, { status: 401 });
  }

  const accounts = await prisma.account.findMany({
    where: {
      userId: session.user.id,
      providerId: { in: ["google", "facebook", "tiktok"] },
    },
    select: {
      providerId: true,
      accountId: true,
      scope: true,
      createdAt: true,
      accessTokenExpiresAt: true,
    },
  });

  // Mirror Better Auth social identities into ExternalConnection (LOGIN)
  // so media / centre ShipConnect can reference a connection id.
  const loginPlatform: Record<string, "GOOGLE" | "FACEBOOK" | "TIKTOK"> = {
    google: "GOOGLE",
    facebook: "FACEBOOK",
    tiktok: "TIKTOK",
  };
  for (const account of accounts) {
    const platform = loginPlatform[account.providerId];
    if (!platform) continue;
    await prisma.externalConnection.upsert({
      where: {
        userId_platform_kind: {
          userId: session.user.id,
          platform,
          kind: "LOGIN",
        },
      },
      create: {
        userId: session.user.id,
        platform,
        kind: "LOGIN",
        status: "CONNECTED",
        externalAccountId: account.accountId,
        scopes: account.scope ? account.scope.split(/[,\s]+/) : [],
        connectedAt: account.createdAt,
        meta: { tokenSource: "account", providerId: account.providerId },
      },
      update: {
        status: "CONNECTED",
        externalAccountId: account.accountId,
        scopes: account.scope ? account.scope.split(/[,\s]+/) : [],
        meta: { tokenSource: "account", providerId: account.providerId },
        lastError: null,
      },
    });
  }

  const connections = await prisma.externalConnection.findMany({
    where: { userId: session.user.id },
    orderBy: { updatedAt: "desc" },
  });

  const platforms = platformCatalog().map((card) => {
    const conn = connections.find(
      (c) => c.platform === card.platform && c.kind === card.kind,
    );
    const loginAccount =
      card.kind === "LOGIN" && card.authProvider
        ? accounts.find((a) => a.providerId === card.authProvider)
        : null;

    let status = conn?.status ?? "DISCONNECTED";
    if (card.kind === "COMMERCE" && card.configured && !card.commerceEnabled) {
      status = "PENDING_APPROVAL";
    } else if (card.kind === "LOGIN" && loginAccount) {
      status = "CONNECTED";
    } else if (card.kind === "LOGIN" && !card.configured) {
      status = "DISCONNECTED";
    }

    return {
      ...card,
      status,
      connection: conn ? publicConnection(conn) : null,
      loginIdentity: loginAccount
        ? {
            providerId: loginAccount.providerId,
            accountId: loginAccount.accountId,
            scope: loginAccount.scope,
            connectedAt: loginAccount.createdAt,
            expiresAt: loginAccount.accessTokenExpiresAt,
          }
        : null,
    };
  });

  return NextResponse.json({
    platforms,
    connections: connections.map(publicConnection),
  });
}
