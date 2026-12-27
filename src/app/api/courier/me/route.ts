import { NextResponse } from "next/server";
import { ONGOING_STATUSES, courierGain, coverOf, shippingFeeRate } from "@/lib/delivery/history";
import { authorizedReturns } from "@/lib/delivery/return-authorization";
import {
  GPS_ACTIVE_STAGES,
  currentStage,
  stageLabel,
} from "@/lib/delivery/stages";
import { reachablePhone } from "@/lib/phone";
import { prisma, withDbRetry } from "@/lib/prisma";
import { partnerPickup, PICKUP_HANDOVER } from "@/lib/shipments/pickup";
import { getOrCreateWallet, getSession } from "@/lib/session";
import { getBucketCents } from "@/lib/wallet-buckets";
import { parseCurrency } from "@/lib/money";
import { collectionsOf } from "@/lib/collect";
import { courierMissions } from "@/lib/delivery/courier-missions";
import { courierRuns } from "@/lib/shipments/issue-run";

/**
 * Espace livreur : sa fiche, ses gains et ses courses en cours. Uniquement ce
 * qui sert au travail ; les courses remises sont dans /api/courier/deliveries.
 */
export async function GET() {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: "Non authentifié" }, { status: 401 });
  }
  const courier = await withDbRetry(() =>
    prisma.courier.findUnique({
      where: { userId: session.user.id },
      select: {
        id: true,
        name: true,
        shopId: true,
        isAvailable: true,
        archivedAt: true,
        lat: true,
        lng: true,
        lastLat: true,
        lastLng: true,
        zone: { select: { commune: true } },
        company: { select: { id: true, legalName: true } },
      },
    }),
  );
  if (!courier || courier.archivedAt) {
    return NextResponse.json({ error: "Compte livreur introuvable" }, { status: 404 });
  }

  const [wallet, feeRate, assigned, runs, orders] = await Promise.all([
    getOrCreateWallet(session.user.id),
    shippingFeeRate(),
    courierMissions({ id: courier.id, companyId: courier.company?.id ?? null }),
    courierRuns({ id: courier.id, companyId: courier.company?.id ?? null }),
    withDbRetry(() =>
      prisma.order.findMany({
        where: { courierId: courier.id, status: { in: [...ONGOING_STATUSES] } },
        select: {
          id: true,
          shopId: true,
          checkoutId: true,
          status: true,
          deliveryStage: true,
          courierPickedUpAt: true,
          courierId: true,
          fulfillmentType: true,
          trackingEndedAt: true,
          courierAtStoreAt: true,
          returnDeclaredAt: true,
          returnedAt: true,
          createdAt: true,
          paidAt: true,
          etaAt: true,
          quantity: true,
          shippingCents: true,
          shippingFeeCents: true,
          deliveryAddress: true,
          deliveryCommune: true,
          deliveryLat: true,
          deliveryLng: true,
          contactPhone: true,
          product: { select: { title: true, images: true, currency: true } },
          shop: { select: { name: true, lat: true, lng: true, contactPhone: true } },
          buyer: { select: { name: true, phone: true } },
          supportRefund: { select: { shippingRefundCents: true } },
          // État seulement : le jeton et la référence restent à la boutique.
          parcelLabel: { select: { readyAt: true, scannedAt: true } },
          handover: PICKUP_HANDOVER,
        },
        orderBy: { createdAt: "desc" },
      }),
    ),
  ]);

  const currency = parseCurrency(wallet.currency);
  const returnsOk = await authorizedReturns(orders);
  const jobs = orders.map((order) => {
    const stage = currentStage(order);
    const gain = courierGain(order, feeRate);
    // Société payée : 0 aussi pour les apps qui calculent le gain elles-mêmes.
    // Livreur de la boutique : le transport est versé à la boutique.
    const paidElsewhere = Boolean(courier.company) || courier.shopId === order.shopId;
    const gainCents = paidElsewhere ? 0 : gain.gainCents;
    const cover = coverOf(order.product.images);
    // Colis venu d'une autre ville : à prendre chez le partenaire, pas à la boutique.
    const pickup = partnerPickup(order.handover);
    return {
      id: order.id,
      status: order.status,
      stage,
      stageLabel: stageLabel(stage, Boolean(pickup)),
      gpsActive:
        order.fulfillmentType === "DELIVERY" &&
        !order.trackingEndedAt &&
        GPS_ACTIVE_STAGES.has(stage),
      courierAtStoreAt: order.courierAtStoreAt,
      returnDeclaredAt: order.returnDeclaredAt,
      /** La boutique a donné son accord : le colis peut être rapporté. */
      returnAuthorized: returnsOk.has(order.id),
      createdAt: order.createdAt,
      etaAt: order.etaAt,
      quantity: order.quantity,
      gainCents,
      currency: gain.currency,
      // Apps déjà installées : elles calculent encore livraison − frais.
      shippingCents: order.shippingCents,
      shippingFeeCents: paidElsewhere ? order.shippingCents : gain.feeCents,
      deliveryAddress: order.deliveryAddress,
      deliveryCommune: order.deliveryCommune,
      deliveryLat: order.deliveryLat,
      deliveryLng: order.deliveryLng,
      product: {
        title: order.product.title,
        images: cover ? [cover] : [],
        currency: order.product.currency,
      },
      // Où prendre le colis. `partner` : l'app parle de « point de retrait ».
      shop: {
        name: pickup?.name ?? order.shop.name,
        lat: pickup?.lat ?? order.shop.lat,
        lng: pickup?.lng ?? order.shop.lng,
        phone: reachablePhone(pickup ? pickup.phone : order.shop.contactPhone),
        address: pickup?.address ?? null,
        partner: Boolean(pickup),
      },
      buyer: {
        name: order.buyer.name,
        // Numéro donné pour cette livraison, sinon celui du compte.
        phone: reachablePhone(order.contactPhone) ?? reachablePhone(order.buyer.phone),
      },
      // Le retrait passe toujours par le scan de l'étiquette (en boutique ou
      // chez le partenaire), même si elle n'est pas encore préparée.
      parcel: {
            ready: Boolean(order.parcelLabel?.readyAt),
            readyAt: order.parcelLabel?.readyAt ?? null,
            // Colis déjà pris sans étiquette scannée : la boutique ne le « prépare » plus.
            scannedAt: order.parcelLabel?.scannedAt ?? order.courierPickedUpAt ?? null,
          },
    };
  });
  return NextResponse.json({
    courier: {
      id: courier.id,
      name: courier.name,
      available: courier.isAvailable,
      lat: courier.lat,
      lng: courier.lng,
      lastLat: courier.lastLat,
      lastLng: courier.lastLng,
      zone: courier.zone?.commune ?? null,
      partner: courier.company?.legalName ?? null,
      /** Courses payées à sa société : aucun gain à montrer au livreur. */
      paidToCompany: Boolean(courier.company),
    },
    jobs,
    collections: collectionsOf(courier.id, orders),
    missions: assigned.missions,
    offers: assigned.offers,
    collects: assigned.collects,
    /** Trajets payés après un signalement (article rapporté ou livré à nouveau). */
    runs,
    transfers: assigned.transfers,
    wallet: { currency, courierCents: getBucketCents(wallet, "COURIER", currency) },
  });
}
