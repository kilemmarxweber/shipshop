import { categoryFamily } from "@/lib/categories";
import { packCatalog } from "@/lib/growth/campaign-packs";
import { listActiveChallenges } from "@/lib/growth/challenge";
import { firstVisualUrl, isProbablyVideo } from "@/lib/growth/challenge-look";
import { challengeProductCueFromRow } from "@/lib/growth/challenge-product";
import {
    parseChallengeSpotlight,
    spotlightCoverCandidates,
} from "@/lib/growth/challenge-spotlight";
import { enrichLiveTeasers } from "@/lib/growth/enrich-live-teasers";
import { prisma, withDbRetry } from "@/lib/prisma";
import { enforceApiSecurity } from "@/lib/security";
import { getSession } from "@/lib/session";
import { NextResponse } from "next/server";
import { OPEN_SHOP } from "@/lib/shop-open";

type HighlightProduct = {
  id: string;
  title: string;
  category: string;
  images: string[];
  soundtrack: { audioUrl: string; durationMs?: number } | null;
  soundtrackStartMs?: number;
  shop: {
    name: string;
    logoUrl: string | null;
    owner: { name: string; image: string | null } | null;
  };
  _count: { likes: number };
};

function pickHighlights(products: HighlightProduct[]) {
  const used = new Set<string>();
  const take = (pred: (product: HighlightProduct) => boolean) => {
    const found = products.find(
      (product) =>
        !used.has(product.id) &&
        pred(product) &&
        firstVisualUrl(product.images),
    );
    if (found) used.add(found.id);
    return found ?? null;
  };

  const slots = [
    take(
      (product) =>
        product.images.some(isProbablyVideo) || Boolean(product.soundtrack),
    ),
    take((product) => categoryFamily(product.category) === "Mode"),
    take((product) => product.category === "Beauté"),
    take(
      (product) => categoryFamily(product.category) !== "Mode" && product.category !== "Beauté",
    ),
  ].filter((row): row is HighlightProduct => Boolean(row));

  for (const product of products) {
    if (slots.length >= 4) break;
    if (!used.has(product.id) && firstVisualUrl(product.images)) {
      used.add(product.id);
      slots.push(product);
    }
  }
  return slots.slice(0, 4);
}

export async function GET(req: Request) {
  const session = await getSession();
  const blocked = await enforceApiSecurity({
    request: req,
    bucket: "growth",
    session,
  });
  if (blocked) return blocked;
  const active = await listActiveChallenges();
  const challengeIds = active.map((row) => row.id);

  const [doneRows, participantRows, stories, lives, catalog] =
    await Promise.all([
      session && challengeIds.length
        ? withDbRetry(() =>
            prisma.challengeCompletion.findMany({
              where: {
                userId: session.user.id,
                challengeId: { in: challengeIds },
              },
              select: { challengeId: true },
            }),
          )
        : Promise.resolve([]),
      challengeIds.length
        ? withDbRetry(() =>
            prisma.challengeCompletion.findMany({
              where: { challengeId: { in: challengeIds } },
              orderBy: { createdAt: "desc" },
              take: 40,
              select: {
                challengeId: true,
                user: { select: { name: true, image: true } },
              },
            }),
          )
        : Promise.resolve([]),
      withDbRetry(() =>
        prisma.brandCampaign.findMany({
          where: {
            status: "ACTIVE",
            kind: "STORY",
          },
          orderBy: { createdAt: "desc" },
          take: 12,
          select: {
            id: true,
            title: true,
            kind: true,
            objective: true,
            body: true,
            mediaUrl: true,
            ctaUrl: true,
            productId: true,
            category: true,
          },
        }),
      ),
      withDbRetry(() =>
        prisma.creatorLive.findMany({
          where: { status: { in: ["LIVE", "PAUSED"] } },
          orderBy: { startedAt: "desc" },
          take: 8,
          select: {
            id: true,
            title: true,
            status: true,
            startedAt: true,
            viewerPeak: true,
            giftCents: true,
            user: { select: { id: true, name: true, image: true } },
            product: {
              select: {
                id: true,
                title: true,
                images: true,
                priceCents: true,
                shop: {
                  select: { name: true, slug: true, logoUrl: true },
                },
              },
            },
          },
        }),
      ),
      withDbRetry(() =>
        prisma.product.findMany({
          where: {
            status: "ACTIVE",
            quantity: { gt: 0 },
            wantedRequestId: null,
            shop: OPEN_SHOP,
          },
          orderBy: { createdAt: "desc" },
          take: 28,
          select: {
            id: true,
            title: true,
            category: true,
            images: true,
            soundtrackStartMs: true,
            soundtrack: { select: { audioUrl: true, durationMs: true } },
            shop: {
              select: {
                name: true,
                logoUrl: true,
                owner: { select: { name: true, image: true } },
              },
            },
            _count: { select: { likes: true } },
          },
        }),
      ),
    ]);

  const doneIds = new Set(doneRows.map((row) => row.challengeId));
  const facesByChallenge = new Map<
    string,
    { name: string; image: string | null }[]
  >();
  for (const row of participantRows) {
    const list = facesByChallenge.get(row.challengeId) ?? [];
    if (list.length < 3) {
      list.push({ name: row.user.name, image: row.user.image });
      facesByChallenge.set(row.challengeId, list);
    }
  }

  // Lives suivis par l’utilisateur connecté → bulle / cloche plus fortes
  const liveHostIds = [
    ...new Set(lives.map((row) => row.user.id).filter(Boolean)),
  ];
  let followedHostIds = new Set<string>();
  if (session && liveHostIds.length) {
    const [directFollows, shopFollows] = await Promise.all([
      withDbRetry(() =>
        prisma.userFollow.findMany({
          where: {
            followerId: session.user.id,
            creatorId: { in: liveHostIds },
          },
          select: { creatorId: true },
        }),
      ),
      withDbRetry(() =>
        prisma.shopFollow.findMany({
          where: {
            userId: session.user.id,
            shop: { ownerUserId: { in: liveHostIds } },
          },
          select: { shop: { select: { ownerUserId: true } } },
        }),
      ),
    ]);
    followedHostIds = new Set([
      ...directFollows.map((row) => row.creatorId),
      ...shopFollows
        .map((row) => row.shop.ownerUserId)
        .filter((id): id is string => Boolean(id)),
    ]);
  }
  const enrichedLives = await enrichLiveTeasers(lives);
  const publicLives = enrichedLives.map((row) => ({
    ...row,
    followedByMe: followedHostIds.has(row.user.id),
  }));

  // Stories : ne renvoyer un productId que s’il pointe encore vers un produit actif
  const storyProductIds = [
    ...new Set(
      stories
        .map((row) => row.productId)
        .filter((id): id is string => Boolean(id)),
    ),
  ];
  const liveStoryProducts = storyProductIds.length
    ? await withDbRetry(() =>
        prisma.product.findMany({
          where: { id: { in: storyProductIds }, status: "ACTIVE", shop: OPEN_SHOP },
          select: { id: true },
        }),
      )
    : [];
  const liveStoryProductIds = new Set(liveStoryProducts.map((row) => row.id));
  const safeStories = stories.map((row) => ({
    ...row,
    productId:
      row.productId && liveStoryProductIds.has(row.productId)
        ? row.productId
        : null,
  }));

  const open = active.filter((row) => !doneIds.has(row.id));
  const challenges = open.map((challenge) => {
    const cue = challengeProductCueFromRow({
      productFocus:
        "productFocus" in challenge ? (challenge.productFocus as string) : null,
      productTeaser:
        "productTeaser" in challenge ? challenge.productTeaser : null,
      product:
        "product" in challenge
          ? (challenge.product as {
              id: string;
              title: string;
              images: string[];
              priceCents: number;
              currency: string;
              shop: { name: string };
            } | null)
          : null,
      firstVisual: firstVisualUrl,
    });
    const spotlight = parseChallengeSpotlight(
      "spotlight" in challenge ? challenge.spotlight : null,
    );
    const productCovers = cue?.image ? [cue.image] : [];
    const fallbackCovers = [
      ...catalog.filter((product) => categoryFamily(product.category) === categoryFamily(challenge.category)),
      ...catalog.filter((product) => categoryFamily(product.category) !== categoryFamily(challenge.category)),
    ]
      .map((product) => firstVisualUrl(product.images))
      .filter((url): url is string => Boolean(url));
    const coverCandidates = spotlightCoverCandidates(spotlight, [
      ...productCovers,
      ...fallbackCovers,
    ]).slice(0, 4);
    const linked =
      "event" in challenge && challenge.event
        ? (challenge.event as {
            id: string;
            title: string;
            imageUrl: string | null;
            currency: string;
            fxCdfPerUsd: number;
            fxKwPerUsd: number;
            organizerName: string;
            organizerKind: string;
            status: string;
            startsAt: Date;
            venue: string;
            city: string;
            ticketTypes: { priceCents: number; name: string }[];
          })
        : null;
    const fromPriceCents =
      linked && linked.ticketTypes.length
        ? Math.min(...linked.ticketTypes.map((type) => type.priceCents))
        : null;
    return {
      id: challenge.id,
      title: challenge.title,
      body: challenge.body,
      category: challenge.category,
      city: challenge.city,
      endsAt: challenge.endsAt.toISOString(),
      completions: challenge.completions,
      done: false,
      coverUrl: coverCandidates[0] ?? null,
      coverCandidates,
      spotlight,
      participants: facesByChallenge.get(challenge.id) ?? [],
      product: cue,
      event: linked
        ? {
            id: linked.id,
            title: linked.title,
            imageUrl: linked.imageUrl,
            currency: linked.currency,
            fxCdfPerUsd: linked.fxCdfPerUsd,
            fxKwPerUsd: linked.fxKwPerUsd,
            organizerName: linked.organizerName,
            organizerKind: linked.organizerKind,
            status: linked.status,
            startsAt: linked.startsAt.toISOString(),
            venue: linked.venue,
            city: linked.city,
            fromPriceCents,
          }
        : null,
    };
  });

  const highlights = pickHighlights(catalog);
  const highlightIds = highlights.map((row) => row.id);
  const viewRows = highlightIds.length
    ? await withDbRetry(() =>
        prisma.productDwell.groupBy({
          by: ["productId"],
          where: { productId: { in: highlightIds } },
          _sum: { viewCount: true },
        }),
      )
    : [];
  const viewsById = new Map(
    viewRows.map((row) => [row.productId, row._sum.viewCount ?? 0]),
  );

  return NextResponse.json(
    {
      challenges,
      challenge: challenges[0] ?? null,
      highlights: highlights.map((row) => ({
        id: row.id,
        title: row.title,
        category: row.category,
        imageUrl: firstVisualUrl(row.images),
        images: row.images,
        soundtrack: row.soundtrack,
        soundtrackStartMs: row.soundtrackStartMs,
        hasVideo:
          row.images.some(isProbablyVideo) || Boolean(row.soundtrack?.audioUrl),
        likesCount: row._count.likes,
        viewsCount: viewsById.get(row.id) ?? 0,
        creator: {
          name: row.shop.owner?.name ?? row.shop.name,
          image: row.shop.owner?.image ?? row.shop.logoUrl,
        },
      })),
      stories: safeStories,
      lives: publicLives,
      packs: packCatalog(),
    },
    {
      headers: {
        "Cache-Control": "no-store, max-age=0",
      },
    },
  );
}
