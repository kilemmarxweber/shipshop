import { NextResponse } from "next/server";
import { z } from "zod";
import { shopPeopleAccess } from "@/lib/people/access";
import { jsonError, peopleRoute, readJson } from "@/lib/people/http";
import { customerDetail, listCustomerNotes } from "@/lib/people/queries";
import { prisma, withDbRetry } from "@/lib/prisma";
import { logSecurityEvent } from "@/lib/security/security-events";

type Ctx = { params: Promise<{ userId: string }> };

const noteSchema = z
  .object({ shopId: z.string().min(1).max(40), body: z.string().trim().min(1).max(1000) })
  .strict();

/** GET ?shopId= — notes internes (jamais visibles par le client). */
export function GET(req: Request, ctx: Ctx) {
  return peopleRoute("read", async (userId) => {
    const { userId: customerId } = await ctx.params;
    const access = await shopPeopleAccess(userId, new URL(req.url).searchParams.get("shopId"));
    if (!access.ok) return jsonError(access.status, access.error);
    return NextResponse.json({ notes: await listCustomerNotes(access.shop.id, customerId) });
  });
}

/** POST { shopId, body } — ajoute une note interne sur un client de la boutique. */
export function POST(req: Request, ctx: Ctx) {
  return peopleRoute("write", async (userId) => {
    const { userId: customerId } = await ctx.params;
    const input = noteSchema.parse(await readJson(req));
    const access = await shopPeopleAccess(userId, input.shopId);
    if (!access.ok) return jsonError(access.status, access.error);
    // Seulement sur un vrai client de cette boutique.
    const customer = await customerDetail(access.shop.id, customerId);
    if (!customer) return jsonError(404, "Client introuvable", "NOT_FOUND");
    const note = await withDbRetry(() =>
      prisma.shopCustomerNote.create({
        data: { shopId: access.shop.id, customerUserId: customerId, authorUserId: userId, body: input.body },
        select: { id: true, body: true, createdAt: true, author: { select: { id: true, name: true } } },
      }),
    );
    logSecurityEvent({
      type: "shop.customer_note_added",
      severity: "info",
      userId,
      endpoint: "/api/shop-users/customers/[userId]/notes",
      method: "POST",
      detail: { shopId: access.shop.id, customerId, noteId: note.id },
    });
    return NextResponse.json({ note }, { status: 201 });
  });
}
