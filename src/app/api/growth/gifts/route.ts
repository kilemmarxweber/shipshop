import { withWalletPin } from "@/lib/security/wallet-pin/guard";
import { refusePendingPasswordChange } from "@/lib/security/money-access";
import { NextResponse } from "next/server";
import { z } from "zod";
import { getSession } from "@/lib/session";
import { sendCreatorGift } from "@/lib/growth/gifts";
import { GIFT_CATALOG, type GiftKind } from "@/lib/growth/constants";
import { prisma, withDbRetry } from "@/lib/prisma";
import { idempotencyFrom } from "@/lib/payments/ledger";
import { refuseWorkAccountPurchase } from "@/lib/work-account";

const schema = z.object({
  toUserId: z.string().min(1),
  kind: z.enum(["SMALL", "MEDIUM", "PREMIUM"]),
  liveId: z.string().optional(),
  idempotencyKey: z.string().min(8).max(128).optional(),
});

export async function GET() {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: "Non authentifié" }, { status: 401 });
  }
  const received = await withDbRetry(() =>
    prisma.creatorGift.findMany({
      where: { toUserId: session.user.id },
      orderBy: { createdAt: "desc" },
      take: 20,
      select: {
        id: true,
        kind: true,
        amountCents: true,
        createdAt: true,
        from: { select: { name: true } },
      },
    }),
  );
  return NextResponse.json({ catalog: GIFT_CATALOG, received });
}

async function handlePOST(req: Request) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: "Non authentifié" }, { status: 401 });
  }
  const pending = await refusePendingPasswordChange(session.user.id);
  if (pending) return pending;
  const refused = await refuseWorkAccountPurchase(session.user.id);
  if (refused) return refused;
  try {
    const body = schema.parse(await req.json());
    const result = await sendCreatorGift({
      fromUserId: session.user.id,
      toUserId: body.toUserId,
      kind: body.kind as GiftKind,
      liveId: body.liveId,
      idempotencyKey: idempotencyFrom(req, body.idempotencyKey),
    });
    return NextResponse.json(result);
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Cadeau impossible";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}

export const POST = withWalletPin(["gift.send"], handlePOST);
