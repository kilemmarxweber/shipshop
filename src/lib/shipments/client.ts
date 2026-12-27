"use client";

import { fetchJson } from "@/lib/fetch-json";
import type { PinContext } from "@/lib/wallet-pin/prompt";
import { notifyOrdersChanged } from "@/lib/order-events";
import type { TripOption } from "@/lib/shipments/estimate";
import type { CourierOption, DeliveryOfferView, ShipmentView } from "@/lib/shipments/rules";
import { notifyWalletUpdated } from "@/lib/wallet-events";

/** Sur la page d'une commande : avec le prix de la livraison à domicile, si elle est possible. */
export type OrderShipment = ShipmentView & { offer?: DeliveryOfferView | null };

/** Détail, avec de quoi faire l'action attendue : tarifs du jour, livreurs, partenaires de la ville. */
export type ShipmentDetail = OrderShipment & {
  options: TripOption[];
  couriers: CourierOption[];
  partners: { id: string; name: string; address: string }[];
  comingBack: ComingBack | null;
};

/** Livraison échouée, colis encore chez le livreur. */
export type ComingBack = {
  /** Articles à reprendre. */
  orderIds: string[];
  /** Ceux dont le livreur attend l'accord. */
  asked: string[];
  authorized: boolean;
};

type Answer = {
  shipment: ShipmentDetail | null;
  error: string | null;
  /** Solde insuffisant : montants à montrer pour recharger. */
  funds: { needed: number; balance: number } | null;
};

/** Exécute une action. Le serveur vérifie le droit, l'étape et le montant. */
export async function shipmentAction(id: string, body: object, pin?: PinContext): Promise<Answer> {
  try {
    const { res, data } = await fetchJson<{
      shipment?: ShipmentDetail;
      error?: string;
      needed?: number;
      balance?: number;
    }>(`/api/shipments/${id}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      pin,
    });
    if (res.status === 402) {
      return {
        shipment: null,
        error: data?.error ?? "Solde insuffisant",
        funds: { needed: data?.needed ?? 0, balance: data?.balance ?? 0 },
      };
    }
    if (!res.ok || !data?.shipment) {
      return { shipment: null, error: data?.error ?? "Opération impossible pour le moment", funds: null };
    }
    notifyWalletUpdated();
    notifyOrdersChanged();
    return { shipment: data.shipment, error: null, funds: null };
  } catch {
    return { shipment: null, error: "Connexion interrompue : vérifie l’état du colis avant de recommencer", funds: null };
  }
}
