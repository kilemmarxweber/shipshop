import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { takeDistributedRateLimit } from "@/lib/security/rate-limit";
import { getSession } from "@/lib/session";
import {
  DEVICE_COOKIE,
  deviceCookie,
  deviceIdFrom,
  hashDevice,
  isRevoked,
} from "@/lib/security/wallet-pin/device";
import { holdError, revokedError, walletPinFailure } from "@/lib/security/wallet-pin/guard";
import { findOperation, operationOf } from "@/lib/security/wallet-pin/operations";
import { blockedReason, findPin } from "@/lib/security/wallet-pin/pin";
import { CHALLENGE_TTL_MS, requestFingerprint } from "@/lib/security/wallet-pin/rules";

const amount = z.object({
  currency: z.string().min(2).max(5),
  amountCents: z.number().int().min(0).max(2_000_000_000),
});
const schema = z.object({
  /** Route de l'opération, ex. « /api/wallet/transfer ». */
  path: z.string().startsWith("/api/").max(200),
  /** Le corps exact qui sera envoyé à cette route. */
  body: z.record(z.string(), z.unknown()),
  /** Ce que le client affiche : le débit ne pourra pas le dépasser. */
  amounts: z.array(amount).max(3).default([]),
});

const bad = (error: string, code: string, status = 400) =>
  NextResponse.json({ error, code }, { status });

/** POST — ouvre une validation de 2 minutes pour une opération précise. */
export async function POST(req: Request) {
  const session = await getSession();
  if (!session) return bad("Non authentifié", "UNAUTHENTICATED", 401);
  const userId = session.user.id;
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return bad("Demande invalide", "INVALID");
  const { path, body, amounts } = parsed.data;

  const key = findOperation(path, body);
  if (!key) return bad("Cette opération ne demande pas de code PIN", "UNKNOWN_OPERATION");
  const operation = operationOf(key);
  if ((operation.consume !== "now" || operation.amountOf) && !amounts.length) {
    return bad("Montant à confirmer manquant", "AMOUNT_REQUIRED");
  }
  if (new Set(amounts.map((a) => a.currency)).size !== amounts.length) {
    return bad("Une seule ligne par devise", "INVALID");
  }

  try {
    const row = await findPin(userId);
    if (!row) return bad("Créez d'abord votre code PIN", "PIN_NOT_SET", 409);
    const blocked = blockedReason(row);
    if (blocked) throw blocked;
    if (operation.hold && row.withdrawHoldUntil && row.withdrawHoldUntil > new Date()) {
      throw holdError(row.withdrawHoldUntil);
    }

    const known = deviceIdFrom(req);
    const deviceId = known ?? randomUUID();
    const deviceHash = hashDevice(deviceId);
    if (await isRevoked(userId, deviceHash)) throw revokedError();

    const limit = await takeDistributedRateLimit(`pin-challenge:${userId}`, 40, 15 * 60_000);
    if (!limit.allowed) return bad("Trop de demandes. Réessayez plus tard.", "RATE_LIMITED", 429);

    await prisma.paymentChallenge.deleteMany({
      where: { userId, createdAt: { lt: new Date(Date.now() - 86_400_000) } },
    });
    const challenge = await prisma.paymentChallenge.create({
      data: {
        userId,
        sessionId: session.session.id,
        deviceHash,
        operation: key,
        requestHash: requestFingerprint("POST", path, body),
        amounts,
        expiresAt: new Date(Date.now() + CHALLENGE_TTL_MS),
      },
    });
    const response = NextResponse.json({
      challengeId: challenge.id,
      expiresAt: challenge.expiresAt.toISOString(),
      operation: key,
      amounts,
    });
    if (!known) {
      response.cookies.set(DEVICE_COOKIE, deviceId, deviceCookie);
    }
    return response;
  } catch (error) {
    return walletPinFailure(error);
  }
}
