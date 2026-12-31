/**
 * Volet d'achat : ce que l'acheteur voit du vendeur, sans rien inventer
 * (vérification réelle, commune, ventes remises, taux du franc du Business).
 */
import { NextResponse } from "next/server";

import { prisma, withDbRetry } from "@/lib/prisma";
import { isShopOpen, TYPE_ACTIVE } from "@/lib/shop-open";

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  try {
    const product = await withDbRetry(() =>
      prisma.product.findUnique({
        where: { id },
        select: {
          status: true,
          shop: {
            select: {
              id: true,
              isActive: true,
              businessType: TYPE_ACTIVE,
              verification: true,
              commune: true,
              city: { select: { name: true } },
              fxCdfPerUsd: true,
              fxRateUpdatedAt: true,
            },
          },
        },
      }),
    );
    if (!product || product.status !== "ACTIVE" || !isShopOpen(product.shop)) {
      return NextResponse.json({ error: "Article introuvable" }, { status: 404 });
    }
    const { shop } = product;
    // « Livrée » : l'argent a été libéré après la remise, et pas rendu depuis.
    const delivered = await withDbRetry(() =>
      prisma.order.count({
        where: { shopId: shop.id, escrowReleasedAt: { not: null }, status: { notIn: ["CANCELLED", "REFUNDED"] } },
      }),
    );
    return NextResponse.json({
      verified: shop.verification === "APPROVED",
      area: shop.commune?.trim() || shop.city?.name || null,
      delivered,
      // Sans taux réglé par le Business, aucune conversion n'est affichée.
      cdfPerUsd: shop.fxRateUpdatedAt ? shop.fxCdfPerUsd : null,
    });
  } catch (error) {
    console.error("[api/products/:id/buy-info]", error instanceof Error ? error.message : error);
    return NextResponse.json({ error: "Informations indisponibles" }, { status: 500 });
  }
}
