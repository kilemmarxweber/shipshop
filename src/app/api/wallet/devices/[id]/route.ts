import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { getSession } from "@/lib/session";
import { walletPinFailure } from "@/lib/security/wallet-pin/guard";
import { walletSecurityNotice } from "@/lib/security/wallet-pin/notices";
import { verifyPin } from "@/lib/security/wallet-pin/pin";

const schema = z.object({ action: z.enum(["revoke", "restore"]) });

/**
 * POST { action } avec l'en-tête `X-Wallet-Pin` — retirer un appareil perdu
 * (ses sessions sont fermées) ou le remettre.
 */
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Non authentifié" }, { status: 401 });
  const userId = session.user.id;
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Demande invalide" }, { status: 400 });
  const { id } = await ctx.params;
  const device = await prisma.trustedDevice.findFirst({ where: { id, userId } });
  if (!device) return NextResponse.json({ error: "Appareil introuvable" }, { status: 404 });
  try {
    await verifyPin(userId, req.headers.get("x-wallet-pin")?.trim() ?? "");
  } catch (error) {
    return walletPinFailure(error);
  }

  const revoke = parsed.data.action === "revoke";
  await prisma.trustedDevice.update({
    where: { id },
    data: { revokedAt: revoke ? new Date() : null },
  });
  if (revoke) {
    // La session en cours reste : c'est d'elle qu'on retire l'appareil perdu.
    await prisma.session.deleteMany({
      where: { userId, id: { in: device.sessionIds.filter((row) => row !== session.session.id) } },
    });
  }
  walletSecurityNotice({
    userId,
    event: revoke ? "wallet_device_revoked" : "wallet_device_restored",
    severity: "moderate",
    title: revoke ? "Appareil retiré" : "Appareil remis",
    body: `${device.label ?? "Un appareil"} ${revoke ? "ne peut plus valider de paiement" : "peut de nouveau valider des paiements"}.`,
  });
  return NextResponse.json({ ok: true });
}
