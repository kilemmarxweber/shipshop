import { NextResponse } from "next/server";
import { z } from "zod";
import {
  findBestCourier,
  formatCourierAssignNote,
  proposeCouriers,
} from "@/lib/courier-match";
import { releaseShippingToCourier } from "@/lib/checkout";
import { notifyCourierJob, notifyOrderEvent } from "@/lib/messaging/notify";
import { notifyCourierRemoved, scheduleNotice } from "@/lib/notify/order-notices";
import { prisma, withDbRetry } from "@/lib/prisma";
import { getSession } from "@/lib/session";
import { hasShipment, SHIPMENT_ORDER_ERROR } from "@/lib/shipments/plan";
import { canStaffShop } from "@/lib/shop-access";

const schema = z.object({
  courierId: z.string().min(1).optional(),
  /** Si true, recalcule la meilleure proposition */
  auto: z.boolean().optional(),
});

export async function GET(
  _req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: "Non authentifié" }, { status: 401 });
  }

  const { id } = await params;
  const order = await withDbRetry(() =>
    prisma.order.findUnique({
      where: { id },
      include: { shop: true, zone: true },
    }),
  );
  if (!order || order.fulfillmentType !== "DELIVERY") {
    return NextResponse.json({ error: "Commande livraison introuvable" }, { status: 404 });
  }
  // Propositions = noms, téléphones et positions des livreurs : boutique
  // (propriétaire) et équipe ShipShop seulement.
  if (!(await canStaffShop(session.user.id, order.shopId))) {
    return NextResponse.json({ error: "Accès refusé" }, { status: 403 });
  }
  if (await hasShipment(order.handoverId)) {
    return NextResponse.json({ error: SHIPMENT_ORDER_ERROR }, { status: 409 });
  }
  if (order.deliveryLat == null || order.deliveryLng == null) {
    return NextResponse.json({ error: "Coordonnées livraison manquantes" }, { status: 400 });
  }

  const proposals = await proposeCouriers({
    destLat: order.deliveryLat,
    destLng: order.deliveryLng,
    commune: order.deliveryCommune,
    remoteZone: order.zone?.kind === "REMOTE",
    shopId: order.shopId,
    zoneId: order.zoneId,
    limit: 5,
  });

  return NextResponse.json({ proposals });
}

export async function POST(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: "Non authentifié" }, { status: 401 });
  }

  try {
    const { id } = await params;
    const body = schema.parse(await req.json().catch(() => ({})));

    const order = await withDbRetry(() =>
      prisma.order.findUnique({
        where: { id },
        include: { shop: true, zone: true },
      }),
    );
    if (!order) {
      return NextResponse.json({ error: "Commande introuvable" }, { status: 404 });
    }
    if (order.fulfillmentType !== "DELIVERY") {
      return NextResponse.json({ error: "Commande sans livraison" }, { status: 400 });
    }
    if (order.status === "CANCELLED" || order.status === "REFUNDED") {
      return NextResponse.json(
        { error: "Commande annulée ou remboursée : aucune livraison à programmer." },
        { status: 409 },
      );
    }

    // Pas « membre de l'organisation » : toutes les boutiques de l'app
    // partagent l'organisation système, dont chaque compte est membre.
    if (!(await canStaffShop(session.user.id, order.shopId))) {
      return NextResponse.json({ error: "Accès refusé" }, { status: 403 });
    }
    if (await hasShipment(order.handoverId)) {
      return NextResponse.json({ error: SHIPMENT_ORDER_ERROR }, { status: 409 });
    }

    if (order.deliveryLat == null || order.deliveryLng == null) {
      return NextResponse.json(
        { error: "Coordonnées livraison manquantes" },
        { status: 400 },
      );
    }

    let courierId = body.courierId;
    let eta = null as
      | {
          distanceKm: number;
          etaMinutes: number;
          etaAt: Date;
          etaText: string;
        }
      | null;
    let assignNote = "";

    if (body.auto || !courierId) {
      const best = await findBestCourier({
        destLat: order.deliveryLat,
        destLng: order.deliveryLng,
        commune: order.deliveryCommune,
        remoteZone: order.zone?.kind === "REMOTE",
        shopId: order.shopId,
        zoneId: order.zoneId,
      });
      if (!best) {
        return NextResponse.json(
          { error: "Aucun livreur disponible près de cette position" },
          { status: 400 },
        );
      }
      courierId = best.courier.id;
      eta = best.eta;
      assignNote = formatCourierAssignNote(best.courier, best.eta, best.reason);
    } else {
      const courier = await withDbRetry(() =>
        prisma.courier.findUnique({ where: { id: courierId! } }),
      );
      if (!courier || !courier.isAvailable || courier.archivedAt) {
        return NextResponse.json({ error: "Livreur indisponible" }, { status: 400 });
      }
      const { estimateViaShop } = await import("@/lib/delivery-eta");
      // Trajet complet : livreur → boutique (récupération) → client.
      eta = estimateViaShop(
        { lat: courier.lastLat ?? courier.lat, lng: courier.lastLng ?? courier.lng },
        { lat: order.shop.lat, lng: order.shop.lng },
        { lat: order.deliveryLat, lng: order.deliveryLng },
        { remoteZone: order.zone?.kind === "REMOTE" },
      );
      assignNote = formatCourierAssignNote(
        { name: courier.name, address: courier.address },
        eta,
      );
    }

    const updated = await withDbRetry(() =>
      prisma.$transaction(async (tx) => {
        const next = await tx.order.update({
          where: { id },
          data: {
            courierId,
            status: "ASSIGNED",
            courierDistanceKm: eta!.distanceKm,
            etaMinutes: eta!.etaMinutes,
            etaAt: eta!.etaAt,
          },
          include: { courier: true, product: true, shop: true },
        });
        await tx.deliveryEvent.create({
          data: {
            orderId: id,
            status: "ASSIGNED",
            note: assignNote || `Livreur ${next.courier?.name}`,
            actorUserId: session.user.id,
          },
        });
        if (next.escrowReleasedAt) {
          await releaseShippingToCourier(tx, id);
        }
        return next;
      }),
    );

    // L'ancien livreur ne doit plus se déplacer pour ce colis.
    const previous = order.courierId;
    if (previous && previous !== updated.courierId) {
      scheduleNotice("courier reassigned", () =>
        notifyCourierRemoved(id, previous, "reassigned"),
      );
    }
    void Promise.allSettled([
      notifyOrderEvent(id, "COURIER_ASSIGNED"),
      notifyCourierJob(id),
    ]);

    return NextResponse.json({ order: updated, eta });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Assignation impossible";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
