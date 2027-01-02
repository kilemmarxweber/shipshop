/**
 * PATCH /api/shops/:slug/promoters/:id { decision, commissionBps, promoBps } —
 * accepter une demande avec la part du promoteur sur ses ventes (et le taux des
 * articles en promotion, le même pour tous), la refuser, ou retirer l'accord (ses
 * lives en cours s'arrêtent). « ACCEPTED » avec une autre part modifie celle d'un
 * promoteur déjà accepté. Droit promo.manage.
 */
import { NextResponse } from "next/server";
import { z } from "zod";

import { teamShopId } from "@/lib/business/team.server";
import { agreedBpsSchema, promoBpsSchema } from "@/lib/creator/creator";
import { creatorFailure, unauthenticated } from "@/lib/creator/creator.http";
import { decidePromoter } from "@/lib/creator/creator.server";
import { assertCanManageShop } from "@/lib/shop-access";
import { getSession } from "@/lib/session";

const bodySchema = z.object({
  decision: z.enum(["ACCEPTED", "REFUSED", "REVOKED"]),
  /** Absent : application d'avant, le taux de chaque article s'applique. */
  commissionBps: agreedBpsSchema.optional(),
  /** Seulement en acceptant une demande ; ensuite, PATCH /promoters. */
  promoBps: promoBpsSchema.unwrap().optional(),
});

export async function PATCH(request: Request, { params }: { params: Promise<{ slug: string; id: string }> }) {
  const session = await getSession();
  if (!session) return unauthenticated();
  const { slug, id } = await params;
  const shopId = await teamShopId(slug);
  if (!shopId) return NextResponse.json({ error: "Business introuvable" }, { status: 404 });
  const access = await assertCanManageShop(session.user.id, shopId, "promo.manage");
  if (!access.ok) return NextResponse.json({ error: "Accès refusé" }, { status: access.status === 404 ? 404 : 403 });
  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    const field = parsed.error.issues[0]?.path[0];
    const error =
      field === "commissionBps"
        ? "Part du promoteur entre 1 et 50 %"
        : field === "promoBps"
          ? "Part sur les promotions entre 0 et 50 %"
          : "Réponse invalide";
    return NextResponse.json({ error }, { status: 400 });
  }
  try {
    return NextResponse.json(
      await decidePromoter(
        session.user.id,
        { id: access.shop.id, name: access.shop.name },
        id,
        parsed.data.decision,
        parsed.data.commissionBps,
        parsed.data.promoBps,
      ),
    );
  } catch (error) {
    return creatorFailure(error, "Réponse impossible");
  }
}
