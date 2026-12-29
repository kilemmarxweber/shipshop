import { NextResponse } from "next/server";
import { prisma, withDbRetry } from "@/lib/prisma";
import { enforceApiSecurity } from "@/lib/security";
import { getSession } from "@/lib/session";
import { refreshNeeds } from "@/lib/wanted-need.server";
import { refuseWorkAccountPurchase } from "@/lib/work-account";

/**
 * « Moi aussi » : dire qu'on cherche le même article, sans publier de demande.
 *
 * L'intérêt porte sur l'article, pas sur une demande : une personne compte une
 * seule fois, même si plusieurs demandes sont ouvertes. L'auteur d'une demande
 * n'est jamais compté. POST et DELETE sont idempotents.
 */
type Ctx = { params: Promise<{ id: string }> };

async function change(req: Request, { params }: Ctx, interested: boolean) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: "Non authentifié" }, { status: 401 });
  }
  const blocked = await enforceApiSecurity({ request: req, bucket: "wanted", session });
  if (blocked) return blocked;
  if (interested) {
    const refused = await refuseWorkAccountPurchase(session.user.id);
    if (refused) return refused;
  }

  const { id } = await params;
  const userId = session.user.id;
  const now = new Date();
  const request = await withDbRetry(() =>
    prisma.wantedRequest.findUnique({
      where: { id },
      select: { needId: true, status: true, expiresAt: true },
    }),
  );
  const open = request?.status === "OPEN" && request.expiresAt > now;
  if (!request?.needId || (interested && !open)) {
    return NextResponse.json(
      { error: "Cette demande n’est plus ouverte" },
      { status: request ? 400 : 404 },
    );
  }
  const needId = request.needId;

  const result = await withDbRetry(() =>
    prisma.$transaction(async (tx) => {
      if (interested) {
        const own = await tx.wantedRequest.findFirst({
          where: { needId, buyerId: userId, status: "OPEN", expiresAt: { gt: now } },
          select: { id: true },
        });
        if (own) return null;
        await tx.wantedInterest.upsert({
          where: { userId_needId: { userId, needId } },
          create: { userId, needId },
          // Un intérêt d'une ancienne vague redevient actuel.
          update: { createdAt: now },
        });
      } else {
        await tx.wantedInterest.deleteMany({ where: { userId, needId } });
      }
      await refreshNeeds(tx, [needId]);
      return tx.wantedNeed.findUnique({
        where: { id: needId },
        select: { requestCount: true, interestCount: true },
      });
    }),
  );
  if (!result) {
    return NextResponse.json(
      { error: "Tu as déjà une demande ouverte pour cet article" },
      { status: 400 },
    );
  }
  return NextResponse.json({ interested, ...result });
}

export const POST = (req: Request, ctx: Ctx) => change(req, ctx, true);
export const DELETE = (req: Request, ctx: Ctx) => change(req, ctx, false);
