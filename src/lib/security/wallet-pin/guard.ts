/**
 * Garde des routes d'argent. Avec un PIN, la demande doit porter
 * `X-Payment-Challenge` et `X-Wallet-Pin`. Sans PIN créé, rien ne change, sauf
 * pour le panier (`pinRequired`) : il faut d'abord le créer.
 */
import { NextResponse } from "next/server";
import { prisma, withDbRetry } from "@/lib/prisma";
import { getSession } from "@/lib/session";
import { refusePendingPasswordChange } from "@/lib/security/money-access";
import { deviceHashFrom, isRevoked, noteDeviceAction, trustDevice } from "@/lib/security/wallet-pin/device";
import { operationOf, type OperationKey } from "@/lib/security/wallet-pin/operations";
import { blockedReason, findPin, verifyPin } from "@/lib/security/wallet-pin/pin";
import { isBlocked, requestFingerprint, type Amount } from "@/lib/security/wallet-pin/rules";
import {
  consumeChallenge,
  overLimit,
  runAuthorized,
  WalletPinError,
  type Authorization,
} from "@/lib/security/wallet-pin/spend";

export function walletPinResponse(error: WalletPinError) {
  return NextResponse.json(
    { error: error.message, code: error.code, ...error.extra },
    { status: error.status },
  );
}

/** Transforme une erreur du PIN en réponse ; relance les autres. */
export function walletPinFailure(error: unknown) {
  if (error instanceof WalletPinError) return walletPinResponse(error);
  throw error;
}

export const holdError = (until: Date) =>
  new WalletPinError(
    isBlocked(until)
      ? "Retraits suspendus : le support vérifie le changement de numéro ou d'e-mail"
      : "Retraits suspendus après un changement de numéro ou d'e-mail",
    "WITHDRAWAL_HOLD",
    423,
    { until: until.toISOString(), review: isBlocked(until) },
  );

export const revokedError = () =>
  new WalletPinError("Cet appareil a été retiré de votre portefeuille", "DEVICE_REVOKED", 403);

const refused = (code: string, message: string, status = 403) => new WalletPinError(message, code, status);

async function authorize(
  req: Request,
  key: OperationKey,
  body: Record<string, any>,
  session: { userId: string; sessionId: string },
) {
  const { userId, sessionId } = session;
  const operation = operationOf(key);
  const row = (await findPin(userId))!;
  const blocked = blockedReason(row);
  if (blocked) throw blocked;
  const deviceHash = deviceHashFrom(req);
  if (await isRevoked(userId, deviceHash)) throw revokedError();

  const challengeId = req.headers.get("x-payment-challenge")?.trim();
  const pin = req.headers.get("x-wallet-pin")?.trim();
  if (!challengeId || !pin) {
    throw refused(
      "PIN_REQUIRED",
      "Confirmez avec votre code PIN (mettez l'application à jour, ou passez par le site)",
    );
  }
  const idempotencyKey =
    req.headers.get("idempotency-key") ||
    req.headers.get("x-idempotency-key") ||
    (typeof body.idempotencyKey === "string" ? body.idempotencyKey : null);

  const challenge = await withDbRetry(() =>
    prisma.paymentChallenge.findUnique({ where: { id: challengeId } }),
  );
  if (
    !challenge ||
    challenge.userId !== userId ||
    challenge.sessionId !== sessionId ||
    challenge.deviceHash !== deviceHash ||
    challenge.operation !== key ||
    challenge.requestHash !== requestFingerprint(req.method, new URL(req.url).pathname, body)
  ) {
    throw refused("CHALLENGE_INVALID", "La demande a changé depuis la validation : recommencez");
  }
  // Déjà servi : seul le rejeu de la même opération repasse (sans redébiter).
  if (challenge.usedAt && (!challenge.usedKey || challenge.usedKey !== idempotencyKey)) {
    throw refused("CHALLENGE_USED", "Cette validation a déjà servi : recommencez", 409);
  }
  if (!challenge.usedAt && challenge.expiresAt < new Date()) {
    throw refused("CHALLENGE_EXPIRED", "Validation expirée : recommencez");
  }
  if (!challenge.usedAt && operation.hold && row.withdrawHoldUntil && row.withdrawHoldUntil > new Date()) {
    throw holdError(row.withdrawHoldUntil);
  }

  await verifyPin(userId, pin);
  await trustDevice(req, userId, sessionId);

  const authorization: Authorization = {
    userId,
    challengeId,
    limits: new Map((challenge.amounts as Amount[]).map((a) => [a.currency, a.amountCents])),
    usedKey: idempotencyKey,
    consumed: Boolean(challenge.usedAt),
    spent: new WeakMap(),
  };
  if (operation.consume === "now" && !challenge.usedAt) {
    const amount = operation.amountOf?.(body);
    if (amount && (!(amount.amountCents >= 0) || overLimit(authorization, amount.currency, amount.amountCents))) {
      throw authorization.failure ?? refused("AMOUNT_CHANGED", "Montant invalide", 409);
    }
    await consumeChallenge(prisma, authorization);
    authorization.consumed = true;
  }
  return authorization;
}

export function withWalletPin<Args extends unknown[], R extends Response | undefined>(
  keys: OperationKey[],
  handler: (req: Request, ...args: Args) => Promise<R>,
) {
  return async (req: Request, ...args: Args): Promise<R | NextResponse> => {
    // Jamais de passage sans identité : `getSession` rend aussi null sur une
    // panne passagère, et la route, en la relisant, agirait alors sans PIN.
    const session = await getSession();
    if (!session) {
      return NextResponse.json({ error: "Non authentifié" }, { status: 401 });
    }
    const userId = session.user.id;
    const hasPin = await withDbRetry(() =>
      prisma.financialPin.findUnique({ where: { userId }, select: { userId: true } }),
    );
    if (!hasPin) {
      if (!keys.some((name) => operationOf(name).pinRequired)) return handler(req, ...args);
      return (
        (await refusePendingPasswordChange(userId)) ??
        walletPinResponse(
          refused(
            "PIN_SETUP_REQUIRED",
            "Créez votre code PIN pour payer (mettez l'application à jour, ou passez par le site)",
          ),
        )
      );
    }

    const body = ((await req.clone().json().catch(() => null)) ?? {}) as Record<string, any>;
    const key = keys.find((name) => operationOf(name).applies?.(body) ?? true);
    // Action sans dépense ; un débit imprévu serait tout de même refusé.
    if (!key) return handler(req, ...args);

    let authorization: Authorization;
    try {
      authorization = await authorize(req, key, body, { userId, sessionId: session.session.id });
    } catch (error) {
      return walletPinFailure(error);
    }

    let response: R;
    try {
      response = await runAuthorized(authorization, () => handler(req, ...args));
    } catch (error) {
      return walletPinFailure(authorization.failure ?? error);
    }
    // La route a pu transformer le refus du débit en erreur ordinaire.
    if (authorization.failure) return walletPinResponse(authorization.failure);
    if (response?.ok) await noteDeviceAction(userId, deviceHashFrom(req), key).catch(() => undefined);
    // Réussite sans débit (rejeu, achat gratuit) : la validation ne resservira pas.
    if (response?.ok && !authorization.consumed) {
      await consumeChallenge(prisma, authorization).catch(() => undefined);
    }
    return response;
  };
}
