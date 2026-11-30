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

  const connectionId = new URL(req.url).searchParams.get("connectionId");
  if (!connectionId) {
    return NextResponse.json({ error: "connectionId requis" }, { status: 400 });
  }

  const connection = await prisma.externalConnection.findFirst({
    where: { id: connectionId, userId: session.user.id },
  });
  if (!connection) {
    return NextResponse.json({ error: "Connexion introuvable" }, { status: 404 });
  }
  if (connection.status === "PENDING_APPROVAL") {
    return NextResponse.json(
      { error: "En attente d’approbation", code: "PENDING_APPROVAL", shops: [] },
      { status: 403 },
    );
  }
  const connector = getCommerceConnector(connection.platform);
  if (!connector?.isEnabled()) {
    return NextResponse.json(
      { error: "Connecteur désactivé", code: "DISABLED", shops: [] },
      { status: 503 },
    );
  }

  try {
    const token = await resolveConnectionToken(connection);
    if (!token) {
      return NextResponse.json({ error: "Token manquant", shops: [] }, { status: 400 });
    }
    const shops = await connector.listShops(token);

    for (const shop of shops) {
      await prisma.externalShop.upsert({
        where: {
          connectionId_externalId: {
            connectionId: connection.id,
            externalId: shop.externalId,
          },
        },
        create: {
          connectionId: connection.id,
          externalId: shop.externalId,
          name: shop.name,
          currency: shop.currency,
        },
        update: {
          name: shop.name,
          currency: shop.currency,
        },
      });
    }

    const rows = await prisma.externalShop.findMany({
      where: { connectionId: connection.id },
      orderBy: { name: "asc" },
    });

    return NextResponse.json({ shops: rows });
  } catch (cause) {
    const message =
      cause instanceof Error ? cause.message : "Découverte boutiques impossible";
    await prisma.externalConnection.update({
      where: { id: connection.id },
      data: { status: "ERROR", lastError: message.slice(0, 400) },
    });
    return NextResponse.json({ error: message, shops: [] }, { status: 502 });
  }
}
