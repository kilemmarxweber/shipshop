/**
 * Où le livreur prend le colis : à la boutique, ou chez le partenaire de
 * destination quand le colis vient d'une autre ville.
 */
import type { Prisma } from "@/generated/prisma/client";
import { depotOf } from "@/lib/shipments/partner";

/** À sélectionner sur la commande : `handover: PICKUP_HANDOVER`. */
export const PICKUP_HANDOVER = {
  select: {
    shipment: {
      select: {
        id: true,
        leadId: true,
        status: true,
        toCity: { select: { lat: true, lng: true } },
        partner: {
          select: {
            address: true,
            phone: true,
            lat: true,
            lng: true,
            company: { select: { legalName: true, phone: true } },
          },
        },
      },
    },
  },
} satisfies Prisma.Order$handoverArgs;

type Handover = Prisma.ShopHandoverGetPayload<typeof PICKUP_HANDOVER>;

export type PickupPoint = { name: string; address: string; phone: string | null; lat: number; lng: number };

/** Point de retrait du partenaire, ou null : la boutique. */
export function partnerPickup(handover: Handover | null): PickupPoint | null {
  const shipment = handover?.shipment;
  if (!shipment?.partner) return null;
  const { partner, toCity } = shipment;
  return {
    name: partner.company.legalName,
    address: partner.address,
    phone: partner.phone ?? partner.company.phone,
    ...depotOf(toCity, partner),
  };
}
