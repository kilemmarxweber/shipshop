import { NextResponse } from "next/server";
import { z } from "zod";
import { MAX_WEIGHT_GRAMS, VEHICLE_TYPES, vehicleData } from "@/lib/delivery/vehicle";
import {
  canManageShopDelivery,
  courierManageAccess,
} from "@/lib/delivery-access";
import {
  loadZones,
  replaceCourierZones,
  requestedZoneIds,
  zoneIdsSchema,
} from "@/lib/people/courier-account";
import { PeopleError } from "@/lib/people/errors";
import { placeData } from "@/lib/people/place";
import { prisma, withDbRetry } from "@/lib/prisma";
import { logSecurityEvent } from "@/lib/security/security-events";
import { getSession } from "@/lib/session";

const patchSchema = z.object({
  name: z.string().min(1).max(120).optional(),
  phone: z.string().min(6).max(40).optional(),
  address: z.string().min(3).max(240).optional().nullable(),
  lat: z.number().optional(),
  lng: z.number().optional(),
  zoneId: z.string().optional().nullable(),
  /** Toutes les zones (remplace la liste) ; la première est la principale. */
  zoneIds: zoneIdsSchema.optional(),
  shopId: z.string().optional().nullable(),
  isAvailable: z.boolean().optional(),
  archivedAt: z.string().datetime().optional().nullable(),
  archivedReason: z.string().max(240).optional().nullable(),
  companyId: z.string().optional().nullable(),
  userId: z.string().optional().nullable(),
  email: z.string().email().optional().nullable(),
  firstName: z.string().max(80).optional(),
  lastName: z.string().max(80).optional(),
  postnom: z.string().max(80).optional(),
  vehicleType: z.enum(VEHICLE_TYPES).optional().nullable(),
  maxWeightGrams: z.number().int().min(100).max(MAX_WEIGHT_GRAMS).optional().nullable(),
  passportPhotoUrl: z.string().max(500).optional().nullable(),
  idFrontUrl: z.string().max(500).optional().nullable(),
  idBackUrl: z.string().max(500).optional().nullable(),
});

/** Ce qu'un partenaire peut changer seul ; le reste revient à Kwetu Shop. */
const PARTNER_FIELDS = new Set([
  "name",
  "phone",
  "address",
  "lat",
  "lng",
  "zoneId",
  "zoneIds",
  "isAvailable",
  "email",
  "firstName",
  "lastName",
  "postnom",
  "vehicleType",
  "maxWeightGrams",
]);

export async function PATCH(
  req: Request,
  ctx: { params: Promise<{ id: string }> },
) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: "Non authentifié" }, { status: 401 });
  }
  const { id } = await ctx.params;
  const access = await courierManageAccess(session.user.id, id);
  if (!access.ok) {
    return NextResponse.json({ error: access.error }, { status: access.status });
  }

  try {
    const body = patchSchema.parse(await req.json());
    if (access.role === "partner") {
      const refused = Object.keys(body).filter((key) => !PARTNER_FIELDS.has(key));
      if (refused.length > 0) {
        return NextResponse.json(
          { error: "Champ réservé à l'équipe Kwetu Shop", fields: refused },
          { status: 403 },
        );
      }
    }
    if (body.shopId !== undefined && body.shopId !== null) {
      const shopAccess = await canManageShopDelivery(
        session.user.id,
        body.shopId,
      );
      if (!shopAccess.ok) {
        return NextResponse.json(
          { error: shopAccess.error },
          { status: shopAccess.status },
        );
      }
    }

    // `zoneIds` remplace toutes les zones ; l'ancien `zoneId` seul change la
    // zone principale et garde les autres.
    const zoneIds = body.zoneIds ? requestedZoneIds(body) : undefined;
    if (zoneIds) await loadZones(zoneIds);
    else if (body.zoneId) await loadZones([body.zoneId]);

    const courier = await prisma.$transaction(async (tx) => {
      if (zoneIds) {
        await replaceCourierZones(tx, id, zoneIds);
      } else if (body.zoneId) {
        await tx.courierZone.createMany({ data: [{ courierId: id, zoneId: body.zoneId }], skipDuplicates: true });
      }
      return tx.courier.update({
        where: { id },
        data: {
          ...(body.name !== undefined ? { name: body.name.trim() } : {}),
          ...(body.phone !== undefined ? { phone: body.phone.trim() } : {}),
          // Texte libre : s'il change, l'adresse détaillée est effacée.
          ...placeData(
            { address: body.address === undefined ? undefined : body.address?.trim() || null },
            null,
            access.courier,
          ),
          ...(body.lat !== undefined ? { lat: body.lat } : {}),
          ...(body.lng !== undefined ? { lng: body.lng } : {}),
          ...(zoneIds
            ? { zoneId: zoneIds[0] ?? null }
            : body.zoneId !== undefined
              ? { zoneId: body.zoneId }
              : {}),
          ...(body.shopId !== undefined ? { shopId: body.shopId } : {}),
          ...(body.isAvailable !== undefined
            ? { isAvailable: body.isAvailable }
            : {}),
          ...(body.archivedAt !== undefined
            ? {
                archivedAt: body.archivedAt ? new Date(body.archivedAt) : null,
                isAvailable: body.archivedAt ? false : undefined,
              }
            : {}),
          ...(body.archivedReason !== undefined
            ? { archivedReason: body.archivedReason }
            : {}),
          ...vehicleData(body, access.courier),
          ...(body.maxWeightGrams !== undefined ? { maxWeightGrams: body.maxWeightGrams } : {}),
          ...(body.companyId !== undefined ? { companyId: body.companyId } : {}),
          ...(body.userId !== undefined ? { userId: body.userId } : {}),
          ...(body.email !== undefined ? { email: body.email } : {}),
          ...(body.firstName !== undefined ? { firstName: body.firstName } : {}),
          ...(body.lastName !== undefined ? { lastName: body.lastName } : {}),
          ...(body.postnom !== undefined ? { postnom: body.postnom } : {}),
          ...(body.passportPhotoUrl !== undefined
            ? { passportPhotoUrl: body.passportPhotoUrl }
            : {}),
          ...(body.idFrontUrl !== undefined ? { idFrontUrl: body.idFrontUrl } : {}),
          ...(body.idBackUrl !== undefined ? { idBackUrl: body.idBackUrl } : {}),
        },
        include: {
          zone: { select: { id: true, commune: true, kind: true } },
          shop: { select: { id: true, name: true, slug: true } },
        },
      });
    });
    return NextResponse.json({ courier });
  } catch (error) {
    if (error instanceof PeopleError) {
      return NextResponse.json({ error: error.message, code: error.code }, { status: error.status });
    }
    const message =
      error instanceof Error ? error.message : "Mise à jour impossible";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}

export async function DELETE(
  _req: Request,
  ctx: { params: Promise<{ id: string }> },
) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: "Non authentifié" }, { status: 401 });
  }
  const { id } = await ctx.params;
  const access = await courierManageAccess(session.user.id, id);
  if (!access.ok) {
    return NextResponse.json({ error: access.error }, { status: access.status });
  }
  // Supprimer la fiche reste réservé à l'équipe Kwetu Shop ; un partenaire
  // retire le livreur de sa flotte (le compte et l'historique restent).
  if (access.role !== "platform") {
    return NextResponse.json(
      { error: "Suppression réservée à l'équipe Kwetu Shop" },
      { status: 403 },
    );
  }

  try {
    await withDbRetry(() => prisma.courier.delete({ where: { id } }));
    logSecurityEvent({
      type: "courier.deleted",
      severity: "moderate",
      userId: session.user.id,
      endpoint: "/api/shops/delivery/couriers/[id]",
      method: "DELETE",
      detail: { courierId: id },
    });
    return NextResponse.json({ ok: true });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Suppression impossible";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
