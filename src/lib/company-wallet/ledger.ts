/**
 * Portefeuille d'un partenaire de livraison. Ses seules entrées d'argent sont
 * les courses de ses livreurs ; ses seules sorties, les retraits faits par le
 * responsable principal. Une ligne par mouvement : le solde est leur somme.
 */
import type { Prisma } from "@/generated/prisma/client";
import { type AppCurrency, parseCurrency } from "@/lib/money";

type Tx = Prisma.TransactionClient;

/** Un seul mouvement à la fois sur le portefeuille d'une société. */
export async function lockCompany(tx: Tx, companyId: string) {
  await tx.courierCompany.update({
    where: { id: companyId },
    data: { updatedAt: new Date() },
    select: { id: true },
  });
}

export async function balanceIn(db: Tx, companyId: string, currency: AppCurrency) {
  const sum = await db.courierCompanyEntry.aggregate({
    where: { companyId, currency },
    _sum: { amountCents: true },
  });
  return sum._sum.amountCents ?? 0;
}

/** Course payée. L'appelant tient déjà le verrou de la commande (une fois par course). */
export async function creditCompanyDelivery(
  tx: Tx,
  input: {
    companyId: string;
    /** Null : course sans commande unique (collecte entre boutiques). */
    orderId: string | null;
    courierId: string;
    cents: number;
    currency: AppCurrency;
  },
) {
  if (input.cents <= 0) return;
  await lockCompany(tx, input.companyId);
  await tx.courierCompanyEntry.create({
    data: {
      companyId: input.companyId,
      kind: "DELIVERY",
      amountCents: input.cents,
      currency: input.currency,
      orderId: input.orderId,
      courierId: input.courierId,
    },
  });
}

/** Société payée pour cette commande, et pas encore reprise. */
export async function companyPaidFor(tx: Tx, orderId: string) {
  const rows = await tx.courierCompanyEntry.findMany({
    where: { orderId, kind: { in: ["DELIVERY", "DELIVERY_REVERSAL"] } },
    orderBy: { createdAt: "desc" },
    take: 1,
  });
  return rows[0]?.kind === "DELIVERY" ? rows[0] : null;
}

/**
 * Transport rendu à l'acheteur : reprend la part de la société, dans la limite
 * de son solde. Rend ce qui a pu être repris ; Kwetu Shop absorbe le reste.
 */
export async function reclaimCompanyDelivery(
  tx: Tx,
  paid: {
    companyId: string;
    orderId: string | null;
    courierId: string | null;
    amountCents: number;
    currency: string;
  },
) {
  await lockCompany(tx, paid.companyId);
  const currency = parseCurrency(paid.currency);
  const balance = await balanceIn(tx, paid.companyId, currency);
  const taken = Math.max(0, Math.min(paid.amountCents, balance));
  await tx.courierCompanyEntry.create({
    data: {
      companyId: paid.companyId,
      kind: "DELIVERY_REVERSAL",
      // « 0 − taken » : jamais −0 dans le registre.
      amountCents: 0 - taken,
      currency,
      orderId: paid.orderId,
      courierId: paid.courierId,
    },
  });
  return taken;
}
