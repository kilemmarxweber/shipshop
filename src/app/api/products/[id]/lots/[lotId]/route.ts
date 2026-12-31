import { revalidatePath } from "next/cache";
import { NextResponse } from "next/server";
import { lotUpdateSchema } from "@/lib/lots/lots";
import { lotsView, updateLot } from "@/lib/lots/lots.server";
import { prisma, withDbRetry } from "@/lib/prisma";
import { getSession } from "@/lib/session";
import { assertCanManageShop } from "@/lib/shop-access";
import { lotFailure } from "@/lib/lots/lots.http";

/** Inventaire, casse, rappel (quantité) ; numéro ou date tant que rien n'est vendu. */
export async function PATCH(req: Request, { params }: { params: Promise<{ id: string; lotId: string }> }) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Non authentifié" }, { status: 401 });
  try {
    const { id, lotId } = await params;
    const lot = await withDbRetry(() =>
      prisma.productLot.findUnique({ where: { id: lotId }, select: { productId: true, shopId: true } }),
    );
    if (!lot || lot.productId !== id) return NextResponse.json({ error: "Lot introuvable" }, { status: 404 });
    const allowed = await assertCanManageShop(session.user.id, lot.shopId, "stock.write");
    if (!allowed.ok) return NextResponse.json({ error: "Accès refusé" }, { status: 403 });
    const change = lotUpdateSchema.parse(await req.json());
    await prisma.$transaction((tx) => updateLot(tx, lotId, change, session.user.id), { timeout: 20_000 });
    revalidatePath(`/product/${id}`);
    return NextResponse.json(await lotsView(prisma, id));
  } catch (error) {
    return lotFailure(error, "Lot non modifié");
  }
}
