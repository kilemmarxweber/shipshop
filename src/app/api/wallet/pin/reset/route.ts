import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma, withDbRetry } from "@/lib/prisma";
import { getSession } from "@/lib/session";
import { needsReview } from "@/lib/security/account-review";
import { sendPinToReview } from "@/lib/security/account-review-actions";
import { refuseWithoutPinProof } from "@/lib/security/contact-proof";
import { refusePendingPasswordChange } from "@/lib/security/money-access";
import { walletSecurityNotice } from "@/lib/security/wallet-pin/notices";
import { cancelReset, findPin, pinStatus, resetTime, scheduleReset } from "@/lib/security/wallet-pin/pin";
import { createCancelLink } from "@/lib/security/wallet-pin/reset-link";
import { PIN_RE, weakPinReason } from "@/lib/security/wallet-pin/rules";

const schema = z.object({
  pin: z.string().regex(PIN_RE, "Le code PIN fait 4 chiffres"),
  confirmPin: z.string(),
  currentPassword: z.string().max(128).optional(),
  securityCode: z.string().max(12).optional(),
});

const bad = (error: string, code: string, status = 400) =>
  NextResponse.json({ error, code }, { status });
const unauthorized = () => NextResponse.json({ error: "Non authentifié" }, { status: 401 });

/**
 * POST — PIN oublié : mot de passe ET code, puis le nouveau PIN attend 24 h, et
 * un admin si les coordonnées ont changé il y a moins de 48 h.
 */
export async function POST(req: Request) {
  const session = await getSession();
  if (!session) return unauthorized();
  const userId = session.user.id;
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return bad(parsed.error.issues[0]?.message ?? "Demande invalide", "INVALID");

  const pending = await refusePendingPasswordChange(userId);
  if (pending) return pending;
  if (!(await findPin(userId))) return bad("Créez d'abord votre code PIN", "PIN_NOT_SET", 409);
  if (parsed.data.pin !== parsed.data.confirmPin) {
    return bad("Les deux codes PIN sont différents", "PIN_MISMATCH");
  }
  const user = await withDbRetry(() =>
    prisma.user.findUnique({ where: { id: userId }, select: { birthDate: true } }),
  );
  const weak = weakPinReason(parsed.data.pin, user?.birthDate);
  if (weak) return bad(weak, "PIN_TOO_SIMPLE");
  const proof = await refuseWithoutPinProof(userId, parsed.data, { withCode: true });
  if (proof) return proof;

  if (await needsReview(userId, "pin")) {
    await sendPinToReview(userId, parsed.data.pin, resetTime());
    return NextResponse.json({ pendingResetAt: null, reviewPending: true }, { status: 202 });
  }
  const pendingAt = await scheduleReset(userId, parsed.data.pin);
  walletSecurityNotice({
    userId,
    event: "wallet_pin_reset_requested",
    severity: "high",
    title: "Réinitialisation du code PIN demandée",
    body: "Un nouveau code PIN sera actif dans 24 heures. Si ce n'est pas toi, annule la demande dans ton portefeuille et change ton mot de passe.",
    message: true,
    link: await createCancelLink(userId, pendingAt),
  });
  return NextResponse.json({ pendingResetAt: pendingAt.toISOString() });
}

/** DELETE — annuler la réinitialisation : toujours permis, l'ancien PIN reste. */
export async function DELETE() {
  const session = await getSession();
  if (!session) return unauthorized();
  const userId = session.user.id;
  await cancelReset(userId);
  return NextResponse.json(await pinStatus(userId));
}
