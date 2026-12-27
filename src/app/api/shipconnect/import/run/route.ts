import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { getSession } from "@/lib/session";
import { importProductsToShop } from "@/lib/shipconnect/import-engine";
import type { NormalizedExternalProduct } from "@/lib/shipconnect/types";

const productSchema = z.object({
  externalId: z.string().min(1),
  sku: z.string().nullable().optional(),
  title: z.string().min(1),
  description: z.string().nullable().optional(),
  priceCents: z.number().int().nullable().optional(),
  currency: z.string().nullable().optional(),
  images: z.array(z.string()).default([]),
  colors: z.array(z.string()).default([]),
  sizes: z.array(z.string()).default([]),
  quantity: z.number().int().nullable().optional(),
  status: z.string().nullable().optional(),
  variants: z.unknown().optional(),
  raw: z.unknown().optional(),
});

const bodySchema = z.object({
  connectionId: z.string().min(1),
  shopId: z.string().min(1),
  products: z.array(productSchema).min(1).max(100),
  externalShopId: z.string().optional(),
  externalCatalogId: z.string().optional(),
  publish: z.boolean().optional(),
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
    return NextResponse.json({ error: "Connexion introuvable" }, { status: 404 });
  }
  if (connection.status === "PENDING_APPROVAL") {
    return NextResponse.json(
      { error: "En attente d’approbation", code: "PENDING_APPROVAL" },
      { status: 403 },
    );
  }

  try {
    const job = await importProductsToShop({
      userId: session.user.id,
      shopId: parsed.data.shopId,
      platform: connection.platform,
      connectionId: connection.id,
      products: parsed.data.products as NormalizedExternalProduct[],
      externalShopDbId: parsed.data.externalShopId,
      externalCatalogDbId: parsed.data.externalCatalogId,
      publish: parsed.data.publish === true,
    });

    return NextResponse.json({
      job: {
        id: job.id,
        status: job.status,
        totalItems: job.totalItems,
        importedItems: job.importedItems,
        skippedItems: job.skippedItems,
      },
    });
  } catch (cause) {
    const code = cause instanceof Error ? cause.message : "IMPORT_FAILED";
    const status =
      code === "FORBIDDEN" ? 403 : code === "SHOP_NOT_FOUND" ? 404 : code === "SHOP_CLOSED" ? 409 : 500;
    return NextResponse.json(
      {
        error:
          code === "FORBIDDEN"
            ? "Boutique non autorisée"
            : code === "SHOP_NOT_FOUND"
              ? "Boutique introuvable"
              : code === "SHOP_CLOSED"
                ? "Boutique désactivée ou suspendue : import impossible"
              : "Import impossible",
        code,
      },
      { status },
    );
  }
}
