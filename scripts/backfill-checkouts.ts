/**
 * Crée la commande principale des anciens achats, à partir des écritures
 * `PAY:<checkoutId>:<orderId>` du portefeuille. N'ajoute que des liens.
 *
 *   node --import tsx scripts/backfill-checkouts.ts          (à blanc)
 *   node --import tsx scripts/backfill-checkouts.ts --apply  (écrit)
 */
import "dotenv/config";

async function main() {
  const { prisma } = await import("../src/lib/prisma");
  const { recordCheckout } = await import("../src/lib/checkout-record");
  const apply = process.argv.includes("--apply");

  const txns = await prisma.walletTransaction.findMany({
    where: { type: "PURCHASE", status: "SUCCESS", reference: { startsWith: "PAY:c_" } },
    select: { reference: true },
  });
  const byCheckout = new Map<string, string[]>();
  for (const { reference } of txns) {
    const [, checkoutId, orderId] = (reference ?? "").split(":");
    if (!checkoutId || !orderId) continue;
    byCheckout.set(checkoutId, [...(byCheckout.get(checkoutId) ?? []), orderId]);
  }

  let done = 0;
  for (const [checkoutId, ids] of byCheckout) {
    const orders = await prisma.order.findMany({
      where: { id: { in: ids }, checkoutId: null },
      orderBy: { createdAt: "asc" },
    });
    const first = orders[0];
    if (!first) continue;
    done += 1;
    if (!apply) continue;
    await prisma.$transaction((tx) =>
      recordCheckout(tx, {
        checkoutId,
        buyerId: first.buyerId,
        orderIds: orders.filter((o) => o.buyerId === first.buyerId).map((o) => o.id),
        fulfillmentType: first.fulfillmentType,
        deliveryCityId: first.deliveryCityId,
        deliveryCity: first.deliveryCity,
        deliveryAddress: first.deliveryAddress,
        contactPhone: first.contactPhone,
        createdAt: first.createdAt,
      }),
    );
  }
  console.log(`${done} commande(s) principale(s) ${apply ? "créée(s)" : "à créer (à blanc : --apply pour écrire)"}`);
  await prisma.$disconnect();
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
