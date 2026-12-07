import { NextResponse } from "next/server";

import { prisma, withDbRetry } from "@/lib/prisma";
import { getSession } from "@/lib/session";
import { assertCanManageShop } from "@/lib/shop-access";

/** Retirer une story : réservé au vendeur de la boutique. */
export async function DELETE(
  _req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: "Non authentifié" }, { status: 401 });
  }
  const { id } = await params;
  const story = await withDbRetry(() =>
    prisma.shopStory.findUnique({ where: { id }, select: { shopId: true } }),
  );
  if (!story) {
    return NextResponse.json({ error: "Story introuvable" }, { status: 404 });
  }
  const access = await assertCanManageShop(session.user.id, story.shopId);
  if (!access.ok) {
    return NextResponse.json({ error: "Accès refusé" }, { status: 403 });
  }
  await withDbRetry(() => prisma.shopStory.delete({ where: { id } }));
  return NextResponse.json({ ok: true });
}
