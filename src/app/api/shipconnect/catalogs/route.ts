import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getSession } from "@/lib/session";
import { getCommerceConnector } from "@/lib/shipconnect/connectors";
import { resolveConnectionToken } from "@/lib/shipconnect/tokens";

export async function GET(req: Request) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: "Non authentifié" }, { status: 401 });
  }

  const url = new URL(req.url);
  const connectionId = url.searchParams.get("connectionId");
  const shopExternalId = url.searchParams.get("shopExternalId") ?? undefined;
  if (!connectionId) {
    return NextResponse.json({ error: "connectionId requis" }, { status: 400 });
  }

  const connection = await prisma.externalConnection.findFirst({
    where: { id: connectionId, userId: session.user.id },
  });
  if (!connection) {
    return NextResponse.json({ error: "Connexion invalide", catalogs: [] }, { status: 400 });
  }

  const connector = getCommerceConnector(connection.platform);
  if (!connector?.isEnabled() || !connector.listCatalogs) {
    return NextResponse.json({ catalogs: [], note: "Pas de catalogues pour ce connecteur" });
  }

  try {
    const token = await resolveConnectionToken(connection);
    if (!token) {
      return NextResponse.json({ error: "Token manquant", catalogs: [] }, { status: 400 });
    }
    const catalogs = await connector.listCatalogs(token, shopExternalId);
    for (const c of catalogs) {
      await prisma.externalCatalog.upsert({
        where: {
          connectionId_externalId: {
            connectionId: connection.id,
            externalId: c.externalId,
          },
        },
        create: {
          connectionId: connection.id,
          externalId: c.externalId,
          name: c.name,
        },
        update: { name: c.name },
      });
    }
    const rows = await prisma.externalCatalog.findMany({
      where: { connectionId: connection.id },
      orderBy: { name: "asc" },
    });
    return NextResponse.json({ catalogs: rows });
  } catch (cause) {
    return NextResponse.json(
      {
        error: cause instanceof Error ? cause.message : "Erreur catalogues",
        catalogs: [],
      },
      { status: 502 },
    );
  }
}
