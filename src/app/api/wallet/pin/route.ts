import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma, withDbRetry } from "@/lib/prisma";
import { getSession } from "@/lib/session";
import { needsReview } from "@/lib/security/account-review";
import { sendPinToReview } from "@/lib/security/account-review-actions";
import { hasPassword, pinCodeBy, refuseWithoutPinProof } from "@/lib/security/contact-proof";
import { refusePendingPasswordChange } from "@/lib/security/money-access";
import {
  DEVICE_COOKIE,
  deviceCookie,
  deviceHashFrom,
  deviceIdFrom,
  hashDevice,
  noteDeviceAction,
  trustDevice,
} from "@/lib/security/wallet-pin/device";
import { walletPinFailure } from "@/lib/security/wallet-pin/guard";
import { walletSecurityNotice } from "@/lib/security/wallet-pin/notices";
import { createPin, findPin, pinStatus, replacePin, verifyPin } from "@/lib/security/wallet-pin/pin";
import { PIN_RE, weakPinReason } from "@/lib/security/wallet-pin/rules";

const pin = z.string().regex(PIN_RE, "Le code PIN fait 4 chiffres");
const createSchema = z.object({
  pin,
  confirmPin: z.string(),
  currentPassword: z.string().max(128).optional(),
  securityCode: z.string().max(12).optional(),
});
/** Mot de passe vérifié avant de choisir le code : rien n'est enregistré. */
const checkSchema = z.object({ check: z.literal(true), currentPassword: z.string().min(1).max(128) });
const changeSchema = z.object({ currentPin: z.string(), pin, confirmPin: z.string() });

const bad = (error: string, code: string, status = 400) =>
  NextResponse.json({ error, code }, { status });
const unauthorized = () => NextResponse.json({ error: "Non authentifié" }, { status: 401 });

async function refusedPin(userId: string, value: string, confirm: string) {
  if (value !== confirm) return bad("Les deux codes PIN sont différents", "PIN_MISMATCH");
  const user = await withDbRetry(() =>
    prisma.user.findUnique({ where: { id: userId }, select: { birthDate: true } }),
  );
  const weak = weakPinReason(value, user?.birthDate);
  return weak ? bad(weak, "PIN_TOO_SIMPLE") : null;
}

/** GET — état du PIN (jamais le PIN) et preuve à demander pour le créer. */
export async function GET() {
  const session = await getSession();
  if (!session) return unauthorized();
  const userId = session.user.id;
  const [status, password, codeBy] = await Promise.all([
    pinStatus(userId),
    hasPassword(userId),
    pinCodeBy(userId),
  ]);
  return NextResponse.json({ ...status, hasPassword: password, codeBy });
}

/**
 * POST — création, avec saisie de confirmation et preuve du titulaire.
 * `{ check: true, currentPassword }` : vérifie seulement le mot de passe.
 */
export async function POST(req: Request) {
  const session = await getSession();
  if (!session) return unauthorized();
  const userId = session.user.id;
  const body = await req.json().catch(() => null);
  const check = checkSchema.safeParse(body);
  if (check.success) {
    return (
      (await refusePendingPasswordChange(userId)) ??
      (await refuseWithoutPinProof(userId, check.data, { withCode: false })) ??
      NextResponse.json({ ok: true })
    );
  }
  const parsed = createSchema.safeParse(body);
  if (!parsed.success) return bad(parsed.error.issues[0]?.message ?? "Demande invalide", "INVALID");

  const pending = await refusePendingPasswordChange(userId);
  if (pending) return pending;
  if (await findPin(userId)) return bad("Vous avez déjà un code PIN", "PIN_EXISTS", 409);
  const weak = await refusedPin(userId, parsed.data.pin, parsed.data.confirmPin);
  if (weak) return weak;
  const proof = await refuseWithoutPinProof(userId, parsed.data, { withCode: false });
  if (proof) return proof;

  try {
    await createPin(userId, parsed.data.pin);
  } catch (error) {
    return walletPinFailure(error);
  }
  const newId = deviceIdFrom(req) ? undefined : randomUUID();
  await trustDevice(req, userId, session.session.id, true, newId);
  await noteDeviceAction(userId, newId ? hashDevice(newId) : deviceHashFrom(req), "pin.create");
  walletSecurityNotice({
    userId,
    event: "wallet_pin_created",
    title: "Code PIN créé",
    body: "Ton portefeuille est maintenant protégé par un code PIN. Si ce n'est pas toi, contacte le support.",
    message: true,
  });
  const response = NextResponse.json(await pinStatus(userId));
  if (newId) response.cookies.set(DEVICE_COOKIE, newId, deviceCookie);
  return response;
}

/**
 * PATCH — changement, avec le PIN actuel (mêmes blocages que les paiements). Un
 * admin le valide si les coordonnées ont changé il y a moins de 48 h.
 */
export async function PATCH(req: Request) {
  const session = await getSession();
  if (!session) return unauthorized();
  const userId = session.user.id;
  const parsed = changeSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return bad(parsed.error.issues[0]?.message ?? "Demande invalide", "INVALID");

  const pending = await refusePendingPasswordChange(userId);
  if (pending) return pending;
  const row = await findPin(userId);
  if (!row) return bad("Créez d'abord votre code PIN", "PIN_NOT_SET", 409);
  const weak = await refusedPin(userId, parsed.data.pin, parsed.data.confirmPin);
  if (weak) return weak;
  try {
    await verifyPin(userId, parsed.data.currentPin);
  } catch (error) {
    return walletPinFailure(error);
  }
  if (await needsReview(userId, "pin")) {
    await sendPinToReview(userId, parsed.data.pin, new Date());
    return NextResponse.json(await pinStatus(userId), { status: 202 });
  }
  await replacePin(userId, parsed.data.pin);
  walletSecurityNotice({
    userId,
    event: "wallet_pin_changed",
    severity: "moderate",
    title: "Code PIN modifié",
    body: "Le code PIN de ton portefeuille vient d'être modifié. Si ce n'est pas toi, gèle ton portefeuille et contacte le support.",
    message: true,
  });
  return NextResponse.json(await pinStatus(userId));
}
