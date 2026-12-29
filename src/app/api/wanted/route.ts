import {
    CATEGORIES,
    categoryFilter,
    LEGACY_FASHION,
    storedCategory,
} from "@/lib/categories";
import {
    decodeTimeIdCursor,
    pageFromRows,
    parseListLimit,
    PUBLIC_PAGE_SIZE,
    timeIdCursorWhere,
} from "@/lib/list-cursor";
import { prisma, withDbRetry } from "@/lib/prisma";
import { enforceApiSecurity } from "@/lib/security";
import { getSession } from "@/lib/session";
import {
    WANTED_BATCH_MAX,
    WANTED_OPEN_LIMIT,
    WANTED_QUANTITY_MAX,
    wantedExpiresAt,
} from "@/lib/wanted";
import { countOffers, loadMarket, parseMarketQuery } from "@/lib/wanted-market.server";
import { needKey } from "@/lib/wanted-need";
import { needIdFor, refreshNeeds } from "@/lib/wanted-need.server";
import { sweepWanted } from "@/lib/wanted-timeout";
import { NextResponse } from "next/server";
import { z } from "zod";
import { refuseWorkAccountPurchase } from "@/lib/work-account";

const categoryIds = [
  // « Mode » : envoyée par les APK déjà installés, rangée d’après le titre.
  LEGACY_FASHION,
  ...CATEGORIES.map((c) => c.id),
] as [string, ...string[]];

const itemSchema = z.object({
  title: z.string().trim().min(2).max(120),
  description: z.string().trim().max(2000).optional().nullable(),
  images: z.array(z.string().min(1)).max(12).default([]),
  category: z.enum(categoryIds),
  budgetCents: z.number().int().min(100),
  currency: z.string().min(3).max(8).default("USD"),
  condition: z.enum(["NEW_SHOP", "USED"]),
  quantity: z.number().int().min(1).max(WANTED_QUANTITY_MAX).optional().nullable(),
});

const placeSchema = z.object({
  city: z.string().trim().max(80).optional(),
  commune: z.string().trim().max(80).optional().nullable(),
  quartier: z.string().trim().max(80).optional().nullable(),
  avenue: z.string().trim().max(80).optional().nullable(),
});

const createSchema = itemSchema.merge(placeSchema);

const createManySchema = placeSchema.extend({
  items: z.array(itemSchema).min(1).max(WANTED_BATCH_MAX),
});

/** Visible de tous : ni nom, ni quartier, ni avenue. */
const publicSelect = {
  id: true,
  title: true,
  description: true,
  images: true,
  category: true,
  budgetCents: true,
  currency: true,
  condition: true,
  quantity: true,
  city: true,
  commune: true,
  status: true,
  expiresAt: true,
  createdAt: true,
  updatedAt: true,
} as const;

const mineSelect = {
  ...publicSelect,
  quartier: true,
  avenue: true,
  buyer: { select: { id: true, name: true, image: true } },
  need: { select: { requestCount: true, interestCount: true } },
  offers: {
    orderBy: { createdAt: "desc" as const },
    take: 8,
    select: {
      id: true,
      priceCents: true,
      message: true,
      images: true,
      condition: true,
      status: true,
      createdAt: true,
      updatedAt: true,
      shop: {
        select: { id: true, name: true, slug: true },
      },
      seller: { select: { id: true, name: true, image: true } },
    },
  },
} as const;

async function withOfferCount<T extends { id: string }>(rows: T[]) {
  const counts = await countOffers(rows.map((row) => row.id));
  return rows.map((row) => ({
    ...row,
    _count: { offers: counts.get(row.id) ?? 0 },
  }));
}

/**
 * GET — trois lectures :
 * - `?mine=1` : mes demandes, tous statuts, avec leurs offres ;
 * - `?sort=popular|recent` : le marché de la demande (filtres `category`,
 *   `condition`, `city`, `activity=1` ; pages `limit` + `cursor`) ;
 * - sans `sort` : liste simple, encore lue par les APK déjà installés.
 */
export async function GET(req: Request) {
  const session = await getSession();
  const { searchParams } = new URL(req.url);
  const blocked = await enforceApiSecurity({
    request: req,
    bucket: "wanted",
    session,
    hasCursor: searchParams.has("cursor"),
  });
  if (blocked) return blocked;
  const mine = searchParams.get("mine") === "1";
  const userId = session?.user.id ?? null;

  // La lecture n'attend pas l'entretien (une fois par minute au plus).
  void sweepWanted();

  try {
    if (mine) {
      if (!userId) {
        return NextResponse.json({ error: "Non authentifié" }, { status: 401 });
      }
      const requests = await withDbRetry(() =>
        prisma.wantedRequest.findMany({
          where: { buyerId: userId },
          select: mineSelect,
          orderBy: { createdAt: "desc" },
          take: 50,
        }),
      );
      const now = Date.now();
      return NextResponse.json({
        requests: (await withOfferCount(requests)).map(({ need, ...row }) => {
          const ended = row.status === "OPEN" && row.expiresAt.getTime() <= now;
          return {
            ...row,
            status: ended ? "EXPIRED" : row.status,
            requestCount: need?.requestCount ?? 0,
            interestCount: need?.interestCount ?? 0,
            isOwner: true,
          };
        }),
      });
    }

    if (searchParams.has("sort")) {
      const query = parseMarketQuery(searchParams);
      if (!query) {
        return NextResponse.json({ error: "Filtre invalide" }, { status: 400 });
      }
      return NextResponse.json(await loadMarket(query, userId));
    }

    const category = searchParams.get("category");
    const condition = searchParams.get("condition");
    const cursorRaw = searchParams.get("cursor");
    const paginated = searchParams.has("limit") || Boolean(cursorRaw);
    const limit = paginated
      ? parseListLimit(searchParams.get("limit"), PUBLIC_PAGE_SIZE)
      : 80;
    const cursor = decodeTimeIdCursor(cursorRaw);
    const fetched = await withDbRetry(() =>
      prisma.wantedRequest.findMany({
        where: {
          status: "OPEN",
          expiresAt: { gt: new Date() },
          // Les siennes viennent de `?mine=1`.
          ...(userId ? { buyerId: { not: userId } } : {}),
          ...(category ? { category: { in: categoryFilter(category) } } : {}),
          ...(condition === "NEW_SHOP" || condition === "USED"
            ? { condition }
            : {}),
          ...(cursor ? timeIdCursorWhere(cursor) : {}),
        },
        select: publicSelect,
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        take: limit + 1,
      }),
    );
    const { page, nextCursor } = pageFromRows(fetched, limit);
    return NextResponse.json({ requests: await withOfferCount(page), nextCursor });
  } catch (error) {
    console.error("[wanted GET]", error);
    return NextResponse.json(
      { error: "Demandes indisponibles" },
      { status: 500 },
    );
  }
}

export async function POST(req: Request) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: "Non authentifié" }, { status: 401 });
  }
  const blocked = await enforceApiSecurity({ request: req, bucket: "wanted", session });
  if (blocked) return blocked;
  const refused = await refuseWorkAccountPurchase(session.user.id);
  if (refused) return refused;

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "JSON invalide" }, { status: 400 });
  }

  const many = createManySchema.safeParse(body);
  const single = createSchema.safeParse(body);
  const items = many.success
    ? many.data.items
    : single.success
      ? [single.data]
      : null;
  const place = many.success ? many.data : single.success ? single.data : null;
  if (!items || !place) {
    return NextResponse.json({ error: "Données invalides" }, { status: 400 });
  }

  try {
    const openCount = await withDbRetry(() =>
      prisma.wantedRequest.count({
        where: {
          buyerId: session.user.id,
          status: "OPEN",
          expiresAt: { gt: new Date() },
        },
      }),
    );
    if (openCount + items.length > WANTED_OPEN_LIMIT) {
      return NextResponse.json(
        {
          error: `Maximum ${WANTED_OPEN_LIMIT} demandes ouvertes — clôturez-en avant d’en ajouter ${items.length}`,
        },
        { status: 400 },
      );
    }

    const expiresAt = wantedExpiresAt();
    const city = place.city?.trim() || "Kinshasa";
    const commune = place.commune?.trim() || null;
    const quartier = place.quartier?.trim() || null;
    const avenue = place.avenue?.trim() || null;

    const rows = items.map((item) => ({
      ...item,
      category: storedCategory(item.category, item.title),
    }));
    const requests = await withDbRetry(() =>
      prisma.$transaction(async (tx) => {
        // Toujours dans le même ordre : deux envois simultanés ne se bloquent pas.
        const needs = new Map<(typeof rows)[number], string>();
        for (const row of [...rows].sort((x, y) =>
          needKey(x.title).localeCompare(needKey(y.title)),
        )) {
          needs.set(row, await needIdFor(tx, { ...row, city }));
        }
        const created = [];
        for (const row of rows) {
          created.push(
            await tx.wantedRequest.create({
              data: {
                buyerId: session.user.id,
                needId: needs.get(row)!,
                title: row.title,
                description: row.description?.trim() || null,
                images: row.images,
                category: row.category,
                budgetCents: row.budgetCents,
                currency: row.currency,
                condition: row.condition,
                quantity: row.quantity ?? null,
                city,
                commune,
                quartier,
                avenue,
                expiresAt,
              },
              select: publicSelect,
            }),
          );
        }
        // Qui publie une demande n'est plus compté parmi les intéressés.
        const needIds = [...needs.values()];
        await tx.wantedInterest.deleteMany({
          where: { userId: session.user.id, needId: { in: needIds } },
        });
        await refreshNeeds(tx, needIds);
        return created;
      }),
    );

    return NextResponse.json(
      { request: requests[0], requests },
      { status: 201 },
    );
  } catch (error) {
    console.error("[wanted POST]", error);
    return NextResponse.json(
      { error: "Impossible de publier la demande" },
      { status: 500 },
    );
  }
}
