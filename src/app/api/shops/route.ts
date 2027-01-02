import { APP_CURRENCIES, DEFAULT_FX, parseFxRate } from "@/lib/money";
import { shopLocationData } from "@/lib/geo/cities";
import { shopLocationBodySchema } from "@/lib/geo/shop-location";
import { prisma } from "@/lib/prisma";
import { enforceApiSecurity } from "@/lib/security";
import { getSession } from "@/lib/session";
import { managedShopsWhere, shopRolesOf } from "@/lib/shop-access";
import { shopPageParams, shopSearch } from "@/lib/shop-list-page";
import { permissionsOf, type ShopActorRole } from "@/lib/business/roles";
import { shopContactBodySchema, shopContactData } from "@/lib/shop-contact";
import { assertUniqueShopName } from "@/lib/shop-name";
import { normalizeShopSocials, shopSocialBodySchema } from "@/lib/shop-social";
import { ensureSellerMembership } from "@/lib/system-org";
import { isPublicUploadPath } from "@/lib/upload-url";
import { slugify } from "@/lib/utils";
import { refuseWorkAccountShop } from "@/lib/work-account";
import { OPEN_SHOP } from "@/lib/shop-open";
import { NextResponse } from "next/server";
import { z } from "zod";
import { accountCountryIso, refuseUnderageSeller } from "@/lib/age.server";
import { closedSellerMessage, SHOP_CLOSED_CODE } from "@/lib/shop-open";
import {
  businessBodySchema,
  businessCreateData,
  businessErrorResponse,
  noticeBusinessSubmitted,
  SHOP_BUSINESS_TYPE_SELECT,
  shopBusinessView,
} from "@/lib/business/business.server";

const createSchema = z
  .object({
    name: z.string().min(2).max(80),
    description: z.string().max(500).optional(),
    organizationId: z.string().min(1).optional(),
    logoUrl: z.string().min(1).max(500).optional(),
    currency: z.enum(APP_CURRENCIES).default("USD"),
    fxCdfPerUsd: z.number().int().min(1).max(100_000).optional(),
    fxKwPerUsd: z.number().int().min(1).max(100_000).optional(),
    fxConfirmed: z.boolean().optional(),
    lat: z.number().min(-90).max(90).optional(),
    lng: z.number().min(-180).max(180).optional(),
  })
  .merge(shopLocationBodySchema)
  .merge(shopSocialBodySchema)
  .merge(shopContactBodySchema)
  .merge(businessBodySchema);

/** Champs qu'aucune liste de choix ne lit : absents de la version légère. */
const LIGHT_OMIT = [
  "organizationId",
  "instagramUrl",
  "facebookUrl",
  "tiktokUrl",
  "xUrl",
  "fxRateUpdatedAt",
  "verificationReviewedById",
  "verificationSubmittedAt",
  "verificationReviewedAt",
  "updatedAt",
];

export async function GET(req: Request) {
  const session = await getSession();
  const blocked = await enforceApiSecurity({
    request: req,
    bucket: "shops",
    session,
  });
  if (blocked) return blocked;
  const { searchParams } = new URL(req.url);
  const organizationId = searchParams.get("organizationId");
  const mine = searchParams.get("mine") === "1";
  /** Avec les boutiques où le compte est équipier (écrans prévus pour l'équipe). */
  const team = searchParams.get("team") === "1";

  if (mine && session) {
    const { where, isPlatform } = await managedShopsWhere(session.user.id, team ? "catalog.read" : "owner");
    // `light=1` (listes de choix) : sans la description complète du type, la moitié du poids.
    const light = searchParams.get("light") === "1";
    // Plateforme qui le demande : par pages, ses propres Business en tête de la première.
    const page = isPlatform ? shopPageParams(searchParams) : null;
    const include = {
      _count: { select: { products: true } },
      owner: {
        select: { id: true, name: true, email: true },
      },
      businessType: { select: SHOP_BUSINESS_TYPE_SELECT },
    } as const;
    const orderBy = [{ createdAt: "desc" as const }, { id: "desc" as const }];
    const search = page?.q ? { AND: [where, shopSearch(page.q)] } : where;
    const own = { ownerUserId: session.user.id };
    const others = { OR: [{ ownerUserId: null }, { ownerUserId: { not: session.user.id } }] };
    const [found, waitingRows, ownRows, total] = await Promise.all([
      prisma.shop.findMany({
        where: page ? { AND: [search, others] } : where,
        orderBy,
        include,
        ...(page
          ? { take: page.take + 1, ...(page.cursor ? { cursor: { id: page.cursor }, skip: 1 } : {}) }
          : {}),
      }),
      // Business en attente de vérification ou refusé : fermé, donc hors de
      // la liste ci-dessus pour le vendeur, mais il doit le voir et le corriger.
      isPlatform
        ? Promise.resolve([])
        : prisma.shop.findMany({
            where: { ownerUserId: session.user.id, verification: { in: ["PENDING", "REJECTED"] } },
            orderBy,
            include,
          }),
      page ? prisma.shop.findMany({ where: { AND: [search, own] }, orderBy, include }) : Promise.resolve([]),
      page ? prisma.shop.count({ where: search }) : Promise.resolve(null),
    ]);
    const more = page !== null && found.length > page.take;
    const rows = page
      ? [...(page.cursor ? [] : ownRows), ...found.slice(0, page.take)]
      : found;
    const owned = page ? ownRows : found.filter((s) => s.ownerUserId === session.user.id);
    // Plateforme : toutes les boutiques, pas besoin de chercher un rôle d'équipe.
    const roles = team && !isPlatform ? await shopRolesOf(session.user.id, rows) : null;
    const view = <T extends (typeof found)[number]>(shop: T, full: boolean) => {
      const myRole: ShopActorRole =
        shop.ownerUserId === session.user.id
          ? "OWNER"
          : isPlatform
            ? "PLATFORM"
            : (roles?.get(shop.id) ?? "VIEWER");
      const trusted = myRole === "OWNER" || myRole === "PLATFORM";
      return {
        ...shop,
        ...shopBusinessView(shop, { full }),
        // Équipier : le nom du propriétaire, jamais son e-mail.
        ...(trusted ? {} : { owner: shop.owner ? { id: shop.owner.id, name: shop.owner.name } : null }),
        ...(team ? { myRole, permissions: permissionsOf(myRole) } : {}),
      };
    };
    const shops = rows.map((shop) => {
      const seen = view(shop, !light);
      if (light) for (const key of LIGHT_OMIT) delete (seen as Record<string, unknown>)[key];
      return seen;
    });
    // Boutique principale du compte : la plus ancienne dont il est propriétaire.
    // Équipier sans Business à lui : pas de boutique principale choisie à sa place.
    const main = owned.at(-1) ?? (team && !isPlatform ? undefined : rows.at(-1));
    return NextResponse.json({
      shops,
      // Le dossier à corriger a besoin des champs du type : toujours complet.
      pendingShops: waitingRows.map((shop) => view(shop, true)),
      isPlatformOwner: isPlatform,
      // L'équipe reçoit toutes les boutiques : voici les siennes.
      ownShopIds: owned.map((s) => s.id),
      mainShopId: main?.id ?? null,
      ...(page ? { total, nextCursor: more ? found[page.take - 1]!.id : null } : {}),
    });
  }

  if (organizationId) {
    const shops = await prisma.shop.findMany({
      where: { organizationId, ...OPEN_SHOP },
      orderBy: { createdAt: "desc" },
      omit: { promoterPromoBps: true },
      include: { _count: { select: { products: true } } },
    });
    return NextResponse.json({ shops });
  }

  const shops = await prisma.shop.findMany({
    where: OPEN_SHOP,
    orderBy: { createdAt: "desc" },
    take: 24,
    omit: { promoterPromoBps: true },
    include: { _count: { select: { products: true } } },
  });
  return NextResponse.json({ shops });
}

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
    const body = createSchema.parse(await req.json());
    const { org, member } = await ensureSellerMembership(session.user.id);
    const organizationId = body.organizationId ?? org.id;

    if (organizationId !== org.id && !member) {
      return NextResponse.json({ error: "Accès refusé" }, { status: 403 });
    }

    if (body.fxConfirmed !== true) {
      return NextResponse.json(
        {
          error: "Validez le taux de change du jour avant de créer le Business",
        },
        { status: 400 },
      );
    }
    const fxCdfPerUsd = parseFxRate(body.fxCdfPerUsd, DEFAULT_FX.cdfPerUsd);
    const fxKwPerUsd = parseFxRate(body.fxKwPerUsd, DEFAULT_FX.kwPerUsd);

    const name = await assertUniqueShopName(body.name);
    const logoUrl = body.logoUrl?.trim() || null;
    if (logoUrl && !isPublicUploadPath(logoUrl)) {
      return NextResponse.json({ error: "Logo invalide" }, { status: 400 });
    }

    let slug = slugify(name);
    const existing = await prisma.shop.findUnique({
      where: {
        organizationId_slug: {
          organizationId,
          slug,
        },
      },
    });
    if (existing) slug = `${slug}-${Date.now().toString(36)}`;

    const socials = normalizeShopSocials(body);
    const countryIso = await accountCountryIso(session.user.id);
    const contact = shopContactData(body, countryIso);
    const location = await shopLocationData(body, { countryIso });
    if (!("cityId" in location) || !location.cityId) {
      return NextResponse.json(
        { error: "Choisissez le pays et la ville du Business", code: "SHOP_CITY_REQUIRED" },
        { status: 400 },
      );
    }
    const business = await businessCreateData(body);

    const shop = await prisma.shop.create({
      data: {
        organizationId,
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
        ...location,
        ...business.data,
      },
    });
    if (business.pending) noticeBusinessSubmitted(shop, shop.verificationSubmittedAt ?? shop.createdAt);

    return NextResponse.json({ shop, pending: business.pending }, { status: 201 });
  } catch (error) {
    const known = businessErrorResponse(error);
    if (known) return known;
    const message = error instanceof Error ? error.message : "Erreur Business";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
