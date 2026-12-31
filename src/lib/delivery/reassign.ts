/**
 * Changer le livreur d'une commande déjà affectée (souvent automatiquement au
 * paiement). Autorisé à la boutique et à l'équipe Kwetu Shop pour tout livreur
 * proposé, et au partenaire de livraison pour ses propres livreurs.
 */
import { currentStage, type DeliveryStage } from "@/lib/delivery/stages";
import { prisma, withDbRetry } from "@/lib/prisma";
import { assertCanManageShop, canStaffShop } from "@/lib/shop-access";

/** Le colis est entre les mains du livreur (ou la course est finie). */
const LOCKED_STAGES: ReadonlySet<DeliveryStage> = new Set([
  "PICKED_UP",
  "IN_TRANSIT",
  "NEAR_DESTINATION",
  "ARRIVED",
  "DELIVERED",
  "RETURNED",
  "CANCELLED",
]);

export const COURIER_LOCKED_ERROR =
  "Le livreur a déjà récupéré le colis : impossible de changer de livreur.";

export function canChangeCourier(order: {
  status: string;
  deliveryStage?: string | null;
  courierId?: string | null;
  /** Obligatoire : un oubli laisserait changer le livreur d'un colis déjà parti. */
  courierPickedUpAt: Date | null;
}) {
  // Échec après le retrait : le colis est encore chez ce livreur.
  if (order.courierPickedUpAt) return false;
  return !LOCKED_STAGES.has(currentStage(order));
}

export const COURIER_COMPANY_ERROR =
  "Le transport de cette commande a été facturé au tarif d'une autre société : choisis un de ses livreurs, ou un livreur de la boutique.";

/** Course facturée au tarif d'une société : ses livreurs, ou ceux de la boutique (qui livre elle-même). */
export function courierAllowed(
  order: { shopId: string; deliveryCompanyId?: string | null },
  courier: { companyId: string | null; shopId: string | null },
) {
  return (
    !order.deliveryCompanyId ||
    courier.companyId === order.deliveryCompanyId ||
    (!courier.companyId && courier.shopId === order.shopId)
  );
}

export const SHARED_MISSION_ERROR =
  "Course partagée avec d'autres boutiques : Kwetu Shop ou la société de livraison change le livreur.";

/**
 * Une boutique ne change pas le livreur d'une course partagée, sauf pour la
 * faire elle-même (ses articles sortent alors de la mission).
 */
export async function sharedMissionBlocked(
  userId: string,
  order: { shopId: string; missionId: string | null },
  courier: { shopId: string | null; companyId: string | null },
) {
  if (!order.missionId) return false;
  if (courier.shopId === order.shopId && !courier.companyId) return false;
  const others = await withDbRetry(() =>
    prisma.order.count({
      where: { missionId: order.missionId, shopId: { not: order.shopId }, status: { notIn: ["CANCELLED", "REFUNDED"] } },
    }),
  );
  if (others === 0) return false;
  const access = await assertCanManageShop(userId, order.shopId);
  return !(access.ok && access.isPlatform);
}

export type AssignActor =
  | { kind: "staff" }
  /** Partenaire du livreur actuel : seulement vers ses propres livreurs. */
  | { kind: "partner"; companyId: string };

export async function assignActor(
  userId: string,
  order: { shopId: string; courier: { companyId: string | null } | null },
): Promise<AssignActor | null> {
  if (await canStaffShop(userId, order.shopId, "orders.manage")) return { kind: "staff" };
  const companyId = order.courier?.companyId;
  if (!companyId) return null;
  const member = await withDbRetry(() =>
    prisma.courierCompanyMember.findUnique({
      where: { companyId_userId: { companyId, userId } },
      select: { id: true },
    }),
  );
  return member ? { kind: "partner", companyId } : null;
}

/** Livreurs actifs de la société (pour filtrer les propositions). */
export async function companyCourierIds(companyId: string) {
  const rows = await withDbRetry(() =>
    prisma.courier.findMany({
      where: { companyId, archivedAt: null },
      select: { id: true },
    }),
  );
  return new Set(rows.map((row) => row.id));
}
