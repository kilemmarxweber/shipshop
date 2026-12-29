/**
 * ShipDeal 2.0 — espace vendeur des précommandes.
 *
 * GET  ?shopId=&stage=   tableau de bord (compteurs, besoins, lots, colis)
 * POST { action: "ready", dealIds }                 colis prêts en groupe
 * POST { action: "settings", shopId, autoReady?, preorderEnabled? }
 *      (preorderEnabled : équipe plateforme uniquement, phase pilote)
 */
import { NextResponse } from "next/server";
import { z } from "zod";
import { assertChipShopOwner } from "@/lib/kyc";
import { prisma, withDbRetry } from "@/lib/prisma";
import { getSession } from "@/lib/session";
import { loadSellerDashboard } from "@/lib/shipdeal-preorder/dashboard";
import {
  PREORDER_BLOCK_MESSAGE,
  shopOwnerVerified,
} from "@/lib/shipdeal-preorder/flags";
import {
  forbidden,
  preorderErrorResponse,
  readJson,
  resolveSellerShopIds,
  unauthorized,
} from "@/lib/shipdeal-preorder/http";
import { sendPreorderNotices } from "@/lib/shipdeal-preorder/notify";
import { runRefundDueJob } from "@/lib/shipdeal-preorder/refund-due-job";
import { markReady } from "@/lib/shipdeal-preorder/service";
import { isPreorderStage } from "@/lib/shipdeal-preorder/stages";
import { assertCanManageShop } from "@/lib/shop-access";
import { refuseWorkAccountPurchase } from "@/lib/work-account";

export async function GET(req: Request) {
  const session = await getSession();
  if (!session) return unauthorized();
  const url = new URL(req.url);
  const stageParam = url.searchParams.get("stage");
  if (stageParam && !isPreorderStage(stageParam)) {
    return NextResponse.json({ error: "Étape inconnue" }, { status: 400 });
  }
  const scope = await resolveSellerShopIds(session.user.id, url.searchParams.get("shopId"));
  if (!scope.ok) return scope.response;
  try {
    // Le vendeur a peut-être rechargé : remboursements en attente relancés
    // tout de suite, sans attendre le worker.
    await runRefundDueJob({ shopIds: scope.shopIds, limit: 20 }).catch((error) =>
      console.error("[shipdeal-preorder] refund due (dashboard)", error),
    );
    const dashboard = await loadSellerDashboard(
      scope.shopIds,
      stageParam && isPreorderStage(stageParam) ? stageParam : null,
    );
    return NextResponse.json(dashboard);
  } catch (error) {
    return preorderErrorResponse(error, "dashboard", "Chargement impossible");
  }
}

const schema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("ready"),
    dealIds: z.array(z.string().min(1).max(64)).min(1).max(100),
    shopId: z.string().min(1).max(64).optional(),
  }),
  z.object({
    action: z.literal("settings"),
    shopId: z.string().min(1).max(64),
    autoReady: z.boolean().optional(),
    preorderEnabled: z.boolean().optional(),
  }),
]);

export async function POST(req: Request) {
  const session = await getSession();
  if (!session) return unauthorized();
  const userId = session.user.id;
  const refused = await refuseWorkAccountPurchase(userId);
  if (refused) return refused;
  const body = await readJson(req, schema);
  if (!body.ok) return body.response;
  const input = body.data;

  if (input.action === "settings") {
    const access = await assertCanManageShop(userId, input.shopId);
    if (!access.ok) return forbidden(access.status);
    if (input.preorderEnabled !== undefined) {
      const { isOwner } = await assertChipShopOwner(userId);
      if (!isOwner) {
        return NextResponse.json(
          {
            error: "L'activation des précommandes se fait par l'équipe Kwetu Shop",
            code: "PLATFORM_ONLY",
          },
          { status: 403 },
        );
      }
      if (input.preorderEnabled) {
        // Précommande réservée aux boutiques vérifiées (KYC vendeur approuvé).
        const shop = await withDbRetry(() =>
          prisma.shop.findUnique({
            where: { id: input.shopId },
            select: { ownerUserId: true },
          }),
        );
        if (!(await shopOwnerVerified(prisma, shop?.ownerUserId))) {
          return NextResponse.json(
            {
              error: PREORDER_BLOCK_MESSAGE.SHOP_NOT_VERIFIED,
              code: "SHOP_NOT_VERIFIED",
            },
            { status: 409 },
          );
        }
      }
    }
    try {
      const shop = await withDbRetry(() =>
        prisma.shop.update({
          where: { id: input.shopId },
          data: {
            ...(input.autoReady !== undefined ? { shipDealAutoReady: input.autoReady } : {}),
            ...(input.preorderEnabled !== undefined
              ? { shipDealPreorderEnabled: input.preorderEnabled }
              : {}),
          },
          select: { id: true, shipDealPreorderEnabled: true, shipDealAutoReady: true },
        }),
      );
      return NextResponse.json({ shop });
    } catch (error) {
      return preorderErrorResponse(error, "settings", "Réglage impossible");
    }
  }

  const scope = await resolveSellerShopIds(userId, input.shopId);
  if (!scope.ok) return scope.response;
  try {
    const result = await withDbRetry(() =>
      prisma.$transaction(
        (tx) => markReady(tx, { dealIds: input.dealIds, shopIds: scope.shopIds, actorUserId: userId }),
        { timeout: 30_000 },
      ),
    );
    await sendPreorderNotices(result.notices);
    return NextResponse.json({ ready: result.ready, skipped: result.skipped });
  } catch (error) {
    return preorderErrorResponse(error, "ready", "Action impossible");
  }
}
