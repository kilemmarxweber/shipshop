import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma, withDbRetry } from "@/lib/prisma";
import { getSession } from "@/lib/session";
import { assertCanManageShop } from "@/lib/shop-access";

const schema = z.object({
  shopId: z.string().min(1),
  creatorCommissionBps: z.number().int().min(0).max(5000),
});

/** La même commission promoteur pour tous les articles actuels d'un Business. */
export async function PUT(req: Request) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: "Non authentifié" }, { status: 401 });
  }
  const body = schema.safeParse(await req.json().catch(() => null));
  if (!body.success) {
    return NextResponse.json({ error: "Commission entre 0 et 50 %" }, { status: 400 });
  }
  // Même droit que pour un seul article.
  const access = await assertCanManageShop(session.user.id, body.data.shopId, "catalog.write");
  if (!access.ok) {
    return NextResponse.json({ error: "Accès refusé" }, { status: access.status });
  }
  const result = await withDbRetry(() =>
    prisma.product.updateMany({
      where: { shopId: body.data.shopId },
      data: { creatorCommissionBps: body.data.creatorCommissionBps },
    }),
  );
  return NextResponse.json({ updated: result.count });
}
