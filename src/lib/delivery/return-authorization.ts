import type { Prisma } from "@/generated/prisma/client";
import { prisma, withDbRetry } from "@/lib/prisma";

/** Accord donné pour rapporter un colis : une ligne de l'historique de la commande. */
export const RETURN_AUTHORIZED = "return_authorized";

type ReturnRow = { id: string; returnDeclaredAt: Date | null; returnedAt: Date | null };

/** Parmi ces commandes, celles dont le retour demandé a l'accord de la boutique. */
export async function authorizedReturns(
  orders: ReturnRow[],
  db: Prisma.TransactionClient | typeof prisma = prisma,
): Promise<Set<string>> {
  const asked = orders.filter((order) => order.returnDeclaredAt && !order.returnedAt);
  if (!asked.length) return new Set();
  const events = await withDbRetry(() =>
    db.deliveryEvent.findMany({
      where: {
        orderId: { in: asked.map((order) => order.id) },
        meta: { path: ["action"], equals: RETURN_AUTHORIZED },
      },
      select: { orderId: true, createdAt: true },
    }),
  );
  return new Set(
    asked
      // L'accord d'un premier retour ne vaut pas pour une nouvelle livraison.
      .filter((order) => events.some((event) => event.orderId === order.id && event.createdAt >= order.returnDeclaredAt!))
      .map((order) => order.id),
  );
}
