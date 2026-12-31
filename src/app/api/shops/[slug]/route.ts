import { isShopOpen } from "@/lib/shop-open";
import { NextResponse } from "next/server";
import { z } from "zod";
import { reachablePhone } from "@/lib/phone";
import { shopLocationData } from "@/lib/geo/cities";
import { SHOP_LOCATION_SELECT, shopLocationBodySchema } from "@/lib/geo/shop-location";
import { prisma, withDbRetry } from "@/lib/prisma";
import { getSession } from "@/lib/session";
import { isPublicUploadPath } from "@/lib/upload-url";
import { parseFxRate } from "@/lib/money";
import {
  SHOP_HOURS_SELECT,
  normalizeShopHours,
  shopHoursBodySchema,
} from "@/lib/shop-hours";
import { accountCountryIso } from "@/lib/age.server";
import { assertCanManageShop } from "@/lib/shop-access";
import { shopContactBodySchema, shopContactData } from "@/lib/shop-contact";
import { assertUniqueShopName } from "@/lib/shop-name";
import {
  normalizeSocialLink,
  SHOP_SOCIAL_SELECT,
  shopSocialBodySchema,
} from "@/lib/shop-social";
import {
  businessBodySchema,
  businessErrorResponse,
  businessUpdateData,
  noticeBusinessSubmitted,
  SHOP_BUSINESS_TYPE_SELECT,
  shopBusinessView,
} from "@/lib/business/business.server";

const updateSchema = z
  .object({
    name: z.string().trim().min(2).max(80).optional(),
    logoUrl: z.string().min(1).max(500).optional().nullable(),
    description: z.string().max(500).optional().nullable(),
    fxCdfPerUsd: z.number().int().min(1).max(100_000).optional(),
    fxKwPerUsd: z.number().int().min(1).max(100_000).optional(),
    alwaysOpen: z.boolean().optional(),
    hoursStart: z.string().nullable().optional(),
    hoursEnd: z.string().nullable().optional(),
    workDays: z.array(z.number().int().min(0).max(6)).max(7).optional(),
    lat: z.number().min(-90).max(90).optional(),
    lng: z.number().min(-180).max(180).optional(),
  })
  .merge(shopLocationBodySchema)
  .merge(shopSocialBodySchema)
  .merge(shopContactBodySchema)
  .merge(businessBodySchema);

/** Profil public boutique (par slug) + stats catégories. */
export async function GET(
  _req: Request,
  { params }: { params: Promise<{ slug: string }> },
) {
  try {
    const { slug } = await params;
    const session = await getSession();
    const shop = await withDbRetry(() =>
      prisma.shop.findFirst({
        where: { slug },
        select: {
          id: true,
          name: true,
          slug: true,
          description: true,
          logoUrl: true,
          lat: true,
          lng: true,
          createdAt: true,
          isActive: true,
          contactPhone: true,
          contactEmail: true,
          coverUrl: true,
          mainCategories: true,
          businessInfo: true,
          verification: true,
          verificationNote: true,
          suspendedAt: true,
          businessType: { select: SHOP_BUSINESS_TYPE_SELECT },
          ...SHOP_LOCATION_SELECT,
          ...SHOP_HOURS_SELECT,
          ...SHOP_SOCIAL_SELECT,
          owner: {
            select: {
              id: true,
              name: true,
              phone: true,
              image: true,
              sellerKyc: { select: { status: true } },
            },
          },
          _count: {
            select: {
              products: { where: { status: "ACTIVE" } },
              followers: true,
            },
          },
          products: {
            where: { status: "ACTIVE" },
            select: { location: true, category: true },
            take: 80,
          },
        },
      }),
    );

    if (!shop) {
      return NextResponse.json({ error: "Business introuvable" }, { status: 404 });
    }

    const categoryCounts: Record<string, number> = {};
    const locations: string[] = [];
    for (const p of shop.products) {
      categoryCounts[p.category] = (categoryCounts[p.category] ?? 0) + 1;
      if (p.location?.trim()) locations.push(p.location.trim());
    }
    // Adresse indicative = localisation la plus fréquente des produits
    const locFreq = new Map<string, number>();
    for (const loc of locations) {
      locFreq.set(loc, (locFreq.get(loc) ?? 0) + 1);
    }
    let addressHint: string | null = null;
    let best = 0;
    for (const [loc, n] of locFreq) {
      if (n > best) {
        best = n;
        addressHint = loc;
      }
    }

    const {
      products: _p,
      _count,
      isActive,
      owner: ownerRow,
      contactPhone: shopPhone,
      contactEmail: shopEmail,
      businessInfo,
      businessType,
      verification,
      verificationNote,
      suspendedAt,
      ...rest
    } = shop;
    // « Vérifiée » = identité du vendeur contrôlée (KYC approuvé par Kwetu Shop)
    // et, pour un établissement réglementé, ses documents acceptés : l’équipe de la
    // boutique voit sa page avant cela, et ne doit pas y lire « vérifiée ».
    const verified =
      ownerRow?.sellerKyc?.status === "APPROVED" && verification !== "PENDING" && verification !== "REJECTED";
    const owner = ownerRow
      ? { id: ownerRow.id, name: ownerRow.name, phone: reachablePhone(ownerRow.phone), image: ownerRow.image }
      : null;
    const canManage = session
      ? (await assertCanManageShop(session.user.id, shop.id)).ok
      : false;
    if (!isShopOpen({ isActive, businessType }) && !canManage) {
      return NextResponse.json({ error: "Business introuvable" }, { status: 404 });
    }
    const followedByMe = session
      ? Boolean(
          await withDbRetry(() =>
            prisma.shopFollow.findUnique({
              where: {
                userId_shopId: {
                  userId: session.user.id,
                  shopId: shop.id,
                },
              },
              select: { id: true },
            }),
          ),
        )
      : false;

    return NextResponse.json({
      shop: {
        ...rest,
        // Type et réponses : pièces justificatives pour le vendeur seulement.
        ...shopBusinessView(
          { isActive, suspendedAt, verification, verificationNote, businessInfo, businessType },
          { full: canManage },
        ),
        owner,
        verified,
        productsCount: _count.products,
        followersCount: _count.followers,
        followedByMe,
        categories: Object.entries(categoryCounts)
          .map(([id, count]) => ({ id, count }))
          .sort((a, b) => b.count - a.count),
        addressHint:
          addressHint ??
          (shop.city ? [shop.commune, shop.city.name, shop.city.country.name].filter(Boolean).join(", ") : null),
        // Contact de la boutique s'il est renseigné, sinon celui du vendeur.
        contactPhone: shopPhone ?? reachablePhone(shop.owner?.phone),
        contactEmail: shopEmail ?? null,
        contactName: shop.owner?.name ?? null,
        isActive,
        canManage,
      },
    });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Erreur Business";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function PATCH(
  req: Request,
  { params }: { params: Promise<{ slug: string }> },
) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: "Non authentifié" }, { status: 401 });
  }

  try {
    const { slug } = await params;
    const body = updateSchema.parse(await req.json());
    const shop = await withDbRetry(() =>
      prisma.shop.findFirst({ where: { slug } }),
    );
    if (!shop) {
      return NextResponse.json({ error: "Business introuvable" }, { status: 404 });
    }

    const access = await assertCanManageShop(session.user.id, shop.id);
    if (!access.ok) {
      return NextResponse.json({ error: "Accès refusé" }, { status: 403 });
    }

    if (body.logoUrl && !isPublicUploadPath(body.logoUrl)) {
      return NextResponse.json({ error: "Logo invalide" }, { status: 400 });
    }

    // Nom unique sur la plateforme ; le slug (liens partagés) ne change pas.
    const name =
      body.name !== undefined && body.name !== shop.name
        ? await assertUniqueShopName(body.name, shop.id)
        : undefined;
    const countryIso = await accountCountryIso(shop.ownerUserId ?? session.user.id);
    const contact = shopContactData(body, countryIso);
    const location = await shopLocationData(body, { countryIso, current: shop });
    const business = await businessUpdateData(shop, body);

    let hoursData: ReturnType<typeof normalizeShopHours> | undefined;
    if (body.alwaysOpen !== undefined) {
      try {
        hoursData = normalizeShopHours(shopHoursBodySchema.parse(body));
      } catch {
        return NextResponse.json(
          { error: "Indiquez les jours et les heures, ou « toujours disponible »" },
          { status: 400 },
        );
      }
    }

    const updated = await withDbRetry(() =>
      prisma.shop.update({
        where: { id: shop.id },
        data: {
          ...(name ? { name } : {}),
          ...contact,
          ...(body.logoUrl !== undefined ? { logoUrl: body.logoUrl } : {}),
          ...(body.description !== undefined
            ? { description: body.description }
            : {}),
          ...(body.fxCdfPerUsd !== undefined
            ? {
                fxCdfPerUsd: parseFxRate(body.fxCdfPerUsd, shop.fxCdfPerUsd),
                fxRateUpdatedAt: new Date(),
              }
            : {}),
          ...(body.fxKwPerUsd !== undefined
            ? {
                fxKwPerUsd: parseFxRate(body.fxKwPerUsd, shop.fxKwPerUsd),
                fxRateUpdatedAt: new Date(),
              }
            : {}),
          ...(hoursData
            ? {
                alwaysOpen: hoursData.alwaysOpen,
                hoursStart: hoursData.hoursStart,
                hoursEnd: hoursData.hoursEnd,
                workDays: hoursData.workDays,
              }
            : {}),
          ...location,
          ...(body.tiktokUrl !== undefined
            ? {
                tiktokUrl: normalizeSocialLink(
                  "tiktok",
                  body.tiktokUrl || null,
                ),
              }
            : {}),
          ...(body.facebookUrl !== undefined
            ? {
                facebookUrl: normalizeSocialLink(
                  "facebook",
                  body.facebookUrl || null,
                ),
              }
            : {}),
          ...(body.instagramUrl !== undefined
            ? {
                instagramUrl: normalizeSocialLink(
                  "instagram",
                  body.instagramUrl || null,
                ),
              }
            : {}),
          ...(body.xUrl !== undefined
            ? { xUrl: normalizeSocialLink("x", body.xUrl || null) }
            : {}),
          ...business.data,
        },
        select: {
          id: true,
          name: true,
          slug: true,
          description: true,
          logoUrl: true,
          contactPhone: true,
          contactEmail: true,
          currency: true,
          fxCdfPerUsd: true,
          fxKwPerUsd: true,
          fxRateUpdatedAt: true,
          ...SHOP_LOCATION_SELECT,
          ...SHOP_HOURS_SELECT,
          ...SHOP_SOCIAL_SELECT,
          isActive: true,
          suspendedAt: true,
          coverUrl: true,
          mainCategories: true,
          businessInfo: true,
          verification: true,
          verificationNote: true,
          verificationSubmittedAt: true,
          businessType: { select: SHOP_BUSINESS_TYPE_SELECT },
        },
      }),
    );
    const {
      businessInfo,
      businessType,
      verification,
      verificationNote,
      suspendedAt,
      verificationSubmittedAt,
      ...plain
    } = updated;
    if (business.resubmitted) noticeBusinessSubmitted(updated, verificationSubmittedAt ?? new Date());

    return NextResponse.json({
      shop: {
        ...plain,
        ...shopBusinessView(
          { isActive: plain.isActive, suspendedAt, verification, verificationNote, businessInfo, businessType },
          { full: true },
        ),
      },
      resubmitted: business.resubmitted,
    });
  } catch (error) {
    const known = businessErrorResponse(error);
    if (known) return known;
    const message =
      error instanceof Error ? error.message : "Mise à jour impossible";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
