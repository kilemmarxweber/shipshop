import { NextResponse } from "next/server";
import { assertChipShopOwner } from "@/lib/kyc";
import { reachablePhone } from "@/lib/phone";
import { prisma, withDbRetry } from "@/lib/prisma";
import { getSession } from "@/lib/session";

type ContactRow = {
  id: string;
  name: string;
  email: string;
  phone: string | null;
  kind: "buyer" | "follower" | "invitee" | "self";
  shopName?: string | null;
  productTitles?: string[];
  ordersCount?: number;
  totalSpentCents?: number;
  followedAt?: string | null;
  inviteStatus?: string | null;
  invitedAt?: string | null;
};

/** Commandes lues pour citer les articles achetés, les plus récentes d'abord. */
const RECENT_ORDERS = 2000;

/**
 * Contacts du vendeur :
 * - acheteurs de ses produits
 * - abonnés (followers) de ses boutiques
 * - personnes qu'il a invitées (+ lui-même)
 * Owner plateforme : toutes les boutiques. `shopId` limite les contacts à une
 * boutique ; `shops` reste la liste entière, pour pouvoir en changer.
 */
export async function GET(req: Request) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: "Non authentifié" }, { status: 401 });
  }

  try {
    const shopIdParam = new URL(req.url).searchParams.get("shopId");
    const { isOwner } = await assertChipShopOwner(session.user.id);

    const shops = await withDbRetry(() =>
      prisma.shop.findMany({
        where: isOwner ? {} : { ownerUserId: session.user.id },
        select: { id: true, name: true, slug: true, ownerUserId: true },
        orderBy: { name: "asc" },
      }),
    );

    if (shopIdParam && !shops.some((shop) => shop.id === shopIdParam)) {
      return NextResponse.json(
        { error: "Boutique hors de votre périmètre" },
        { status: 403 },
      );
    }

    if (shops.length === 0) {
      return NextResponse.json({
        shops: [],
        buyers: [],
        followers: [],
        invitees: [],
        self: null,
      });
    }

    const shopIds = shopIdParam ? [shopIdParam] : shops.map((s) => s.id);
    const shopNameById = new Map(shops.map((s) => [s.id, s.name]));

    const me = await withDbRetry(() =>
      prisma.user.findUnique({
        where: { id: session.user.id },
        select: { id: true, name: true, email: true, phone: true },
      }),
    );

    const [totals, orders, follows, invitations] = await Promise.all([
      // Compté par la base : aucun acheteur n'est oublié, même ancien.
      withDbRetry(() =>
        prisma.order.groupBy({
          by: ["buyerId"],
          where: { shopId: { in: shopIds } },
          _count: { _all: true },
          _sum: { productCents: true, amountCents: true, totalCents: true },
        }),
      ),
      withDbRetry(() =>
        prisma.order.findMany({
          where: { shopId: { in: shopIds } },
          select: {
            buyerId: true,
            shopId: true,
            product: { select: { title: true } },
          },
          orderBy: { createdAt: "desc" },
          take: RECENT_ORDERS,
        }),
      ),
      withDbRetry(() =>
        prisma.shopFollow.findMany({
          where: { shopId: { in: shopIds } },
          select: {
            createdAt: true,
            shopId: true,
            user: {
              select: { id: true, name: true, email: true, phone: true },
            },
          },
          orderBy: { createdAt: "desc" },
        }),
      ),
      withDbRetry(() =>
        prisma.invitation.findMany({
          where: { inviterId: session.user.id },
          select: {
            id: true,
            email: true,
            status: true,
            role: true,
            createdAt: true,
          },
          orderBy: { createdAt: "desc" },
        }),
      ),
    ]);

    const buyerUsers = await withDbRetry(() =>
      prisma.user.findMany({
        where: { id: { in: totals.map((t) => t.buyerId) } },
        select: { id: true, name: true, email: true, phone: true },
      }),
    );
    const buyerById = new Map(buyerUsers.map((u) => [u.id, u]));
    const recent = new Map<
      string,
      { shopName: string | null; titles: Set<string> }
    >();
    for (const o of orders) {
      const seen = recent.get(o.buyerId);
      if (seen) seen.titles.add(o.product.title);
      else
        recent.set(o.buyerId, {
          shopName: shopNameById.get(o.shopId) ?? null,
          titles: new Set([o.product.title]),
        });
    }

    const buyers: ContactRow[] = totals
      .flatMap((t): ContactRow[] => {
        const user = buyerById.get(t.buyerId);
        if (!user) return [];
        const sum = t._sum;
        return [
          {
            id: user.id,
            name: user.name,
            email: user.email,
            phone: reachablePhone(user.phone),
            kind: "buyer",
            shopName: recent.get(user.id)?.shopName ?? null,
            ordersCount: t._count._all,
            totalSpentCents:
              sum.productCents || sum.amountCents || sum.totalCents || 0,
            productTitles: [...(recent.get(user.id)?.titles ?? [])].slice(0, 8),
          },
        ];
      })
      .sort((a, b) => (b.ordersCount ?? 0) - (a.ordersCount ?? 0));

    const followerMap = new Map<string, ContactRow>();
    for (const f of follows) {
      if (followerMap.has(f.user.id)) continue;
      followerMap.set(f.user.id, {
        id: f.user.id,
        name: f.user.name,
        email: f.user.email,
        phone: reachablePhone(f.user.phone),
        kind: "follower",
        shopName: shopNameById.get(f.shopId) ?? null,
        followedAt: f.createdAt.toISOString(),
      });
    }
    const followers = [...followerMap.values()];

    const inviteEmails = [
      ...new Set(invitations.map((i) => i.email.toLowerCase())),
    ];
    const inviteUsers =
      inviteEmails.length === 0
        ? []
        : await withDbRetry(() =>
            prisma.user.findMany({
              where: {
                email: {
                  in: inviteEmails,
                  mode: "insensitive",
                },
              },
              select: { id: true, name: true, email: true, phone: true },
            }),
          );
    const userByEmail = new Map(
      inviteUsers.map((u) => [u.email.toLowerCase(), u]),
    );

    const invitees: ContactRow[] = invitations.map((inv) => {
      const u = userByEmail.get(inv.email.toLowerCase());
      return {
        id: u?.id ?? inv.id,
        name: u?.name ?? inv.email.split("@")[0] ?? inv.email,
        email: inv.email,
        phone: reachablePhone(u?.phone),
        kind: "invitee",
        inviteStatus: inv.status,
        invitedAt: inv.createdAt.toISOString(),
      };
    });

    const self: ContactRow | null = me
      ? {
          id: me.id,
          name: me.name,
          email: me.email,
          phone: reachablePhone(me.phone),
          kind: "self",
        }
      : null;

    return NextResponse.json({
      shops: shops.map((s) => ({ id: s.id, name: s.name, slug: s.slug })),
      self,
      buyers,
      followers,
      invitees,
      counts: {
        buyers: buyers.length,
        followers: followers.length,
        invitees: invitees.length,
      },
    });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Erreur contacts";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
