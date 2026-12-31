import { revalidatePath } from "next/cache";
import { NextResponse } from "next/server";
import { z } from "zod";
import type { ShopPermission } from "@/lib/business/roles";
import { lotInputSchema } from "@/lib/lots/lots";
import { lotFailure } from "@/lib/lots/lots.http";
import { addLot, lotsView, setLotTracking } from "@/lib/lots/lots.server";
import { prisma, withDbRetry } from "@/lib/prisma";
import { getSession } from "@/lib/session";
import { assertCanManageShop } from "@/lib/shop-access";

const PRODUCT_SELECT = {
  id: true,
  shopId: true,
  lotTracking: true,
  quantity: true,
  colors: true,
  sizes: true,
} as const;

const trackingSchema = z.object({ tracking: z.boolean() });

/** Article et droit de l'utilisateur sur sa boutique (lecture ou stock). */
async function access(userId: string, productId: string, permission: ShopPermission) {
  const product = await withDbRetry(() => prisma.product.findUnique({ where: { id: productId }, select: PRODUCT_SELECT }));
  if (!product) return { error: NextResponse.json({ error: "Produit introuvable" }, { status: 404 }) };
  const allowed = await assertCanManageShop(userId, product.shopId, permission);
  if (!allowed.ok) return { error: NextResponse.json({ error: "Accès refusé" }, { status: 403 }) };
  return { product };
}

/** Lots de l'article (ordre de vente), stock sans lot, ventes par lot. */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Non authentifié" }, { status: 401 });
  try {
    const { id } = await params;
    const found = await access(session.user.id, id, "catalog.read");
    if (found.error) return found.error;
    return NextResponse.json(await withDbRetry(() => lotsView(prisma, id)));
  } catch (error) {
    return lotFailure(error, "Lots indisponibles");
  }
}

/** Nouveau lot : arrivée (le stock monte) ou stock existant rangé dans un lot. */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Non authentifié" }, { status: 401 });
  try {
    const { id } = await params;
    const found = await access(session.user.id, id, "stock.write");
    if (found.error) return found.error;
    const input = lotInputSchema.parse(await req.json());
    await prisma.$transaction((tx) => addLot(tx, found.product, input, session.user.id), { timeout: 20_000 });
    revalidatePath(`/product/${id}`);
    return NextResponse.json(await lotsView(prisma, id), { status: 201 });
  } catch (error) {
    return lotFailure(error, "Lot non enregistré");
  }
}

/** Active ou coupe le suivi par lot ({ tracking }). Le stock ne change pas. */
export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Non authentifié" }, { status: 401 });
  try {
    const { id } = await params;
    const found = await access(session.user.id, id, "stock.write");
    if (found.error) return found.error;
    const { tracking } = trackingSchema.parse(await req.json());
    if (tracking !== found.product.lotTracking) {
      await prisma.$transaction((tx) => setLotTracking(tx, id, tracking, session.user.id), { timeout: 20_000 });
      revalidatePath(`/product/${id}`);
    }
    return NextResponse.json(await lotsView(prisma, id));
  } catch (error) {
    return lotFailure(error, "Suivi par lot non modifié");
  }
}
