import { prisma, withDbRetry } from "@/lib/prisma";
import { getSession } from "@/lib/session";
import { sweepWanted } from "@/lib/wanted-timeout";
import { NextResponse } from "next/server";
import { z } from "zod";
import { CATEGORIES, categoryFilter, LEGACY_FASHION, storedCategory } from "@/lib/categories";
import { enforceApiSecurity } from "@/lib/security";
import { OPEN_SHOP } from "@/lib/shop-open";
import { WANTED_QUANTITY_MAX } from "@/lib/wanted";
import { countOffers } from "@/lib/wanted-market.server";
import { needIdFor, refreshNeeds } from "@/lib/wanted-need.server";

const place = z.string().trim().max(80).nullable();

/** Clôturer, ou corriger tant qu'aucun vendeur n'a répondu. */
const patchSchema = z.union([
  z.object({ status: z.literal("CANCELLED") }).strict(),
  z
    .object({
      title: z.string().trim().min(2).max(120),
      description: z.string().trim().max(2000).nullable(),
      images: z.array(z.string().min(1)).max(12),
      // « Mode » : une ancienne demande la garde tant qu'on ne la change pas.
      category: z.enum([...(CATEGORIES.map((c) => c.id) as [string, ...string[]]), LEGACY_FASHION]),
      budgetCents: z.number().int().min(100),
      condition: z.enum(["NEW_SHOP", "USED"]),
      quantity: z.number().int().min(1).max(WANTED_QUANTITY_MAX).nullable(),
      city: z.string().trim().min(1).max(80),
      commune: place,
      quartier: place,
      avenue: place,
    })
    .partial()
    .strict()
    .refine((body) => Object.keys(body).length > 0),
]);

export async function GET(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const session = await getSession();
  const blocked = await enforceApiSecurity({ request: req, bucket: "wanted", session });
  if (blocked) return blocked;
  const { id } = await params;
  const userId = session?.user.id ?? null;

  try {
    void sweepWanted();
    const request = await withDbRetry(() =>
      prisma.wantedRequest.findUnique({
        where: { id },
        include: {
          buyer: { select: { id: true, name: true, image: true } },
          need: {
            select: {
              requestCount: true,
              interestCount: true,
              activeSince: true,
              interests: {
                where: { userId: userId ?? "" },
                select: { createdAt: true },
              },
            },
          },
          offers: {
            // Le client voit toutes les offres ; un vendeur, la sienne ; les
            // autres, seulement leur nombre.
            where: {
              OR: [
                { request: { buyerId: userId ?? "" } },
                { sellerUserId: userId ?? "" },
              ],
            },
            orderBy: { updatedAt: "desc" },
            include: {
              seller: {
                select: {
                  id: true,
                  name: true,
                  image: true,
                  sellerKyc: { select: { status: true } },
                },
              },
              shop: {
                select: {
                  id: true,
                  name: true,
                  slug: true,
                  lat: true,
                  lng: true,
                  isOccasionStall: true,
                  verification: true,
                  owner: {
                    select: { sellerKyc: { select: { status: true } } },
                  },
                },
              },
            },
          },
        },
      }),
    );
    if (!request) {
      return NextResponse.json(
        { error: "Demande introuvable" },
        { status: 404 },
      );
    }

    const isOwner = userId === request.buyerId;
    const offerCount = (await countOffers([id])).get(id) ?? 0;
    // L'adresse de livraison et le nom ne servent qu'au vendeur choisi.
    const chosen = request.offers.some(
      (o) => o.status === "ACCEPTED" && o.sellerUserId === userId,
    );
    const offers = request.offers.map((o) => {
      const mine = userId === o.sellerUserId;
      const kycApproved =
        o.seller.sellerKyc?.status === "APPROVED" ||
        o.shop.owner?.sellerKyc?.status === "APPROVED";
      return {
        id: o.id,
        priceCents: o.priceCents,
        message: o.message,
        images: o.images,
        condition: o.condition,
        status: o.status,
        createdAt: o.createdAt,
        updatedAt: o.updatedAt,
        seller: {
          id: o.seller.id,
          name: o.seller.name,
          image: o.seller.image,
        },
        shop: {
          id: o.shop.id,
          name: o.shop.name,
          slug: o.shop.slug,
          lat: o.shop.lat,
          lng: o.shop.lng,
          isOccasionStall: o.shop.isOccasionStall,
          verified: o.shop.verification === "APPROVED",
        },
        kycApproved,
        overBudget: o.priceCents > request.budgetCents,
        sellerPhone: o.sellerPhone,
        sellerCommune: o.sellerCommune,
        sellerQuartier: o.sellerQuartier,
        sellerAddress: o.sellerAddress,
        sellerLat: o.sellerLat,
        sellerLng: o.sellerLng,
        mine,
      };
    });

    const catalog = await withDbRetry(() =>
      prisma.product.findMany({
        where: {
          status: "ACTIVE",
          wantedRequestId: null,
          shop: OPEN_SHOP,
          category: { in: categoryFilter(request.category) },
        },
        select: {
          id: true,
          title: true,
          priceCents: true,
          images: true,
          shop: { select: { id: true, name: true, slug: true } },
        },
        orderBy: { createdAt: "desc" },
        take: 6,
      }),
    );

    return NextResponse.json({
      request: {
        id: request.id,
        title: request.title,
        description: request.description,
        images: request.images,
        category: request.category,
        budgetCents: request.budgetCents,
        currency: request.currency,
        condition: request.condition,
        quantity: request.quantity,
        city: request.city,
        commune: request.commune,
        status:
          request.status === "OPEN" && request.expiresAt <= new Date()
            ? "EXPIRED"
            : request.status,
        expiresAt: request.expiresAt,
        createdAt: request.createdAt,
        updatedAt: request.updatedAt,
        requestCount: request.need?.requestCount ?? 0,
        interestCount: request.need?.interestCount ?? 0,
        interested: Boolean(
          request.need?.interests.some(
            (row) => row.createdAt >= request.need!.activeSince,
          ),
        ),
        _count: { offers: offerCount },
        ...(isOwner || chosen
          ? {
              buyer: request.buyer,
              quartier: request.quartier,
              avenue: request.avenue,
            }
          : {}),
        ...(isOwner
          ? {
              acceptedOfferId: request.acceptedOfferId,
              paymentRail: request.paymentRail,
              fulfillmentIntent: request.fulfillmentIntent,
              canEdit: request.status === "OPEN" && offerCount === 0,
            }
          : {}),
        offers,
        isOwner,
      },
      catalog,
    });
  } catch (error) {
    console.error("[wanted GET id]", error);
    return NextResponse.json(
      { error: "Demande indisponible" },
      { status: 500 },
    );
  }
}

export async function PATCH(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: "Non authentifié" }, { status: 401 });
  }
  const blocked = await enforceApiSecurity({ request: req, bucket: "wanted", session });
  if (blocked) return blocked;
  const { id } = await params;
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "JSON invalide" }, { status: 400 });
  }
  const parsed = patchSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Données invalides" }, { status: 400 });
  }
  const next = parsed.data;

  try {
    const outcome = await withDbRetry(() =>
      prisma.$transaction(async (tx) => {
        // Verrou : une offre envoyée au même instant attend la fin de la
        // correction, ou la correction voit cette offre et s'arrête.
        await tx.$queryRaw`SELECT 1 AS ok FROM "wanted_request" WHERE "id" = ${id} FOR UPDATE`;
        const request = await tx.wantedRequest.findUnique({ where: { id } });
        if (!request || request.buyerId !== session.user.id) {
          return { error: "Demande introuvable", status: 404 };
        }
        if (request.status !== "OPEN" || request.expiresAt <= new Date()) {
          return { error: "Demande déjà close", status: 400 };
        }
        if ("status" in next) {
          await tx.wantedRequest.update({ where: { id }, data: { status: "CANCELLED" } });
          await refreshNeeds(tx, [request.needId]);
          return null;
        }
        if (await tx.wantedOffer.findFirst({ where: { requestId: id }, select: { id: true } })) {
          return {
            error: "Un vendeur a déjà répondu : tu peux seulement clôturer cette demande",
            status: 409,
          };
        }
        const merged = { ...request, ...next };
        const category = storedCategory(merged.category, merged.title);
        const needId = await needIdFor(tx, { ...merged, category });
        await tx.wantedRequest.update({ where: { id }, data: { ...next, category, needId } });
        // L'auteur n'est jamais compté parmi les intéressés de son article.
        await tx.wantedInterest.deleteMany({ where: { userId: session.user.id, needId } });
        await refreshNeeds(tx, [request.needId, needId]);
        return null;
      }),
    );
    if (outcome) {
      return NextResponse.json({ error: outcome.error }, { status: outcome.status });
    }
    return NextResponse.json({
      request: { id, status: "status" in next ? "CANCELLED" : "OPEN" },
    });
  } catch (error) {
    console.error("[wanted PATCH]", error);
    return NextResponse.json({ error: "Modification impossible" }, { status: 500 });
  }
}
