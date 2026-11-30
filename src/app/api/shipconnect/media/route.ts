import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getSession } from "@/lib/session";
import { getMediaConnector } from "@/lib/shipconnect/connectors";
import { resolveConnectionToken } from "@/lib/shipconnect/tokens";

export async function GET(req: Request) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: "Non authentifié" }, { status: 401 });
  }

  const url = new URL(req.url);
  const connectionId = url.searchParams.get("connectionId");
  const cursor = url.searchParams.get("cursor");
  if (!connectionId) {
    return NextResponse.json({ error: "connectionId requis" }, { status: 400 });
  }

  const connection = await prisma.externalConnection.findFirst({
    where: { id: connectionId, userId: session.user.id },
  });

  let accessToken: string | null = null;
  let platform = connection?.platform;

  if (connection) {
    accessToken = await resolveConnectionToken(connection);
  }

  if (!accessToken) {
    const provider =
      connection?.platform === "INSTAGRAM_BUSINESS"
        ? "facebook"
        : connection?.platform === "TIKTOK"
          ? "tiktok"
          : null;
    if (provider) {
      const account = await prisma.account.findFirst({
        where: { userId: session.user.id, providerId: provider },
      });
      accessToken = account?.accessToken ?? null;
      if (!platform && provider === "tiktok") platform = "TIKTOK";
      if (!platform && provider === "facebook") platform = "INSTAGRAM_BUSINESS";
    }
  }

  // Allow TikTok media listing via login account without ExternalConnection row.
  if (!platform) {
    const tiktok = await prisma.account.findFirst({
      where: { userId: session.user.id, providerId: "tiktok" },
    });
    if (tiktok?.accessToken) {
      platform = "TIKTOK";
      accessToken = tiktok.accessToken;
    }
  }

  if (!platform || !accessToken) {
    return NextResponse.json(
      { error: "Aucune identité média connectée", items: [] },
      { status: 400 },
    );
  }

  const connector = getMediaConnector(platform);
  if (!connector?.isEnabled()) {
    return NextResponse.json(
      {
        error: "Connecteur média désactivé ou non approuvé",
        code: "DISABLED",
        items: [],
      },
      { status: 503 },
    );
  }

  try {
    const page = await connector.listMedia(accessToken, { cursor });

    if (connection) {
      for (const item of page.items) {
        await prisma.externalMedia.upsert({
          where: {
            connectionId_externalId: {
              connectionId: connection.id,
              externalId: item.externalId,
            },
          },
          create: {
            connectionId: connection.id,
            platform,
            externalId: item.externalId,
            title: item.title,
            thumbnailUrl: item.thumbnailUrl,
            embedUrl: item.embedUrl,
            durationMs: item.durationMs,
          },
          update: {
            title: item.title,
            thumbnailUrl: item.thumbnailUrl,
            embedUrl: item.embedUrl,
            durationMs: item.durationMs,
          },
        });
      }
    }

    return NextResponse.json({
      items: page.items,
      nextCursor: page.nextCursor,
    });
  } catch (cause) {
    return NextResponse.json(
      {
        error: cause instanceof Error ? cause.message : "Médias indisponibles",
        items: [],
      },
      { status: 502 },
    );
  }
}
