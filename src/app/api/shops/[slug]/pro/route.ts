import { withWalletPin } from "@/lib/security/wallet-pin/guard";
import { refusePendingPasswordChange } from "@/lib/security/money-access";
import * as Sentry from "@sentry/nextjs";
import { NextResponse } from "next/server";
import { prisma, withDbRetry } from "@/lib/prisma";
import { getSession } from "@/lib/session";
import { assertCanManageShop } from "@/lib/shop-access";
import { purchaseShipPro, ShipProError, shipProPrice } from "@/lib/shippro";

/** Prix à confirmer avec le code PIN, dans la devise de la boutique. */
export async function GET(_req: Request, { params }: { params: Promise<{ slug: string }> }) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Non authentifié" }, { status: 401 });
  const { slug } = await params;
  const shop = await withDbRetry(() =>
    prisma.shop.findFirst({
      where: { slug },
      select: { id: true, currency: true, fxCdfPerUsd: true, fxKwPerUsd: true },
    }),
  );
  if (!shop) return NextResponse.json({ error: "Introuvable" }, { status: 404 });
  const access = await assertCanManageShop(session.user.id, shop.id);
  if (!access.ok) return NextResponse.json({ error: "Accès refusé" }, { status: 403 });
  return NextResponse.json(shipProPrice(shop));
}

/**
 * Active ou prolonge ShipPro (30 jours, 10 $US dans la devise de la boutique).
 * En-tête `Idempotency-Key` conseillé : la même demande rejouée (double clic,
 * réseau coupé) ne débite qu'une fois. Logique d'argent : `@/lib/shippro`.
 */
async function handlePOST(
  req: Request,
  { params }: { params: Promise<{ slug: string }> },
) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json(
      { error: "Non authentifié", code: "UNAUTHENTICATED" },
      { status: 401 },
    );
  }
  const pending = await refusePendingPasswordChange(session.user.id);
  if (pending) return pending;
  const { slug } = await params;
  const shop = await withDbRetry(() =>
    prisma.shop.findFirst({ where: { slug }, select: { id: true } }),
  );
  if (!shop) {
    return NextResponse.json(
      { error: "Introuvable", code: "SHOP_NOT_FOUND" },
      { status: 404 },
    );
  }
  const access = await assertCanManageShop(session.user.id, shop.id);
  if (!access.ok) {
    return NextResponse.json(
      { error: "Accès refusé", code: "FORBIDDEN" },
      { status: 403 },
    );
  }

  try {
    const result = await purchaseShipPro({
      shopId: shop.id,
      actorUserId: session.user.id,
      idempotencyKey: req.headers.get("idempotency-key"),
    });
    return NextResponse.json(result);
  } catch (error) {
    if (error instanceof ShipProError) {
      // Refus métier (solde, doublon…) : réponse lisible, pas d'erreur 500.
      return NextResponse.json(
        { error: error.message, code: error.code, ...error.details },
        { status: error.status },
      );
    }
    Sentry.captureException(error, { tags: { feature: "shippro" } });
    console.error("[shippro]", error);
    return NextResponse.json(
      {
        error: "ShipPro n'a pas pu être activé à cause d'une erreur technique. Réessaie dans un instant.",
        code: "INTERNAL_ERROR",
      },
      { status: 500 },
    );
  }
}

export const POST = withWalletPin(["shop.pro"], handlePOST);
