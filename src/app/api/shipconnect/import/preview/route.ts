import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { getSession } from "@/lib/session";
import { getCommerceConnector } from "@/lib/shipconnect/connectors";
import { upsertExternalProductSnapshot } from "@/lib/shipconnect/import-engine";
import { resolveConnectionToken } from "@/lib/shipconnect/tokens";

const bodySchema = z.object({
  connectionId: z.string().min(1),
  shopExternalId: z.string().optional(),
  catalogExternalId: z.string().optional(),
  cursor: z.string().nullable().optional(),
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

  const connection = await prisma.externalConnection.findFirst({
    where: { id: parsed.data.connectionId, userId: session.user.id },
  });
  if (!connection) {
    return NextResponse.json({ error: "Connexion invalide" }, { status: 400 });
  }
  if (connection.status === "PENDING_APPROVAL") {
    return NextResponse.json(
      { error: "En attente d’approbation", code: "PENDING_APPROVAL" },
      { status: 403 },
    );
  }

  const connector = getCommerceConnector(connection.platform);
  if (!connector?.isEnabled()) {
    return NextResponse.json(
      { error: "Connecteur désactivé", code: "DISABLED" },
      { status: 503 },
    );
  }

  try {
    const token = await resolveConnectionToken(connection);
    if (!token) {
      return NextResponse.json({ error: "Token manquant" }, { status: 400 });
    }
    const page = await connector.listProducts(token, {
      cursor: parsed.data.cursor,
      shopExternalId: parsed.data.shopExternalId,
      catalogExternalId: parsed.data.catalogExternalId,
    });

    let externalShopDbId: string | null = null;
    if (parsed.data.shopExternalId) {
      const shop = await prisma.externalShop.findUnique({
        where: {
          connectionId_externalId: {
            connectionId: connection.id,
            externalId: parsed.data.shopExternalId,
          },
        },
      });
      externalShopDbId = shop?.id ?? null;
    }

    let externalCatalogDbId: string | null = null;
    if (parsed.data.catalogExternalId) {
      const cat = await prisma.externalCatalog.findUnique({
        where: {
          connectionId_externalId: {
            connectionId: connection.id,
            externalId: parsed.data.catalogExternalId,
          },
        },
      });
      externalCatalogDbId = cat?.id ?? null;
    }

    const mapped = await prisma.productExternalMapping.findMany({
      where: {
        platform: connection.platform,
        externalId: { in: page.items.map((i) => i.externalId) },
      },
      select: { externalId: true, productId: true },
    });
    const mappedSet = new Map(mapped.map((m) => [m.externalId, m.productId]));

    for (const item of page.items) {
      await upsertExternalProductSnapshot({
        platform: connection.platform,
        product: item,
        externalShopDbId,
        externalCatalogDbId,
      });
    }

    return NextResponse.json({
      items: page.items.map((item) => ({
        ...item,
        alreadyImported: mappedSet.has(item.externalId),
        productId: mappedSet.get(item.externalId) ?? null,
      })),
      nextCursor: page.nextCursor,
    });
  } catch (cause) {
    return NextResponse.json(
      {
        error: cause instanceof Error ? cause.message : "Prévisualisation impossible",
      },
      { status: 502 },
    );
  }
}
