import { NextResponse } from "next/server";
import { z } from "zod";
import { accountCountryIso, refuseUnderageSeller } from "@/lib/age.server";
import { shopLocationData } from "@/lib/geo/cities";
import { shopLocationBodySchema } from "@/lib/geo/shop-location";
import { prisma, withDbRetry } from "@/lib/prisma";
import { getSession } from "@/lib/session";
import { assertUniqueShopName } from "@/lib/shop-name";
import { ensureSellerMembership } from "@/lib/system-org";
import { APP_CURRENCIES, DEFAULT_FX, parseFxRate } from "@/lib/money";
import { isPublicUploadPath } from "@/lib/upload-url";
import {
  normalizeShopSocials,
  shopSocialBodySchema,
} from "@/lib/shop-social";
import { slugify } from "@/lib/utils";
import { refuseWorkAccountShop } from "@/lib/work-account";
import { closedSellerMessage, SHOP_CLOSED_CODE } from "@/lib/shop-open";
import { shopContactBodySchema, shopContactData } from "@/lib/shop-contact";
import { normalizeShopHours, shopHoursBodySchema } from "@/lib/shop-hours";
import {
  businessBodySchema,
  businessCreateData,
  businessErrorResponse,
  noticeBusinessSubmitted,
} from "@/lib/business/business.server";

const schema = z
  .object({
    shopName: z.string().min(2).max(80),
    description: z.string().max(500).optional(),
    logoUrl: z.string().min(1).max(500).optional().nullable(),
    currency: z.enum(APP_CURRENCIES).default("USD"),
    fxCdfPerUsd: z.number().int().min(1).max(100_000).optional(),
    fxKwPerUsd: z.number().int().min(1).max(100_000).optional(),
    fxConfirmed: z.boolean().optional(),
    lat: z.number().min(-90).max(90).optional(),
    lng: z.number().min(-180).max(180).optional(),
    /** Horaires, facultatifs : absents, ils se règlent plus tard. */
    alwaysOpen: z.boolean().optional(),
    hoursStart: z.string().nullable().optional(),
    hoursEnd: z.string().nullable().optional(),
    workDays: z.array(z.number().int().min(0).max(6)).max(7).optional(),
  })
  .merge(shopLocationBodySchema)
  .merge(shopSocialBodySchema)
  .merge(shopContactBodySchema)
  .merge(businessBodySchema);

/**
 * Devenir vendeur : le compte est déjà member Kwetu Shop ; crée la boutique.
 * Avec un type de Business, ses champs sont contrôlés ; un type vérifié
 * (pharmacie…) crée un Business fermé, en attente de l'équipe.
 */
export async function POST(req: Request) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: "Non authentifié" }, { status: 401 });
  }

  const work = await refuseWorkAccountShop(session.user.id);
  if (work) return work;
  const underage = await refuseUnderageSeller(session.user.id);
  if (underage) return underage;
  const closed = await closedSellerMessage(session.user.id);
  if (closed) {
    return NextResponse.json({ error: closed, code: SHOP_CLOSED_CODE }, { status: 403 });
  }

  try {
    const body = schema.parse(await req.json());
    const { org } = await ensureSellerMembership(session.user.id);
    if (body.fxConfirmed !== true) {
      return NextResponse.json(
        { error: "Validez le taux de change du jour avant de créer la boutique" },
        { status: 400 },
      );
    }
    const fxCdfPerUsd = parseFxRate(body.fxCdfPerUsd, DEFAULT_FX.cdfPerUsd);
    const fxKwPerUsd = parseFxRate(body.fxKwPerUsd, DEFAULT_FX.kwPerUsd);
    const name = await assertUniqueShopName(body.shopName);
    const logoUrl = body.logoUrl?.trim() || null;
    if (logoUrl && !isPublicUploadPath(logoUrl)) {
      return NextResponse.json({ error: "Logo invalide" }, { status: 400 });
    }

    let slug = slugify(name);
    const existing = await withDbRetry(() =>
      prisma.shop.findUnique({
        where: {
          organizationId_slug: { organizationId: org.id, slug },
        },
      }),
    );
    if (existing) slug = `${slug}-${Date.now().toString(36)}`;

    const socials = normalizeShopSocials(body);

    const countryIso = await accountCountryIso(session.user.id);
    const location = await shopLocationData(body, { countryIso });
    if (!("cityId" in location) || !location.cityId) {
      return NextResponse.json(
        { error: "Choisissez le pays et la ville de la boutique", code: "SHOP_CITY_REQUIRED" },
        { status: 400 },
      );
    }
    const contact = shopContactData(body, countryIso);
    let hours: ReturnType<typeof normalizeShopHours> | null = null;
    if (body.alwaysOpen !== undefined) {
      try {
        hours = normalizeShopHours(shopHoursBodySchema.parse(body));
      } catch {
        return NextResponse.json(
          { error: "Indiquez les jours et les heures, ou « toujours disponible »" },
          { status: 400 },
        );
      }
    }
    const business = await businessCreateData(body);

    const shop = await withDbRetry(() =>
      prisma.shop.create({
        data: {
          organizationId: org.id,
          ownerUserId: session.user.id,
          name,
          slug,
          description: body.description,
          logoUrl,
          currency: body.currency,
          fxCdfPerUsd,
          fxKwPerUsd,
          fxRateUpdatedAt: new Date(),
          tiktokUrl: socials.tiktokUrl,
          facebookUrl: socials.facebookUrl,
          instagramUrl: socials.instagramUrl,
          xUrl: socials.xUrl,
          ...contact,
          ...(hours ?? {}),
          ...location,
          ...business.data,
        },
      }),
    );
    if (business.pending) noticeBusinessSubmitted(shop, shop.verificationSubmittedAt ?? shop.createdAt);

    return NextResponse.json(
      { organization: org, shop, pending: business.pending },
      { status: 201 },
    );
  } catch (error) {
    const known = businessErrorResponse(error);
    if (known) return known;
    const message =
      error instanceof Error ? error.message : "Onboarding impossible";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}

export async function GET() {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: "Non authentifié" }, { status: 401 });
  }

  const { org, member } = await ensureSellerMembership(session.user.id);
  const shops = await withDbRetry(() =>
    prisma.shop.findMany({
      where: {
        organizationId: org.id,
        isActive: true,
        ...(member.role === "owner" || member.role === "admin"
          ? {}
          : { ownerUserId: session.user.id }),
      },
      include: { _count: { select: { products: true } } },
      orderBy: { createdAt: "desc" },
    }),
  );

  return NextResponse.json({
    organization: org,
    member,
    shops,
  });
}
