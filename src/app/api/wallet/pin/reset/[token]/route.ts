import { NextResponse } from "next/server";
import { cancelReset, pinStatus } from "@/lib/security/wallet-pin/pin";
import { cancelLinkUser } from "@/lib/security/wallet-pin/reset-link";

type Context = { params: Promise<{ token: string }> };

const expired = () =>
  NextResponse.json({ error: "Ce lien n'est plus valable", code: "LINK_EXPIRED" }, { status: 410 });

async function pending(userId: string) {
  const status = await pinStatus(userId);
  return NextResponse.json({
    pendingResetAt: (status.hasPin && status.pendingResetAt) || null,
    reviewPending: status.hasPin && status.reviewPending,
  });
}

/** GET — demande visée par le lien de l'e-mail. Lire n'annule rien : les messageries ouvrent les liens. */
export async function GET(_req: Request, ctx: Context) {
  const userId = await cancelLinkUser((await ctx.params).token);
  return userId ? pending(userId) : expired();
}

/** DELETE — annuler, sans connexion : l'ancien PIN reste. */
export async function DELETE(_req: Request, ctx: Context) {
  const userId = await cancelLinkUser((await ctx.params).token);
  if (!userId) return expired();
  await cancelReset(userId);
  return pending(userId);
}
