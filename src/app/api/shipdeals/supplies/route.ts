/**
 * ShipDeal 2.0 — approvisionnements (lots) des précommandes.
 *
 * GET  ?shopId=&all=1   lots ouverts (all=1 : + clôturés récents)
 * POST                  nouveau lot { shopId, productId, expectedQty, ... }
 */
import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma, withDbRetry } from "@/lib/prisma";
import { getSession } from "@/lib/session";
import { loadSupplies } from "@/lib/shipdeal-preorder/dashboard";
import {
  forbidden,
  preorderErrorResponse,
  readJson,
  resolveSellerShopIds,
  unauthorized,
} from "@/lib/shipdeal-preorder/http";
import { sendPreorderNotices } from "@/lib/shipdeal-preorder/notify";
import { createSupply } from "@/lib/shipdeal-preorder/service";
import { assertCanManageShop } from "@/lib/shop-access";

export async function GET(req: Request) {
  const session = await getSession();
  if (!session) return unauthorized();
  const url = new URL(req.url);
  const scope = await resolveSellerShopIds(session.user.id, url.searchParams.get("shopId"));
  if (!scope.ok) return scope.response;
  try {
    const supplies = await loadSupplies(scope.shopIds, {
      includeClosed: url.searchParams.get("all") === "1",
    });
    return NextResponse.json({ supplies });
  } catch (error) {
    return preorderErrorResponse(error, "supplies", "Chargement impossible");
  }
}

const text = (max: number) => z.string().trim().max(max).optional().nullable();

const createSchema = z.object({
  shopId: z.string().min(1).max(64),
  productId: z.string().min(1).max(64),
  optionColor: text(60),
  optionSize: text(60),
  expectedQty: z.number().int().min(1).max(100_000),
  supplierName: text(120),
  supplierRef: text(120),
  note: text(500),
  estimatedAt: z.string().datetime().optional().nullable(),
  status: z.enum(["PLANNED", "ORDERED"]).optional(),
  dealIds: z.array(z.string().min(1).max(64)).max(200).optional(),
});

export async function POST(req: Request) {
  const session = await getSession();
  if (!session) return unauthorized();
  const body = await readJson(req, createSchema);
  if (!body.ok) return body.response;
  const input = body.data;
  const access = await assertCanManageShop(session.user.id, input.shopId);
  if (!access.ok) return forbidden(access.status);

  const estimatedAt = input.estimatedAt ? new Date(input.estimatedAt) : null;
  if (estimatedAt && estimatedAt.getTime() < Date.now() - 3600_000) {
    return NextResponse.json(
      { error: "La date estimée doit être dans le futur" },
      { status: 400 },
    );
  }

  try {
    const result = await withDbRetry(() =>
      prisma.$transaction(
        (tx) =>
          createSupply(tx, {
            ...input,
            estimatedAt,
            dealIds: input.dealIds?.length ? input.dealIds : undefined,
            actorUserId: session.user.id,
          }),
        { timeout: 30_000 },
      ),
    );
    await sendPreorderNotices(result.notices);
    return NextResponse.json(
      { supply: result.supply, linkedDealIds: result.linkedDealIds },
      { status: 201 },
    );
  } catch (error) {
    return preorderErrorResponse(error, "supply create", "Création impossible");
  }
}
