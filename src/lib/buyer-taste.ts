import { categoryFamily } from "@/lib/categories";
import { prisma, withDbRetry } from "@/lib/prisma";
import {
  addTasteWeight,
  emptyTaste,
  normalizeTaste,
  tasteTokens,
  type BuyerTaste,
} from "@/lib/taste-tokens";

const LIKE_W = 3;
const COMMENT_W = 3.5;
const WANTED_W = 5;
const DWELL_W = 2.2;
/** Regardé au moins 30 s : vrai intérêt (signal fort, ≈ un like). */
const DWELL_STRONG_MS = 30_000;
/** Un signal récent compte plus qu'un vieux (demi-vie ~3 semaines). */
const RECENCY_DAYS = 30;

function recencyFactor(at: Date, now: number) {
  const days = Math.max(0, (now - at.getTime()) / 86_400_000);
  return 0.35 + 0.65 * Math.exp(-days / RECENCY_DAYS);
}
const ORDER_W = 2.5;

function addProductSignals(
  taste: BuyerTaste,
  product: { title: string; category: string; shopId: string } | null,
  weight: number,
) {
  if (!product) return;
  addTasteWeight(taste.categories, categoryFamily(product.category), weight);
  addTasteWeight(taste.shopIds, product.shopId, weight * 0.85);
  for (const token of tasteTokens(product.title)) {
    addTasteWeight(taste.tokens, token, weight);
  }
}

/** Le goût change lentement : gardé une minute, les pages du fil le relisent. */
const TTL_MS = 60_000;
const recent = new Map<string, { at: number; taste: Promise<BuyerTaste> }>();

export function loadBuyerTaste(userId: string): Promise<BuyerTaste> {
  const hit = recent.get(userId);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.taste;
  if (recent.size >= 500) recent.clear();
  const taste = readBuyerTaste(userId);
  recent.set(userId, { at: Date.now(), taste });
  taste.catch(() => recent.delete(userId));
  return taste;
}

/** Goût acheteur : likes, commentaires, « je cherche », temps de vue, achats. */
async function readBuyerTaste(userId: string): Promise<BuyerTaste> {
  const taste = emptyTaste();
  const [likes, comments, wanted, dwells, orders] = await Promise.all([
    withDbRetry(() =>
      prisma.productLike.findMany({
        where: { userId },
        orderBy: { createdAt: "desc" },
        take: 80,
        select: {
          createdAt: true,
          product: { select: { title: true, category: true, shopId: true } },
        },
      }),
    ),
    withDbRetry(() =>
      prisma.productComment.findMany({
        where: { userId },
        orderBy: { createdAt: "desc" },
        take: 80,
        select: {
          product: { select: { title: true, category: true, shopId: true } },
        },
      }),
    ),
    withDbRetry(() =>
      prisma.wantedRequest.findMany({
        where: { buyerId: userId, status: "OPEN" },
        orderBy: { createdAt: "desc" },
        take: 20,
        select: { title: true, category: true },
      }),
    ),
    withDbRetry(() =>
      prisma.productDwell.findMany({
        where: { userId, dwellMs: { gte: 12_000 } },
        orderBy: { dwellMs: "desc" },
        take: 60,
        select: {
          dwellMs: true,
          lastSeenAt: true,
          product: { select: { title: true, category: true, shopId: true } },
        },
      }),
    ),
    withDbRetry(() =>
      prisma.order.findMany({
        where: {
          buyerId: userId,
          status: { notIn: ["CANCELLED", "REFUNDED", "FAILED"] },
        },
        orderBy: { createdAt: "desc" },
        take: 40,
        select: {
          product: { select: { title: true, category: true, shopId: true } },
        },
      }),
    ),
  ]);

  const now = Date.now();
  for (const row of likes) {
    addProductSignals(taste, row.product, LIKE_W * recencyFactor(row.createdAt, now));
  }
  for (const row of comments) addProductSignals(taste, row.product, COMMENT_W);
  for (const row of wanted) {
    addTasteWeight(taste.categories, categoryFamily(row.category), WANTED_W);
    for (const token of tasteTokens(row.title)) {
      addTasteWeight(taste.tokens, token, WANTED_W);
    }
  }
  for (const row of dwells) {
    const minutes = Math.min(12, row.dwellMs / 60_000);
    // < 30 s : simple curiosité (faible) ; ≥ 30 s : intérêt réel (fort).
    const strength = row.dwellMs >= DWELL_STRONG_MS ? 1.6 : 0.35;
    addProductSignals(
      taste,
      row.product,
      DWELL_W * strength * Math.log1p(minutes * 4) *
        recencyFactor(row.lastSeenAt, now),
    );
  }
  for (const row of orders) addProductSignals(taste, row.product, ORDER_W);

  return normalizeTaste(taste);
}

export function topTasteKeys(map: Map<string, number>, n: number) {
  return [...map.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, n)
    .map(([key]) => key);
}
