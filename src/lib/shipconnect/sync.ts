import type { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { getCommerceConnector } from "@/lib/shipconnect/connectors";
import { upsertExternalProductSnapshot } from "@/lib/shipconnect/import-engine";
import { resolveConnectionToken } from "@/lib/shipconnect/tokens";
import { logStockChange } from "@/lib/stock-log";
import type { FieldOwnership } from "@/lib/shipconnect/types";

function ownershipOf(raw: unknown): FieldOwnership {
  if (!raw || typeof raw !== "object") {
    return {
      price: "remote",
      description: "remote",
      images: "remote",
      stock: "remote",
    };
  }
  return raw as FieldOwnership;
}

/** Manual / auto sync: refresh mapped products without blindly overwriting local fields. */
export async function runConnectionSync(input: {
  userId: string;
  connectionId: string;
  mode: "MANUAL" | "AUTO" | "ONE_SHOT";
}) {
  const connection = await prisma.externalConnection.findFirst({
    where: { id: input.connectionId, userId: input.userId },
  });
  if (!connection) throw new Error("CONNECTION_NOT_FOUND");
  if (connection.status === "PENDING_APPROVAL") {
    throw new Error("PENDING_APPROVAL");
  }
  const connector = getCommerceConnector(connection.platform);
  if (!connector || !connector.isEnabled()) {
    throw new Error("CONNECTOR_DISABLED");
  }

  const accessToken = await resolveConnectionToken(connection);
  if (!accessToken) throw new Error("NO_TOKEN");
  const syncJob = await prisma.syncJob.create({
    data: {
      userId: input.userId,
      connectionId: connection.id,
      mode: input.mode,
      status: "RUNNING",
    },
  });

  await prisma.externalConnection.update({
    where: { id: connection.id },
    data: { status: "SYNCING" },
  });

  try {
    const mappings = await prisma.productExternalMapping.findMany({
      where: { platform: connection.platform },
      include: { product: true, externalProduct: true },
      take: 200,
    });

    // Refresh remote catalog page and apply ownership rules to mapped products.
    const remote = await connector.listProducts(accessToken, {});
    const byExternal = new Map(remote.items.map((p) => [p.externalId, p]));

    for (const mapping of mappings) {
      const remoteProduct = byExternal.get(mapping.externalId);
      if (!remoteProduct) {
        await prisma.syncHistory.create({
          data: {
            syncJobId: syncJob.id,
            externalId: mapping.externalId,
            changeType: "MISSING_REMOTE",
            detail: {},
          },
        });
        continue;
      }

      await upsertExternalProductSnapshot({
        platform: connection.platform,
        product: remoteProduct,
        externalShopDbId: mapping.externalProduct.externalShopId,
        externalCatalogDbId: mapping.externalProduct.externalCatalogId,
      });

      const own = ownershipOf(mapping.fieldOwnership);
      const patch: Prisma.ProductUpdateInput = {};
      if (own.description === "remote" && remoteProduct.description != null) {
        patch.description = remoteProduct.description;
      }
      if (
        own.price === "remote" &&
        typeof remoteProduct.priceCents === "number" &&
        remoteProduct.priceCents >= 100
      ) {
        patch.priceCents = remoteProduct.priceCents;
      }
      if (own.images === "remote" && remoteProduct.images.length) {
        patch.images = remoteProduct.images;
      }
      if (
        own.stock === "remote" &&
        typeof remoteProduct.quantity === "number"
      ) {
        patch.quantity = remoteProduct.quantity;
      }

      if (Object.keys(patch).length) {
        await prisma.$transaction(async (tx) => {
          const before =
            patch.quantity === undefined
              ? null
              : await tx.product.findUnique({
                  where: { id: mapping.productId },
                  select: { quantity: true, shopId: true },
                });
          await tx.product.update({
            where: { id: mapping.productId },
            data: patch,
          });
          if (before && typeof remoteProduct.quantity === "number") {
            await logStockChange(tx, {
              shopId: before.shopId,
              productId: mapping.productId,
              delta: remoteProduct.quantity - before.quantity,
              note: "Synchronisation avec le Business externe",
            });
          }
        });
        await prisma.syncHistory.create({
          data: {
            syncJobId: syncJob.id,
            externalId: mapping.externalId,
            changeType: "UPDATED",
            detail: { fields: Object.keys(patch) } as Prisma.InputJsonValue,
          },
        });
      }
    }

    await prisma.syncJob.update({
      where: { id: syncJob.id },
      data: { status: "COMPLETED", completedAt: new Date() },
    });
    await prisma.externalConnection.update({
      where: { id: connection.id },
      data: {
        status: "CONNECTED",
        lastSyncAt: new Date(),
        lastError: null,
      },
    });

    return syncJob.id;
  } catch (cause) {
    const message =
      cause instanceof Error ? cause.message.slice(0, 400) : "Sync failed";
    await prisma.syncJob.update({
      where: { id: syncJob.id },
      data: {
        status: "FAILED",
        errorMessage: message,
        completedAt: new Date(),
      },
    });
    await prisma.externalConnection.update({
      where: { id: connection.id },
      data: { status: "ERROR", lastError: message },
    });
    throw cause;
  }
}

export async function runAutoSyncForAll() {
  const connections = await prisma.externalConnection.findMany({
    where: {
      kind: "COMMERCE",
      status: { in: ["CONNECTED", "ERROR"] },
    },
    take: 50,
  });
  const results: { id: string; ok: boolean; error?: string }[] = [];
  for (const c of connections) {
    try {
      await runConnectionSync({
        userId: c.userId,
        connectionId: c.id,
        mode: "AUTO",
      });
      results.push({ id: c.id, ok: true });
    } catch (cause) {
      results.push({
        id: c.id,
        ok: false,
        error: cause instanceof Error ? cause.message : "error",
      });
    }
  }
  return results;
}
