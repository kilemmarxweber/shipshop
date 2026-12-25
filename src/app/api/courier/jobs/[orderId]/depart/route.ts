import { hideSaleFees } from "@/lib/order-privacy";
import { NextResponse } from "next/server";
import { DeliveryError, applyCourierAction } from "@/lib/delivery/service";
import { prisma, withDbRetry } from "@/lib/prisma";
import { getSession } from "@/lib/session";

/**
 * « Je pars » (route historique, conservée pour le web et les anciennes
 * versions de l'app) : passe par le moteur de livraison (action `start`).
 */
export async function POST(
  _req: Request,
  ctx: { params: Promise<{ orderId: string }> },
) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: "Non authentifié" }, { status: 401 });
  }
  const { orderId } = await ctx.params;
  try {
    await applyCourierAction({ userId: session.user.id, orderId, action: "start" });
  } catch (error) {
    if (!(error instanceof DeliveryError)) {
      console.error("[courier depart]", error);
      return NextResponse.json({ error: "Départ impossible" }, { status: 500 });
    }
    // Déjà en route : comportement historique = renvoyer la commande.
    if (error.status !== 409) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
  }
  const order = await withDbRetry(() =>
    prisma.order.findUnique({ where: { id: orderId } }),
  );
  if (!order) {
    return NextResponse.json({ error: "Commande introuvable" }, { status: 404 });
  }
  return NextResponse.json({ order: hideSaleFees(order) });
}
