import { NextResponse } from "next/server";
import { trackingRole } from "@/lib/delivery/service";
import { buildTrackingView, loadTrackingOrder } from "@/lib/delivery/tracking";
import { getSession } from "@/lib/session";

/**
 * Suivi en direct : position du livreur, itinéraire, distance, ETA,
 * étapes et historique. Réservé à l'acheteur, au livreur assigné,
 * à la boutique et à l'admin plateforme.
 */
export async function GET(
  _req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: "Non authentifié" }, { status: 401 });
  }
  const { id } = await params;
  const order = await loadTrackingOrder(id);
  // 404 aussi quand l'accès est refusé : on ne révèle pas l'existence.
  if (!order) {
    return NextResponse.json({ error: "Commande introuvable" }, { status: 404 });
  }
  const role = await trackingRole(session.user.id, order);
  if (!role) {
    return NextResponse.json({ error: "Commande introuvable" }, { status: 404 });
  }
  const view = await buildTrackingView(order, role);
  return NextResponse.json(
    { tracking: view, role },
    { headers: { "Cache-Control": "private, no-store" } },
  );
}
