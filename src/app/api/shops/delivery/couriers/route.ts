import { NextResponse } from "next/server";
import { z } from "zod";
import { MAX_WEIGHT_GRAMS, VEHICLE_TYPES, vehicleData } from "@/lib/delivery/vehicle";
import {
  canManageShopDelivery,
  listManagedShops,
  requirePlatformDeliveryAdmin,
} from "@/lib/delivery-access";
import { resolveCity } from "@/lib/geo/cities";
import {
  afterAccountCreated,
  attachCourierAccount,
  loadZones,
  newTemporaryPassword,
  replaceCourierZones,
  requestedZoneIds,
  zoneIdsSchema,
} from "@/lib/people/courier-account";
import { PeopleError } from "@/lib/people/errors";
import { defaultPosition, placeData, placePosition, placeShape } from "@/lib/people/place";
import { normalizeAccountPhone } from "@/lib/phone";
import { prisma, withDbRetry } from "@/lib/prisma";
import { getSession } from "@/lib/session";

const createSchema = z.object({
  name: z.string().min(1).max(120),
  phone: z.string().min(6).max(40),
  ...placeShape,
  /** Adresse en texte libre, sans adresse détaillée. */
  address: z.string().trim().min(3).max(400).optional(),
  zoneId: z.string().optional().nullable(),
  /** Une ou plusieurs zones ; la première est la zone principale. */
  zoneIds: zoneIdsSchema.optional(),
  shopId: z.string().optional().nullable(),
  isAvailable: z.boolean().optional(),
  firstName: z.string().max(80).optional(),
  lastName: z.string().max(80).optional(),
  postnom: z.string().max(80).optional(),
  email: z.string().email().optional().nullable(),
  companyId: z.string().optional().nullable(),
  userId: z.string().optional().nullable(),
  passportPhotoUrl: z.string().max(500).optional().nullable(),
  /** Un ou plusieurs moyens de transport, le principal d'abord. */
  vehicleTypes: z.array(z.enum(VEHICLE_TYPES)).max(VEHICLE_TYPES.length).optional(),
  vehicleType: z.enum(VEHICLE_TYPES).optional().nullable(),
  maxWeightGrams: z.number().int().min(100).max(MAX_WEIGHT_GRAMS).optional().nullable(),
  idFrontUrl: z.string().max(500).optional().nullable(),
  idBackUrl: z.string().max(500).optional().nullable(),
});

export async function GET(req: Request) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: "Non authentifié" }, { status: 401 });
  }

  const { searchParams } = new URL(req.url);
  const shopId = searchParams.get("shopId");
  const platform = await requirePlatformDeliveryAdmin(session.user.id);

  if (platform.ok && !shopId) {
    const couriers = await withDbRetry(() =>
      prisma.courier.findMany({
        include: {
          zone: { select: { id: true, commune: true, kind: true } },
          shop: { select: { id: true, name: true, slug: true } },
          company: { select: { id: true, legalName: true } },
        },
        orderBy: { name: "asc" },
      }),
    );
    // La page « Livraison » d'une boutique a besoin de la liste pour en choisir une.
    const shops = await listManagedShops(session.user.id);
    return NextResponse.json({ couriers, shops, scope: "platform" });
  }

  const shops = await listManagedShops(session.user.id);
  if (shops.length === 0) {
    return NextResponse.json({ error: "Aucune boutique" }, { status: 403 });
  }

  const shopIds = shopId
    ? shops.some((s) => s.id === shopId)
      ? [shopId]
      : []
    : shops.map((s) => s.id);

  if (shopId && shopIds.length === 0) {
    return NextResponse.json({ error: "Boutique non autorisée" }, { status: 403 });
  }

  const couriers = await withDbRetry(() =>
    prisma.courier.findMany({
      where: shopId
        ? { shopId }
        : platform.ok
          ? {}
          : { shopId: { in: shopIds } },
      include: {
        zone: { select: { id: true, commune: true, kind: true } },
        shop: { select: { id: true, name: true, slug: true } },
        company: { select: { id: true, legalName: true } },
      },
      orderBy: { name: "asc" },
    }),
  );

  // Une boutique consulte ses livreurs sans leurs pièces d'identité.
  const visible = platform.ok
    ? couriers
    : couriers.map((courier) => ({
        ...courier,
        passportPhotoUrl: null,
        idFrontUrl: null,
        idBackUrl: null,
      }));

  return NextResponse.json({
    couriers: visible,
    shops,
    scope: platform.ok ? "platform" : "shop",
  });
}

export async function POST(req: Request) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: "Non authentifié" }, { status: 401 });
  }

  try {
    const body = createSchema.parse(await req.json());
    const platform = await requirePlatformDeliveryAdmin(session.user.id);
    if (!platform.ok) {
      return NextResponse.json(
        { error: "Seul le owner Kwetu Shop enregistre un livreur" },
        { status: 403 },
      );
    }

    let shopId = body.shopId ?? null;
    if (shopId) {
      const access = await canManageShopDelivery(session.user.id, shopId);
      if (!access.ok) {
        return NextResponse.json(
          { error: access.error },
          { status: access.status },
        );
      }
    } else if (!platform.ok) {
      const shops = await listManagedShops(session.user.id);
      if (shops.length === 0) {
        return NextResponse.json({ error: "Boutique requise" }, { status: 400 });
      }
      shopId = shops[0]!.id;
    }

    // Numéro au format des comptes : c'est l'identifiant de connexion du livreur.
    const phone = normalizeAccountPhone(body.phone) ?? body.phone.trim();
    const zoneIds = requestedZoneIds(body) ?? [];
    const zones = await loadZones(zoneIds);
    const city = await resolveCity({ cityId: body.cityId });
    const place = placeData(body, city);
    if (!place.address) throw new PeopleError("Indiquez l'adresse du livreur", 400, "ADDRESS_REQUIRED");
    const position = placePosition(body, city) ?? defaultPosition({ zone: zones[0], city });
    const secret = body.userId ? null : await newTemporaryPassword();

    const { courier, account } = await prisma.$transaction(async (tx) => {
      const created = await tx.courier.create({
        data: {
          name: body.name.trim(),
          firstName: body.firstName?.trim() || null,
          lastName: body.lastName?.trim() || null,
          postnom: body.postnom?.trim() || null,
          phone,
          email: body.email?.trim() || null,
          ...place,
          ...position,
          zoneId: zoneIds[0] ?? null,
          shopId,
          companyId: body.companyId ?? null,
          userId: body.userId ?? null,
          passportPhotoUrl: body.passportPhotoUrl ?? null,
          idFrontUrl: body.idFrontUrl ?? null,
          idBackUrl: body.idBackUrl ?? null,
          isAvailable: body.isAvailable ?? true,
          ...vehicleData(body),
          maxWeightGrams: body.maxWeightGrams ?? null,
        },
        select: { id: true, name: true },
      });
      await replaceCourierZones(tx, created.id, zoneIds);
      // Livreur indépendant ou de boutique : son compte est créé par l'équipe
      // Kwetu Shop (mot de passe provisoire montré une seule fois).
      const account = secret
        ? await attachCourierAccount(tx, {
            courierId: created.id,
            name: created.name,
            phone,
            email: body.email?.trim() || null,
            companyId: null,
            ...secret,
          })
        : null;
      const courier = await tx.courier.findUniqueOrThrow({
        where: { id: created.id },
        include: {
          zone: { select: { id: true, commune: true, kind: true } },
          shop: { select: { id: true, name: true, slug: true } },
          company: { select: { id: true, legalName: true } },
        },
      });
      return { courier, account };
    });
    if (account) await afterAccountCreated(account);
    return NextResponse.json(
      {
        courier,
        credentials: account?.kind === "created" ? account.credentials : null,
        accountLinked: account?.kind === "linked",
      },
      { status: 201, headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    if (error instanceof PeopleError) {
      return NextResponse.json({ error: error.message, code: error.code }, { status: error.status });
    }
    const message =
      error instanceof Error ? error.message : "Création livreur impossible";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
