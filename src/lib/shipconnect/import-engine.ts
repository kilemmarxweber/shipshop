import type { ExternalPlatform, Prisma } from "@/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { isShopOpen } from "@/lib/shop-open";
import { assertCanManageShop } from "@/lib/shop-access";
import { logStockChange } from "@/lib/stock-log";
import type {
  FieldOwnership,
  NormalizedExternalProduct,
} from "@/lib/shipconnect/types";

const DEFAULT_OWNERSHIP: FieldOwnership = {
  price: "remote",
  description: "remote",
  images: "remote",
  stock: "remote",
};

export async function upsertExternalProductSnapshot(input: {
  platform: ExternalPlatform;
  product: NormalizedExternalProduct;
  externalShopDbId?: string | null;
  externalCatalogDbId?: string | null;
}) {
  const p = input.product;
  return prisma.externalProduct.upsert({
    where: {
      platform_externalId: {
        platform: input.platform,
        externalId: p.externalId,
      },
    },
    create: {
      platform: input.platform,
      externalId: p.externalId,
      externalShopId: input.externalShopDbId ?? null,
      externalCatalogId: input.externalCatalogDbId ?? null,
      sku: p.sku,
      title: p.title,
      description: p.description,
      priceCents: p.priceCents,
      currency: p.currency,
      images: p.images,
      variants: (p.variants ?? []) as Prisma.InputJsonValue,
      quantity: p.quantity,
      status: p.status,
      raw: (p.raw ?? {}) as Prisma.InputJsonValue,
      lastSyncedAt: new Date(),
    },
    update: {
      sku: p.sku,
      title: p.title,
      description: p.description,
      priceCents: p.priceCents,
      currency: p.currency,
      images: p.images,
      variants: (p.variants ?? []) as Prisma.InputJsonValue,
      quantity: p.quantity,
      status: p.status,
      raw: (p.raw ?? {}) as Prisma.InputJsonValue,
      lastSyncedAt: new Date(),
      externalShopId: input.externalShopDbId ?? undefined,
      externalCatalogId: input.externalCatalogDbId ?? undefined,
    },
  });
}

/** Import selected external products into Kwetu Shop as DRAFT products. */
export async function importProductsToShop(input: {
  userId: string;
  shopId: string;
  platform: ExternalPlatform;
  connectionId: string;
  products: NormalizedExternalProduct[];
  externalShopDbId?: string | null;
  externalCatalogDbId?: string | null;
  fieldOwnership?: FieldOwnership;
  publish?: boolean;
}) {
  const access = await assertCanManageShop(input.userId, input.shopId);
  if (!access.ok || !access.shop) {
    throw new Error(access.status === 404 ? "SHOP_NOT_FOUND" : "FORBIDDEN");
  }
  if (!isShopOpen(access.shop)) throw new Error("SHOP_CLOSED");

  const shop = access.shop;
  const ownership = { ...DEFAULT_OWNERSHIP, ...input.fieldOwnership };
  const status = input.publish ? "ACTIVE" : "DRAFT";

  const job = await prisma.importJob.create({
    data: {
      userId: input.userId,
      connectionId: input.connectionId,
      shopId: input.shopId,
      platform: input.platform,
      status: "RUNNING",
      totalItems: input.products.length,
      meta: { ownership } as Prisma.InputJsonValue,
    },
  });

  let imported = 0;
  let skipped = 0;

  for (const item of input.products) {
    try {
      const existingMap = await prisma.productExternalMapping.findUnique({
        where: {
          platform_externalId: {
            platform: input.platform,
            externalId: item.externalId,
          },
        },
      });
      if (existingMap) {
        skipped += 1;
        await prisma.importJobItem.create({
          data: {
            jobId: job.id,
            externalId: item.externalId,
            productId: existingMap.productId,
            status: "SKIPPED_DUPLICATE",
          },
        });
        continue;
      }

      const ext = await upsertExternalProductSnapshot({
        platform: input.platform,
        product: item,
        externalShopDbId: input.externalShopDbId,
        externalCatalogDbId: input.externalCatalogDbId,
      });

      const priceCents = Math.max(100, item.priceCents ?? 100);
      const created = await prisma.product.create({
        data: {
          shopId: shop.id,
          title: item.title,
          description: item.description,
          priceCents,
          quantity: item.quantity ?? 1,
          currency: item.currency ?? shop.currency ?? "USD",
          category: "import",
          images: item.images,
          colors: item.colors,
          sizes: item.sizes,
          status,
        },
      });

      await logStockChange(prisma, {
        shopId: created.shopId,
        productId: created.id,
        delta: created.quantity,
        note: "Article importé",
      });

      await prisma.productExternalMapping.create({
        data: {
          productId: created.id,
          externalProductId: ext.id,
          platform: input.platform,
          externalId: item.externalId,
          fieldOwnership: ownership as Prisma.InputJsonValue,
        },
      });

      await prisma.externalProduct.update({
        where: { id: ext.id },
        data: { importedAt: new Date() },
      });

      await prisma.importJobItem.create({
        data: {
          jobId: job.id,
          externalId: item.externalId,
          productId: created.id,
          status: "IMPORTED",
        },
      });
      imported += 1;
    } catch (cause) {
      skipped += 1;
      await prisma.importJobItem.create({
        data: {
          jobId: job.id,
          externalId: item.externalId,
          status: "FAILED",
          errorMessage:
            cause instanceof Error ? cause.message.slice(0, 400) : "Erreur",
        },
      });
    }
  }

  const updated = await prisma.importJob.update({
    where: { id: job.id },
    data: {
      status: "COMPLETED",
      importedItems: imported,
      skippedItems: skipped,
      completedAt: new Date(),
    },
  });

  return updated;
}
