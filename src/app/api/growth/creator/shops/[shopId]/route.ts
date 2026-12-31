/** DELETE — le promoteur retire sa demande ou arrête de présenter la boutique. */
import { NextResponse } from "next/server";

import { creatorFailure, unauthenticated } from "@/lib/creator/creator.http";
import { withdrawPromotion } from "@/lib/creator/creator.server";
import { getSession } from "@/lib/session";

export async function DELETE(_request: Request, { params }: { params: Promise<{ shopId: string }> }) {
  const session = await getSession();
  if (!session) return unauthenticated();
  const { shopId } = await params;
  try {
    return NextResponse.json(await withdrawPromotion(session.user.id, shopId));
  } catch (error) {
    return creatorFailure(error, "Retrait impossible");
  }
}
