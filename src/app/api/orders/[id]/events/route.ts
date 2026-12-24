import { ORDER_COURIER_SELECT } from "@/lib/order-privacy";
import { NextResponse } from "next/server";
import { z } from "zod";
import type { OrderStatus } from "@/generated/prisma/client";
import {
  findBestCourier,
  formatCourierAssignNote,
  type CourierProposal,
} from "@/lib/courier-match";
import { notifyOrderEvent } from "@/lib/messaging/notify";
import type { DeliveryEventKey } from "@/lib/messaging/templates";
import { prisma, withDbRetry } from "@/lib/prisma";
import { followCourierChange } from "@/lib/delivery/mission";
import { missionCourier } from "@/lib/delivery/mission-actions";
import { getSession } from "@/lib/session";
import { hasShipment, SHIPMENT_ORDER_ERROR } from "@/lib/shipments/plan";
import { canChangeCourier, COURIER_COMPANY_ERROR, SHARED_MISSION_ERROR, sharedMissionBlocked, courierAllowed, COURIER_LOCKED_ERROR } from "@/lib/delivery/reassign";
import { canStaffShop } from "@/lib/shop-access";
import { hideHandoverSecrets } from "@/lib/handover";

const schema = z.object({
  status: z.enum([
    "ASSIGNED",
    "FULFILLING",
    "OUT_FOR_DELIVERY",
    "READY_FOR_PICKUP",
    "FAILED",
  ]),
  note: z.string().max(300).optional(),
  courierId: z.string().optional(),
  pickupCode: z.string().optional(),
});

async function assertShopMember(userId: string, shopId: string) {
  return canStaffShop(userId, shopId);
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
    const body = schema.parse(await req.json());

    const order = await withDbRetry(() =>
      prisma.order.findUnique({
        where: { id },
        include: { pickupReceipt: true, zone: true },
      }),
    );
    if (!order) {
      return NextResponse.json({ error: "Commande introuvable" }, { status: 404 });
    }

    const isVendor = await assertShopMember(session.user.id, order.shopId);
    if (!isVendor) {
      return NextResponse.json({ error: "Accès vendeur requis" }, { status: 403 });
    }
    if (await hasShipment(order.handoverId)) {
      return NextResponse.json({ error: SHIPMENT_ORDER_ERROR }, { status: 409 });
    }

    // Argent rendu à l'acheteur : la commande est close. Sans ce contrôle, la
    // boutique pouvait la remettre en route et être payée à la remise.
    if (order.status === "CANCELLED" || order.status === "REFUNDED") {
      return NextResponse.json(
        { error: "Commande annulée ou remboursée : elle ne peut pas être reprise." },
        { status: 409 },
      );
    }

    if (order.status === "AWAITING_CONFIRM") {
      return NextResponse.json(
        {
          error:
            "QR déjà scanné — attendez la confirmation du client dans Chip Shop",
        },
        { status: 409 },
      );
    }

    const refuse = (error: string) => NextResponse.json({ error }, { status: 409 });
    if (
      order.status === "DELIVERED" ||
      order.status === "PICKED_UP" ||
      order.escrowReleasedAt ||
      order.pickupReceipt?.scannedAt ||
      order.pickupReceipt?.redeemedAt
    ) {
      return refuse("Commande déjà remise : son statut ne change plus");
    }
    const delivery = order.fulfillmentType === "DELIVERY";
    if (delivery ? body.status === "READY_FOR_PICKUP" : body.status === "OUT_FOR_DELIVERY" || body.status === "ASSIGNED") {
      return refuse("Ce statut ne correspond pas au mode de remise de la commande");
    }
    if (order.courierPickedUpAt && !order.returnedAt) {
      return refuse("Le livreur a le colis : le statut avance avec ses étapes ou le scan de retour");
    }
    // Le départ est prouvé par le scan de l'étiquette (livreur, ou boutique
    // pour un livreur sans l'application) : jamais par un simple bouton.
    if (body.status === "OUT_FOR_DELIVERY") {
      return refuse("Le départ passe par le scan de l’étiquette du colis");
    }
    const courierId = body.courierId ?? order.courierId;
    const courier = courierId
      ? await withDbRetry(() =>
          prisma.courier.findUnique({
            where: { id: courierId },
            include: { company: { select: { isActive: true, endedAt: true } } },
          }),
        )
      : null;
    if (body.courierId && body.courierId !== order.courierId) {
      if (!canChangeCourier(order)) return refuse(COURIER_LOCKED_ERROR);
      const companyOff = courier?.company && (!courier.company.isActive || courier.company.endedAt);
      if (!courier || !courier.isAvailable || courier.archivedAt || companyOff) {
        return refuse("Livreur indisponible");
      }
      if (!courierAllowed(order, courier)) return refuse(COURIER_COMPANY_ERROR);
      if (await sharedMissionBlocked(session.user.id, order, courier)) return refuse(SHARED_MISSION_ERROR);
    }

    const needsCourier =
      order.fulfillmentType === "DELIVERY" &&
      !order.courierId &&
      !body.courierId &&
      ["ASSIGNED", "FULFILLING", "OUT_FOR_DELIVERY"].includes(body.status);

    let autoCourier: CourierProposal | null = null;
    if (needsCourier) {
      if (order.deliveryLat == null || order.deliveryLng == null) {
        return NextResponse.json(
          { error: "Coordonnées livraison manquantes pour auto-livreur" },
          { status: 400 },
        );
      }
      const request = {
        destLat: order.deliveryLat,
        destLng: order.deliveryLng,
        commune: order.deliveryCommune,
        remoteZone: order.zone?.kind === "REMOTE",
        shopId: order.shopId,
        zoneId: order.zoneId,
      };
      const held = order.missionId ? await missionCourier(order.missionId, request) : null;
      autoCourier =
        held?.proposal ??
        (await findBestCourier({ ...request, companyId: order.deliveryCompanyId, excludeIds: held?.excludeIds }));
      if (!autoCourier) {
        return NextResponse.json(
          { error: "Aucun livreur disponible près de cette position" },
          { status: 400 },
        );
      }
    }

    const updated = await withDbRetry(() =>
      prisma.$transaction(async (tx) => {
        const data: {
          status: OrderStatus;
          courierId?: string;
          courierDistanceKm?: number;
          etaMinutes?: number;
          etaAt?: Date;
        } = { status: body.status as OrderStatus };

        if (body.courierId) {
          data.courierId = body.courierId;
        } else if (autoCourier) {
          data.courierId = autoCourier.courier.id;
          data.courierDistanceKm = autoCourier.eta.distanceKm;
          data.etaMinutes = autoCourier.eta.etaMinutes;
          data.etaAt = autoCourier.eta.etaAt;
        }

        const next = await tx.order.update({
          where: { id },
          data,
          include: {
            courier: { select: { ...ORDER_COURIER_SELECT, shopId: true, companyId: true } },
            pickupReceipt: true,
            product: { select: { title: true, images: true } },
            shop: { select: { id: true, name: true } },
          },
        });

        // Mission : les autres articles gardent le même livreur.
        if (next.courier && next.courierId !== order.courierId) {
          await followCourierChange(
            tx,
            order,
            next.courier,
            { courierDistanceKm: data.courierDistanceKm, etaMinutes: data.etaMinutes, etaAt: data.etaAt },
            session.user.id,
          );
        }

        const noteParts = [
          body.note ?? `Statut → ${body.status}`,
          autoCourier
            ? formatCourierAssignNote(
                autoCourier.courier,
                autoCourier.eta,
                autoCourier.reason,
              )
            : null,
        ].filter(Boolean);

        await tx.deliveryEvent.create({
          data: {
            orderId: id,
            status: body.status as OrderStatus,
            note: noteParts.join(" — "),
            actorUserId: session.user.id,
          },
        });

        return next;
      }),
    );

    const notifyMap: Partial<Record<string, DeliveryEventKey>> = {
      READY_FOR_PICKUP: "PICKUP_READY",
    };
    const eventKey = notifyMap[body.status];
    if (eventKey) {
      void notifyOrderEvent(id, eventKey).catch(console.error);
    }
    if (autoCourier) {
      void notifyOrderEvent(id, "COURIER_ASSIGNED").catch(console.error);
    }

    return NextResponse.json({ order: hideHandoverSecrets(updated) });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Mise à jour impossible";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
