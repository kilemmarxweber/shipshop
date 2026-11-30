import { NextResponse } from "next/server";
import { z } from "zod";
import type { ExternalPlatform } from "@/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { getSession } from "@/lib/session";
import { getCommerceConnector } from "@/lib/shipconnect/connectors";
import { platformCatalog } from "@/lib/shipconnect/platforms";
import { publicConnection } from "@/lib/shipconnect/serialize";

const bodySchema = z.object({
  platform: z.enum([
    "GOOGLE",
    "TIKTOK",
    "TIKTOK_SHOP",
    "FACEBOOK",
    "FACEBOOK_BUSINESS",
    "INSTAGRAM_BUSINESS",
    "GOOGLE_MERCHANT",
  ]),
  kind: z.enum(["LOGIN", "COMMERCE"]),
  /** For LOGIN: client should open Better Auth social URL instead. */
  shopId: z.string().optional(),
});

export async function POST(req: Request) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: "Non authentifié" }, { status: 401 });
  }

  const parsed = bodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "Payload invalide" }, { status: 400 });
  }

  const { platform, kind } = parsed.data;
  const card = platformCatalog().find(
    (p) => p.platform === platform && p.kind === kind,
  );
  if (!card) {
    return NextResponse.json({ error: "Plateforme inconnue" }, { status: 400 });
  }

  if (kind === "LOGIN") {
    if (!card.configured || !card.authProvider) {
      return NextResponse.json(
        { error: "Provider non configuré", code: "NOT_CONFIGURED" },
        { status: 503 },
      );
    }
    const base = (process.env.BETTER_AUTH_URL ?? "http://localhost:3000").replace(
      /\/$/,
      "",
    );
    return NextResponse.json({
      mode: "oauth_login",
      provider: card.authProvider,
      // Mobile opens Better Auth social sign-in / linkSocial with this callback
      callbackURL: `${base}/auth/mobile-callback`,
    });
  }

  // Commerce
  if (!card.configured) {
    return NextResponse.json(
      { error: "Connecteur non configuré", code: "NOT_CONFIGURED" },
      { status: 503 },
    );
  }
  if (!card.commerceEnabled) {
    const row = await prisma.externalConnection.upsert({
      where: {
        userId_platform_kind: {
          userId: session.user.id,
          platform: platform as ExternalPlatform,
          kind: "COMMERCE",
        },
      },
      create: {
        userId: session.user.id,
        platform: platform as ExternalPlatform,
        kind: "COMMERCE",
        status: "PENDING_APPROVAL",
      },
      update: { status: "PENDING_APPROVAL" },
    });
    return NextResponse.json({
      mode: "pending_approval",
      connection: publicConnection(row),
      message:
        "Cette intégration commerciale attend l’approbation App Review / Partner Center.",
    });
  }

  const connector = getCommerceConnector(platform as ExternalPlatform);
  if (!connector?.isEnabled()) {
    return NextResponse.json(
      { error: "Connecteur désactivé", code: "DISABLED" },
      { status: 503 },
    );
  }

  // Commerce OAuth start: reuse Meta/Facebook login token scopes when available,
  // otherwise mark PENDING for a dedicated Partner OAuth (TikTok Shop).
  if (platform === "FACEBOOK_BUSINESS" || platform === "INSTAGRAM_BUSINESS") {
    const fbAccount = await prisma.account.findFirst({
      where: { userId: session.user.id, providerId: "facebook" },
    });
    if (!fbAccount?.accessToken) {
      return NextResponse.json({
        mode: "oauth_login",
        provider: "facebook",
        message:
          "Connecte d’abord Facebook Login, puis réessaie Facebook Business.",
        callbackURL: `${(process.env.BETTER_AUTH_URL ?? "http://localhost:3000").replace(/\/$/, "")}/auth/mobile-callback`,
      });
    }

    const row = await prisma.externalConnection.upsert({
      where: {
        userId_platform_kind: {
          userId: session.user.id,
          platform: platform as ExternalPlatform,
          kind: "COMMERCE",
        },
      },
      create: {
        userId: session.user.id,
        platform: platform as ExternalPlatform,
        kind: "COMMERCE",
        status: "CONNECTED",
        accessTokenEnc: null,
        scopes: fbAccount.scope ? fbAccount.scope.split(/[,\s]+/) : [],
        externalAccountId: fbAccount.accountId,
        connectedAt: new Date(),
        meta: {
          tokenSource: "account",
          providerId: "facebook",
        },
      },
      update: {
        status: "CONNECTED",
        accessTokenEnc: null,
        scopes: fbAccount.scope ? fbAccount.scope.split(/[,\s]+/) : [],
        externalAccountId: fbAccount.accountId,
        connectedAt: new Date(),
        lastError: null,
        meta: {
          tokenSource: "account",
          providerId: "facebook",
        },
      },
    });

    return NextResponse.json({
      mode: "connected",
      connection: publicConnection(row),
    });
  }

  const row = await prisma.externalConnection.upsert({
    where: {
      userId_platform_kind: {
        userId: session.user.id,
        platform: platform as ExternalPlatform,
        kind: "COMMERCE",
      },
    },
    create: {
      userId: session.user.id,
      platform: platform as ExternalPlatform,
      kind: "COMMERCE",
      status: "PENDING",
    },
    update: { status: "PENDING" },
  });

  return NextResponse.json({
    mode: "pending_partner_oauth",
    connection: publicConnection(row),
    message:
      "Autorisation Partner requise. Complète le flux OAuth TikTok Shop / Merchant côté serveur.",
  });
}
