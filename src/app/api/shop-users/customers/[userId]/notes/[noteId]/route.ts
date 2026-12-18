import { NextResponse } from "next/server";
import { shopPeopleAccess } from "@/lib/people/access";
import { jsonError, peopleRoute } from "@/lib/people/http";
import { prisma, withDbRetry } from "@/lib/prisma";
import { logSecurityEvent } from "@/lib/security/security-events";

type Ctx = { params: Promise<{ userId: string; noteId: string }> };

/** DELETE ?shopId= — masque une note (elle reste en base, datée). */
export function DELETE(req: Request, ctx: Ctx) {
  return peopleRoute("write", async (userId) => {
    const { userId: customerId, noteId } = await ctx.params;
    const access = await shopPeopleAccess(userId, new URL(req.url).searchParams.get("shopId"));
    if (!access.ok) return jsonError(access.status, access.error);
    // Filtre boutique + client : une note d'une autre boutique reste introuvable.
    const result = await withDbRetry(() =>
      prisma.shopCustomerNote.updateMany({
        where: { id: noteId, shopId: access.shop.id, customerUserId: customerId, deletedAt: null },
        data: { deletedAt: new Date() },
      }),
    );
    if (result.count === 0) return jsonError(404, "Note introuvable", "NOT_FOUND");
    logSecurityEvent({
      type: "shop.customer_note_deleted",
      severity: "info",
      userId,
      endpoint: "/api/shop-users/customers/[userId]/notes/[noteId]",
      method: "DELETE",
      detail: { shopId: access.shop.id, customerId, noteId },
    });
    return NextResponse.json({ ok: true });
  });
}
