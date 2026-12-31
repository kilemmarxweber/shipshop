/**
 * PATCH /api/shops/:slug/promoters/:id { decision } — accepter ou refuser une
 * demande, ou retirer l'accord (ses lives en cours s'arrêtent). Droit promo.manage.
 */
import { NextResponse } from "next/server";
import { z } from "zod";

import { teamShopId } from "@/lib/business/team.server";
import { creatorFailure, unauthenticated } from "@/lib/creator/creator.http";
import { decidePromoter } from "@/lib/creator/creator.server";
import { assertCanManageShop } from "@/lib/shop-access";
import { getSession } from "@/lib/session";

const bodySchema = z.object({ decision: z.enum(["ACCEPTED", "REFUSED", "REVOKED"]) });

export async function PATCH(request: Request, { params }: { params: Promise<{ slug: string; id: string }> }) {
  const session = await getSession();
  if (!session) return unauthenticated();
  const { slug, id } = await params;
  const shopId = await teamShopId(slug);
  if (!shopId) return NextResponse.json({ error: "Business introuvable" }, { status: 404 });
  const access = await assertCanManageShop(session.user.id, shopId, "promo.manage");
  if (!access.ok) return NextResponse.json({ error: "Accès refusé" }, { status: access.status === 404 ? 404 : 403 });
  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Réponse invalide" }, { status: 400 });
  try {
    return NextResponse.json(
      await decidePromoter(session.user.id, { id: access.shop.id, name: access.shop.name }, id, parsed.data.decision),
    );
  } catch (error) {
    return creatorFailure(error, "Réponse impossible");
  }
}
