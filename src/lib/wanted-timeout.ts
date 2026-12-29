import { prisma, withDbRetry } from "@/lib/prisma";
import { needIdFor, refreshNeeds } from "@/lib/wanted-need.server";

export const WANTED_UNPAID_MS = 30 * 60 * 1000;

export async function reopenUnpaidWantedMatches() {
  try {
    await reopenUnpaidWantedMatchesUnsafe();
  } catch (error) {
    console.error("[wanted timeout]", error);
  }
}

async function reopenUnpaidWantedMatchesUnsafe() {
  const cutoff = new Date(Date.now() - WANTED_UNPAID_MS);
  const stale = await withDbRetry(() =>
    prisma.wantedRequest.findMany({
      where: {
        status: "MATCHED",
        NOT: { paymentRail: "OFF_PLATFORM" },
        AND: [
          {
            OR: [
              { matchedAt: { lt: cutoff } },
              { matchedAt: null, updatedAt: { lt: cutoff } },
            ],
          },
          {
            OR: [
              { product: null },
              {
                product: {
                  orders: {
                    none: {
                      status: { notIn: ["CANCELLED", "REFUNDED", "FAILED"] },
                    },
                  },
                },
              },
            ],
          },
        ],
      },
      select: {
        id: true,
        needId: true,
        acceptedOfferId: true,
        product: { select: { id: true } },
      },
      take: 40,
    }),
  );

  for (const row of stale) {
    await withDbRetry(() =>
      prisma.$transaction(async (tx) => {
        if (row.acceptedOfferId) {
          await tx.wantedOffer.update({
            where: { id: row.acceptedOfferId },
            data: { status: "PENDING", productId: null },
          });
        }
        if (row.product?.id) {
          await tx.product.update({
            where: { id: row.product.id },
            data: { wantedRequestId: null, status: "DRAFT" },
          });
        }
        await tx.wantedRequest.update({
          where: { id: row.id },
          data: {
            status: "OPEN",
            acceptedOfferId: null,
            paymentRail: null,
            fulfillmentIntent: null,
            matchedAt: null,
            offPlatformWaiverAt: null,
          },
        });
        await refreshNeeds(tx, [row.needId]);
      }),
    );
  }
}

const SWEEP_EVERY_MS = 60_000;
const SWEEP_MAX = 200;
let lastSweep = 0;
let sweeping: Promise<void> | null = null;

/** Ferme les demandes arrivées à terme et range celles qui n'ont pas d'article. */
async function sweep() {
  await reopenUnpaidWantedMatches();
  await withDbRetry(() =>
    prisma.$transaction(async (tx) => {
      const expired = await tx.$queryRaw<{ needId: string | null }[]>`
        UPDATE "wanted_request" SET "status" = 'EXPIRED', "updatedAt" = ${new Date()}
        WHERE "id" IN (
          SELECT "id" FROM "wanted_request"
          WHERE "status" = 'OPEN' AND "expiresAt" <= ${new Date()}
          ORDER BY "expiresAt" LIMIT ${SWEEP_MAX} FOR UPDATE SKIP LOCKED)
        RETURNING "needId"`;
      await refreshNeeds(tx, expired.map((row) => row.needId));
    }),
  );
  // Demandes publiées avant l'arrivée des articles recherchés.
  const orphans = await withDbRetry(() =>
    prisma.wantedRequest.findMany({
      where: { status: "OPEN", needId: null },
      select: { id: true, title: true, category: true, condition: true, city: true },
      take: SWEEP_MAX,
    }),
  );
  for (const row of orphans) {
    await prisma.$transaction(async (tx) => {
      const needId = await needIdFor(tx, row);
      await tx.wantedRequest.updateMany({
        where: { id: row.id, status: "OPEN", needId: null },
        data: { needId },
      });
      await refreshNeeds(tx, [needId]);
    });
  }
}

/**
 * Entretien de « Je cherche », une fois par minute au plus et par serveur. La
 * lecture n'attend pas : les demandes à terme sont déjà écartées par leur date.
 */
export function sweepWanted(force = false): Promise<void> {
  if (sweeping) return sweeping;
  if (!force && Date.now() - lastSweep < SWEEP_EVERY_MS) return Promise.resolve();
  lastSweep = Date.now();
  sweeping = sweep()
    .catch((error) => console.error("[wanted sweep]", error))
    .finally(() => {
      sweeping = null;
    });
  return sweeping;
}
