/**
 * ShipDeal 2.0 — actions sur un lot d'approvisionnement.
 *
 * POST { action, ... }
 * - update              statut, date estimée (+ motif de retard), quantité…
 * - cancel              lot annulé (seulement si rien n'a été reçu)
 * - receive             réception physique (idempotencyKey obligatoire)
 * - verify              contrôle d'une réception en attente
 * - allocate            attribution (FIFO ou précommandes ciblées)
 * - release_allocation  correction d'une attribution
 * - release_stock       surplus versé au stock libre
 */
import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma, withDbRetry } from "@/lib/prisma";
import { getSession } from "@/lib/session";
import { loadSupplyById } from "@/lib/shipdeal-preorder/dashboard";
import {
  forbidden,
  preorderErrorResponse,
  readJson,
  unauthorized,
} from "@/lib/shipdeal-preorder/http";
import { sendPreorderNotices, type PreorderNotice } from "@/lib/shipdeal-preorder/notify";
import {
  allocateSupply,
  recordReceipt,
  releaseAllocation,
  releaseSurplusToStock,
  updateSupply,
  verifyReceipt,
} from "@/lib/shipdeal-preorder/service";
import { assertCanManageShop } from "@/lib/shop-access";

const text = (max: number) => z.string().trim().max(max).optional().nullable();
const qty = z.number().int().min(0).max(100_000);
const ids = z.array(z.string().min(1).max(64)).min(1).max(200);

const schema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("update"),
    status: z.enum(["ORDERED", "IN_TRANSIT"]).optional(),
    estimatedAt: z.string().datetime().optional().nullable(),
    delayReason: text(300),
    expectedQty: z.number().int().min(1).max(100_000).optional(),
    supplierName: text(120),
    supplierRef: text(120),
    note: text(500),
    linkDealIds: ids.optional(),
  }),
  z.object({ action: z.literal("cancel") }),
  z.object({
    action: z.literal("receive"),
    idempotencyKey: z.string().trim().min(8).max(120),
    receivedQty: qty,
    acceptedQty: qty.optional().nullable(),
    damagedQty: qty.optional().nullable(),
    missingQty: qty.optional().nullable(),
    note: text(500),
    photos: z.array(z.string().url().max(500)).max(8).optional(),
  }),
  z.object({
    action: z.literal("verify"),
    receiptId: z.string().min(1).max(64),
    acceptedQty: qty,
    damagedQty: qty.optional(),
    missingQty: qty.optional(),
    note: text(500),
  }),
  z.object({
    action: z.literal("allocate"),
    dealIds: ids.optional(),
    maxUnits: z.number().int().min(1).max(100_000).optional(),
  }),
  z.object({
    action: z.literal("release_allocation"),
    allocationId: z.string().min(1).max(64),
    reason: z.string().trim().min(3).max(300),
  }),
  z.object({
    action: z.literal("release_stock"),
    quantity: z.number().int().min(1).max(100_000),
  }),
]);

export async function POST(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const session = await getSession();
  if (!session) return unauthorized();
  const userId = session.user.id;
  const { id } = await params;
  const body = await readJson(req, schema);
  if (!body.ok) return body.response;
  const input = body.data;

  const head = await withDbRetry(() =>
    prisma.shipDealSupply.findUnique({ where: { id }, select: { id: true, shopId: true } }),
  );
  if (!head) return NextResponse.json({ error: "Lot introuvable" }, { status: 404 });
  const access = await assertCanManageShop(userId, head.shopId);
  if (!access.ok) return forbidden(access.status);
  const base = { supplyId: id, shopId: head.shopId, actorUserId: userId };

  let estimatedAt: Date | null | undefined;
  if (input.action === "update" && input.estimatedAt !== undefined) {
    estimatedAt = input.estimatedAt ? new Date(input.estimatedAt) : null;
  }

  try {
    const result = await withDbRetry(() =>
      prisma.$transaction(
        async (tx): Promise<{ notices: PreorderNotice[]; extra?: Record<string, unknown> }> => {
          switch (input.action) {
            case "update": {
              const r = await updateSupply(tx, {
                ...base,
                status: input.status,
                estimatedAt,
                delayReason: input.delayReason,
                expectedQty: input.expectedQty,
                supplierName: input.supplierName,
                supplierRef: input.supplierRef,
                note: input.note,
                linkDealIds: input.linkDealIds,
              });
              return { notices: r.notices };
            }
            case "cancel": {
              const r = await updateSupply(tx, { ...base, status: "CANCELLED" });
              return { notices: r.notices };
            }
            case "receive": {
              const r = await recordReceipt(tx, {
                ...base,
                idempotencyKey: `${id}:${input.idempotencyKey}`,
                receivedQty: input.receivedQty,
                acceptedQty: input.acceptedQty,
                damagedQty: input.damagedQty,
                missingQty: input.missingQty,
                note: input.note,
                photos: input.photos,
              });
              return {
                notices: r.notices,
                extra: { receiptId: r.receipt.id, replayed: r.replayed, allocated: r.allocated },
              };
            }
            case "verify": {
              const r = await verifyReceipt(tx, {
                shopId: head.shopId,
                actorUserId: userId,
                receiptId: input.receiptId,
                acceptedQty: input.acceptedQty,
                damagedQty: input.damagedQty,
                missingQty: input.missingQty,
                note: input.note,
              });
              return { notices: r.notices, extra: { allocated: r.allocated } };
            }
            case "allocate": {
              const r = await allocateSupply(tx, {
                supplyId: id,
                actorUserId: userId,
                dealIds: input.dealIds,
                maxUnits: input.maxUnits,
              });
              return { notices: r.notices, extra: { allocated: r.allocated } };
            }
            case "release_allocation": {
              const r = await releaseAllocation(tx, {
                shopId: head.shopId,
                actorUserId: userId,
                allocationId: input.allocationId,
                reason: input.reason,
              });
              return { notices: [], extra: { released: r.released } };
            }
            case "release_stock": {
              const r = await releaseSurplusToStock(tx, { ...base, quantity: input.quantity });
              return { notices: [], extra: { released: r.released } };
            }
          }
        },
        { timeout: 30_000 },
      ),
    );
    await sendPreorderNotices(result.notices);
    const supply = await loadSupplyById(id);
    return NextResponse.json({ supply, ...result.extra });
  } catch (error) {
    return preorderErrorResponse(error, `supply ${input.action}`, "Action impossible");
  }
}
