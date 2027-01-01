import { canStaffShop } from "@/lib/shop-access";
import { ORDER_COURIER_SELECT, hideSaleFees } from "@/lib/order-privacy";
import { NextResponse } from "next/server";
import { z } from "zod";
import { findBestCourier, proposeCouriers } from "@/lib/courier-match";
import { releaseShippingToCourier } from "@/lib/checkout";
import { courierNote } from "@/lib/delivery/event-note";
import { followCourierChange } from "@/lib/delivery/mission";
import {
  assignActor,
  canChangeCourier,
  companyCourierIds,
  COURIER_COMPANY_ERROR,
  courierAllowed,
  COURIER_LOCKED_ERROR,
  SHARED_MISSION_ERROR,
  sharedMissionBlocked,
} from "@/lib/delivery/reassign";
import { notifyCourierJob, notifyOrderEvent } from "@/lib/messaging/notify";
import { notifyCourierRemoved, scheduleNotice } from "@/lib/notify/order-notices";
import { prisma, withDbRetry } from "@/lib/prisma";
import { getSession } from "@/lib/session";
import { hasShipment, SHIPMENT_ORDER_ERROR } from "@/lib/shipments/plan";
import { recordAction } from "@/lib/supervision/service";

const schema = z.object({
  courierId: z.string().min(1).optional(),
  /** Si true, recalcule la meilleure proposition */
  auto: z.boolean().optional(),
  /** Motif du changement, gardé dans le journal de supervision. */
  reason: z.string().trim().max(300).optional(),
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
      include: {
        shop: true,
        zone: true,
        courier: { select: { id: true, name: true, companyId: true } },
      },
    }),
  );
  if (!order || order.fulfillmentType !== "DELIVERY") {
    return NextResponse.json({ error: "Commande livraison introuvable" }, { status: 404 });
  }
  // Propositions = noms, téléphones et positions des livreurs : boutique
  // (propriétaire), équipe Kuetu Shop, ou partenaire du livreur actuel (ses
  // livreurs seulement).
  const actor = await assignActor(session.user.id, order);
  if (!actor) {
    return NextResponse.json({ error: "Accès refusé" }, { status: 403 });
  }
  if (await hasShipment(order.handoverId)) {
    return NextResponse.json({ error: SHIPMENT_ORDER_ERROR }, { status: 409 });
  }
  if (order.deliveryLat == null || order.deliveryLng == null) {
    return NextResponse.json({ error: "Coordonnées livraison manquantes" }, { status: 400 });
  }

  const all = await proposeCouriers({
    destLat: order.deliveryLat,
    destLng: order.deliveryLng,
    commune: order.deliveryCommune,
    remoteZone: order.zone?.kind === "REMOTE",
    shopId: order.shopId,
    zoneId: order.zoneId,
    limit: actor.kind === "partner" ? 100 : 6,
  });
  const own = actor.kind === "partner" ? await companyCourierIds(actor.companyId) : null;
  const proposals = all
    .filter((row) => row.courier.id !== order.courierId && (!own || own.has(row.courier.id)))
    .filter((row) => courierAllowed(order, row.courier))
    .slice(0, 5);

  return NextResponse.json({
    proposals,
    current: order.courier ? { id: order.courier.id, name: order.courier.name } : null,
    canChange: canChangeCourier(order),
    scope: actor.kind,
  });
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
        include: {
          shop: true,
          zone: true,
          courier: { select: { id: true, name: true, companyId: true } },
        },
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
    // Partenaire : seulement pour une course de l'un de ses livreurs.
    const actor = await assignActor(session.user.id, order);
    if (!actor) {
      return NextResponse.json({ error: "Accès refusé" }, { status: 403 });
    }
    if (await hasShipment(order.handoverId)) {
      return NextResponse.json({ error: SHIPMENT_ORDER_ERROR }, { status: 409 });
    }
    if (!canChangeCourier(order)) {
      return NextResponse.json({ error: COURIER_LOCKED_ERROR }, { status: 409 });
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

    if (actor.kind === "partner") {
      // Le partenaire choisit parmi ses livreurs (auto : le mieux placé d'entre eux).
      const own = await companyCourierIds(actor.companyId);
      if (body.auto || !courierId) {
        const best = (
          await proposeCouriers({
            destLat: order.deliveryLat,
            destLng: order.deliveryLng,
            commune: order.deliveryCommune,
            remoteZone: order.zone?.kind === "REMOTE",
            shopId: order.shopId,
            zoneId: order.zoneId,
            limit: 100,
          })
        ).find((row) => own.has(row.courier.id) && row.courier.id !== order.courierId);
        if (!best) {
          return NextResponse.json(
            { error: "Aucun autre de vos livreurs n'est disponible près de cette course" },
            { status: 400 },
          );
        }
        courierId = best.courier.id;
      } else if (!own.has(courierId)) {
        return NextResponse.json(
          { error: "Ce livreur ne fait pas partie de votre société" },
          { status: 403 },
        );
      }
    }
    if (courierId && courierId === order.courierId) {
      return NextResponse.json(
        { error: "Ce livreur a déjà cette course" },
        { status: 409 },
      );
    }

    if (!courierId || (actor.kind === "staff" && body.auto)) {
      const best = await findBestCourier({
        destLat: order.deliveryLat,
        destLng: order.deliveryLng,
        commune: order.deliveryCommune,
        remoteZone: order.zone?.kind === "REMOTE",
        shopId: order.shopId,
        zoneId: order.zoneId,
        companyId: order.deliveryCompanyId,
      });
      if (!best) {
        return NextResponse.json(
          { error: "Aucun livreur disponible près de cette position" },
          { status: 400 },
        );
      }
      courierId = best.courier.id;
      eta = best.eta;
      assignNote = courierNote(best.courier.name);
    } else {
      const courier = await withDbRetry(() =>
        prisma.courier.findUnique({
          where: { id: courierId! },
          include: { company: { select: { isActive: true, endedAt: true } } },
        }),
      );
      // Partenariat suspendu ou terminé : comme pour les propositions.
      const companyOff = courier?.company && (!courier.company.isActive || courier.company.endedAt);
      if (!courier || !courier.isAvailable || courier.archivedAt || companyOff) {
        return NextResponse.json({ error: "Livreur indisponible" }, { status: 400 });
      }
      if (!courierAllowed(order, courier)) {
        return NextResponse.json({ error: COURIER_COMPANY_ERROR }, { status: 409 });
      }
      const { estimateViaShop } = await import("@/lib/delivery-eta");
      // Trajet complet : livreur → boutique (récupération) → client.
      eta = estimateViaShop(
        { lat: courier.lastLat ?? courier.lat, lng: courier.lastLng ?? courier.lng },
        { lat: order.shop.lat, lng: order.shop.lng },
        { lat: order.deliveryLat, lng: order.deliveryLng },
        { remoteZone: order.zone?.kind === "REMOTE" },
      );
      assignNote = courierNote(courier.name);
    }

    if (actor.kind === "staff") {
      const chosen = await withDbRetry(() =>
        prisma.courier.findUniqueOrThrow({ where: { id: courierId! }, select: { shopId: true, companyId: true } }),
      );
      if (await sharedMissionBlocked(session.user.id, order, chosen)) {
        return NextResponse.json({ error: SHARED_MISSION_ERROR }, { status: 409 });
      }
    }

    let moved: string[] = [];
    const updated = await withDbRetry(() =>
      prisma.$transaction(async (tx) => {
        // Colis scanné ou livreur changé au même instant : on s'arrête là.
        const free = await tx.order.updateMany({
          where: { id, courierId: order.courierId, courierPickedUpAt: null },
          data: { updatedAt: new Date() },
        });
        if (free.count !== 1) throw new Error(COURIER_LOCKED_ERROR);
        const next = await tx.order.update({
          where: { id },
          data: {
            courierId,
            // En préparation : la boutique continue ; sinon « livreur assigné ».
            status: order.status === "FULFILLING" ? "FULFILLING" : "ASSIGNED",
            // Nouveau livreur : il repart de l'affectation (pas « en route vers la boutique »).
            deliveryStage: "ASSIGNED",
            deliveryStageAt: new Date(),
            courierDistanceKm: eta!.distanceKm,
            etaMinutes: eta!.etaMinutes,
            etaAt: eta!.etaAt,
          },
          include: { courier: { select: { ...ORDER_COURIER_SELECT, shopId: true, companyId: true } }, product: true, shop: true },
        });
        await tx.deliveryEvent.create({
          data: {
            orderId: id,
            status: "ASSIGNED",
            note:
              order.courier && order.courier.id !== next.courierId
                ? `Changement de livreur : ${order.courier.name} → ${next.courier?.name}${
                    actor.kind === "partner" ? " (partenaire)" : ""
                  }. ${assignNote}`.trim()
                : assignNote || `Livreur ${next.courier?.name}`,
            actorUserId: session.user.id,
          },
        });
        // Mission : les autres articles gardent le même livreur.
        moved = next.courier
          ? await followCourierChange(
              tx,
              order,
              next.courier,
              { courierDistanceKm: eta!.distanceKm, etaMinutes: eta!.etaMinutes, etaAt: eta!.etaAt },
              session.user.id,
            )
          : [];
        if (next.escrowReleasedAt) {
          await releaseShippingToCourier(tx, id);
        }
        return next;
      }),
    );

    if (order.courierId && order.courierId !== updated.courierId) {
      await recordAction({
        kind: "REASSIGNMENT",
        reason: body.reason || "Motif non précisé",
        actorUserId: session.user.id,
        orderId: id,
        companyId: updated.courier?.companyId ?? order.courier?.companyId,
        courierId: updated.courierId,
        details: {
          from: order.courier?.name ?? null,
          to: updated.courier?.name ?? null,
          fromCompanyId: order.courier?.companyId ?? null,
          notified: ["ancien livreur", "nouveau livreur", "client"],
        },
      }).catch((error) => console.error("[supervision] reassign", error));
    }

    // L'ancien livreur ne doit plus se déplacer pour ce colis.
    const previous = order.courierId;
    if (previous && previous !== updated.courierId) {
      for (const orderId of [id, ...moved]) {
        scheduleNotice("courier reassigned", () =>
          notifyCourierRemoved(orderId, previous, "reassigned"),
        );
      }
    }
    void Promise.allSettled([
      notifyOrderEvent(id, "COURIER_ASSIGNED"),
      notifyCourierJob(id),
      ...moved.map((orderId) => notifyCourierJob(orderId)),
    ]);

    // Une société partenaire assigne aussi : la part Kuetu Shop reste à la boutique.
    const isSeller = await canStaffShop(session.user.id, order.shopId, "orders.manage");
    return NextResponse.json({ order: isSeller ? updated : hideSaleFees(updated), eta });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Assignation impossible";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
