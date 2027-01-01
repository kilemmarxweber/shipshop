import { NextResponse } from "next/server";
import { z } from "zod";
import { assertChipShopOwner, kycPublic } from "@/lib/kyc";
import { ageProfile } from "@/lib/age";
import { shopFxRates, WALLET_BALANCE_SELECT, walletUsdCents } from "@/lib/money";
import { reachablePhone } from "@/lib/phone";
import { prisma, withDbRetry } from "@/lib/prisma";
import { MEASURES_SELECT } from "@/lib/product-measures.server";
import { getSession } from "@/lib/session";
import { closedShopMessage, SHOP_CLOSED_CODE } from "@/lib/shop-open";

/**
 * Liste plateforme :
 * - vendors = toutes les boutiques (+ proprio), quelle que soit leur
 *   organisation : sinon leurs vendeurs passeraient pour des clients
 * - clients = members sans aucune boutique (pas vendeurs)
 *
 * Sans les articles (trop lourd sur toute la plateforme) : `?shopId=` donne
 * ceux d'une boutique.
 */
export async function GET(req: Request) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: "Non authentifié" }, { status: 401 });
  }

  const { isOwner, org } = await assertChipShopOwner(session.user.id);
  if (!isOwner) {
    return NextResponse.json(
      { error: "Réservé à l'owner ou à un admin Kuetu Shop" },
      { status: 403 },
    );
  }

  const shopId = new URL(req.url).searchParams.get("shopId");

  try {
    if (shopId) {
      const products = await withDbRetry(() =>
        prisma.product.findMany({
          where: { shopId },
          select: {
            id: true,
            title: true,
            description: true,
            status: true,
            priceCents: true,
            currency: true,
            quantity: true,
            category: true,
            images: true,
            ...MEASURES_SELECT,
            location: true,
            _count: { select: { orders: true } },
          },
          orderBy: { updatedAt: "desc" },
        }),
      );
      return NextResponse.json({
        products: products.map(({ _count, ...product }) => ({
          ...product,
          ordersCount: _count.orders,
          canDelete: _count.orders === 0,
        })),
      });
    }

    const [shops, productCounts, members] = await Promise.all([
      withDbRetry(() =>
        prisma.shop.findMany({
          select: {
            id: true,
            name: true,
            slug: true,
            isActive: true,
            description: true,
            logoUrl: true,
            createdAt: true,
            ownerUserId: true,
            fxCdfPerUsd: true,
            fxKwPerUsd: true,
            owner: {
              select: {
                id: true,
                name: true,
                email: true,
                phone: true,
                birthDate: true,
                countryCode: true,
                image: true,
                createdAt: true,
                liveAccessGrantedAt: true,
                sellerKyc: true,
                wallet: { select: WALLET_BALANCE_SELECT },
              },
            },
            _count: {
              select: {
                products: true,
                orders: true,
              },
            },
          },
          orderBy: { createdAt: "desc" },
        }),
      ),
      withDbRetry(() =>
        prisma.product.groupBy({
          by: ["shopId", "status"],
          _count: { _all: true },
        }),
      ),
      withDbRetry(() =>
        prisma.member.findMany({
          where: { organizationId: org.id },
          orderBy: { createdAt: "desc" },
          include: {
            user: {
              select: {
                id: true,
                name: true,
                email: true,
                phone: true,
                birthDate: true,
                countryCode: true,
                image: true,
                createdAt: true,
                disabledAt: true,
                disabledReason: true,
                liveAccessGrantedAt: true,
                sellerKyc: true,
                wallet: { select: WALLET_BALANCE_SELECT },
                _count: { select: { orders: true } },
              },
            },
          },
        }),
      ),
    ]);

    const sellerUserIds = new Set(
      shops
        .map((s) => s.ownerUserId)
        .filter((id): id is string => Boolean(id)),
    );
    const memberByUserId = new Map(members.map((m) => [m.userId, m]));

    // Table récente : la liste doit s'afficher même si elle n'est pas migrée.
    const deletionRequests = await prisma.accountDeletionRequest
      .findMany({
        where: { status: "PENDING" },
        select: { userId: true, requestedAt: true },
      })
      .catch(() => []);
    const deletionRequestedAt = new Map(
      deletionRequests.map((row) => [row.userId, row.requestedAt]),
    );

    const statusByShop = new Map<string, Record<string, number>>();
    for (const row of productCounts) {
      const byStatus = statusByShop.get(row.shopId) ?? {};
      byStatus[row.status] = row._count._all;
      statusByShop.set(row.shopId, byStatus);
    }

    const vendors = shops.map((shop) => {
      const { _count, owner, fxCdfPerUsd, fxKwPerUsd, ...rest } = shop;
      const ownerMember = owner ? memberByUserId.get(owner.id) : null;
      return {
        ...rest,
        productsCount: _count.products,
        ordersCount: _count.orders,
        productsByStatus: statusByShop.get(shop.id) ?? {},
        owner: owner
          ? {
              id: owner.id,
              name: owner.name,
              email: owner.email,
              phone: reachablePhone(owner.phone),
              ...ageProfile(owner),
              image: owner.image,
              createdAt: owner.createdAt,
              walletBalanceCents: walletUsdCents(
                owner.wallet ?? {},
                shopFxRates({ fxCdfPerUsd, fxKwPerUsd }),
              ),
              liveAccessGranted: Boolean(owner.liveAccessGrantedAt),
              memberId: ownerMember?.id ?? null,
              role: ownerMember?.role ?? "member",
              deletionRequestedAt: deletionRequestedAt.get(owner.id) ?? null,
              kyc: owner.sellerKyc ? kycPublic(owner.sellerKyc) : null,
            }
          : null,
      };
    });

    const clients = members
      .filter((m) => !sellerUserIds.has(m.userId))
      .map((m) => ({
        id: m.user.id,
        memberId: m.id,
        role: m.role,
        name: m.user.name,
        email: m.user.email,
        phone: reachablePhone(m.user.phone),
        ...ageProfile(m.user),
        image: m.user.image,
        createdAt: m.user.createdAt,
        disabledAt: m.user.disabledAt,
        disabledReason: m.user.disabledReason,
        ordersCount: m.user._count.orders,
        walletBalanceCents: walletUsdCents(m.user.wallet ?? {}),
        deletionRequestedAt: deletionRequestedAt.get(m.user.id) ?? null,
        liveAccessGranted: Boolean(m.user.liveAccessGrantedAt),
        kyc: m.user.sellerKyc ? kycPublic(m.user.sellerKyc) : null,
      }))
      // Demandes de suppression en tête : ce sont elles qui attendent.
      .sort(
        (a, b) =>
          Number(Boolean(b.deletionRequestedAt)) -
          Number(Boolean(a.deletionRequestedAt)),
      );

    return NextResponse.json({
      vendors,
      clients,
      counts: {
        vendors: vendors.length,
        clients: clients.length,
      },
    });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Erreur vendeurs admin";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

const patchSchema = z.object({
  shopId: z.string().min(1),
  action: z.enum([
    "activate",
    "deactivate",
    "hide_products",
    "activate_products",
  ]),
  /** 1 à N produits ciblés (obligatoire pour hide/activate_products) */
  productIds: z.array(z.string().min(1)).min(1).max(200).optional(),
});

/** Actions owner sur une boutique / ses produits. */
export async function PATCH(req: Request) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: "Non authentifié" }, { status: 401 });
  }

  const { isOwner } = await assertChipShopOwner(session.user.id);
  if (!isOwner) {
    return NextResponse.json(
      { error: "Réservé à l'owner ou à un admin Kuetu Shop" },
      { status: 403 },
    );
  }

  try {
    const body = patchSchema.parse(await req.json());
    const shop = await withDbRetry(() =>
      prisma.shop.findUnique({
        where: { id: body.shopId },
      }),
    );
    if (!shop) {
      return NextResponse.json({ error: "Business introuvable" }, { status: 404 });
    }

    if (body.action === "activate") {
      if (shop.verification === "PENDING" || shop.verification === "REJECTED") {
        return NextResponse.json(
          {
            error: "Ce Business attend sa vérification : valide-la depuis « Types de Business » avant de le remettre en ligne.",
            code: "BUSINESS_NOT_VERIFIED",
          },
          { status: 409 },
        );
      }
      await withDbRetry(() =>
        prisma.shop.update({
          where: { id: shop.id },
          data: { isActive: true },
        }),
      );
      return NextResponse.json({ ok: true, isActive: true });
    }

    if (body.action === "deactivate") {
      await withDbRetry(() =>
        prisma.$transaction(async (tx) => {
          await tx.shop.update({
            where: { id: shop.id },
            data: { isActive: false },
          });
          await tx.product.updateMany({
            where: { shopId: shop.id, status: "ACTIVE" },
            data: { status: "HIDDEN" },
          });
        }),
      );
      return NextResponse.json({
        ok: true,
        isActive: false,
        productsHidden: true,
      });
    }

    if (body.action === "hide_products" || body.action === "activate_products") {
      const ids = body.productIds ?? [];
      if (ids.length === 0) {
        return NextResponse.json(
          { error: "Sélectionnez au moins un produit" },
          { status: 400 },
        );
      }

      if (body.action === "activate_products" && !shop.isActive) {
        return NextResponse.json(
          { error: closedShopMessage(shop), code: SHOP_CLOSED_CODE },
          { status: 409 },
        );
      }
      // Archiver : ACTIVE → HIDDEN. Republier : les ids choisis → ACTIVE
      // (tous les produits de la boutique peuvent être sélectionnés).
      const result = await withDbRetry(() =>
        prisma.product.updateMany({
          where: {
            shopId: shop.id,
            id: { in: ids },
            ...(body.action === "hide_products"
              ? { status: "ACTIVE" as const }
              : {}),
          },
          data: {
            status:
              body.action === "hide_products" ? "HIDDEN" : "ACTIVE",
          },
        }),
      );
      return NextResponse.json({
        ok: true,
        updated: result.count,
        requested: ids.length,
      });
    }

    return NextResponse.json({ error: "Action inconnue" }, { status: 400 });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Action impossible";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
