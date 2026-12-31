/**
 * Collecte multi-boutiques : un QR par achat et par livreur, montré à chaque
 * boutique. Il identifie le livreur, sans donnée personnelle, et ne vaut pas
 * remise au client. Le retrait de chaque colis reste prouvé par le scan de son
 * étiquette.
 */
import { createHmac, timingSafeEqual } from "node:crypto";
import { checkoutReference } from "@/lib/checkout-record";

const PREFIX = "SHIPSHOP-COLLECT:";

function signature(checkoutId: string, courierId: string) {
  const secret = process.env.BETTER_AUTH_SECRET || process.env.ENCRYPTION_SECRET;
  if (!secret) throw new Error("Secret serveur manquant");
  return createHmac("sha256", secret).update(`collect:${checkoutId}:${courierId}`).digest("hex").slice(0, 24);
}

export function collectPayload(checkoutId: string, courierId: string) {
  return `${PREFIX}${checkoutId}.${courierId}.${signature(checkoutId, courierId)}`;
}

/** Null si le QR n'est pas un QR de collecte émis par Kuetu Shop. */
export function parseCollectPayload(raw: string) {
  const value = raw.trim();
  if (!value.startsWith(PREFIX) || value.length > 200) return null;
  const [checkoutId, courierId, sig] = value.slice(PREFIX.length).split(".");
  if (!checkoutId || !courierId || !sig) return null;
  const expected = signature(checkoutId, courierId);
  if (sig.length !== expected.length || !timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) return null;
  return { checkoutId, courierId };
}

type CollectOrder = {
  checkoutId: string | null;
  shopId: string;
  status: string;
  shop: { name: string };
  parcelLabel: { readyAt: Date | null; scannedAt: Date | null } | null;
  handover: unknown;
};

/** Tournées du livreur : par achat, les boutiques et ce qu'il reste à y prendre. */
export function collectionsOf(courierId: string, orders: CollectOrder[]) {
  const byCheckout = new Map<string, CollectOrder[]>();
  for (const order of orders) {
    // Colis venu d'une autre ville : pris chez le partenaire, pas en boutique.
    const shipment = (order.handover as { shipment?: unknown } | null)?.shipment;
    if (!order.checkoutId || shipment) continue;
    byCheckout.set(order.checkoutId, [...(byCheckout.get(order.checkoutId) ?? []), order]);
  }
  return [...byCheckout].flatMap(([checkoutId, list]) => {
    const stops = new Map<string, { shopId: string; name: string; parcels: number; collected: number }>();
    for (const order of list) {
      const stop = stops.get(order.shopId) ?? { shopId: order.shopId, name: order.shop.name, parcels: 0, collected: 0 };
      stop.parcels += 1;
      if (order.parcelLabel?.scannedAt) stop.collected += 1;
      stops.set(order.shopId, stop);
    }
    const all = [...stops.values()];
    if (all.every((stop) => stop.collected === stop.parcels)) return [];
    return [{ reference: checkoutReference(checkoutId), qrPayload: collectPayload(checkoutId, courierId), stops: all }];
  });
}
