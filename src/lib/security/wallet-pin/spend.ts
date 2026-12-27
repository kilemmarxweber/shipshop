/**
 * Verrou des débits. La route vérifie le PIN puis ouvre une autorisation ;
 * tout ce qui débite appelle `authorizeSpend` dans la transaction du débit.
 * Un compte à PIN sans autorisation est refusé, même depuis une route oubliée.
 */
import { AsyncLocalStorage } from "node:async_hooks";
import type { Prisma } from "@/generated/prisma/client";

export class WalletPinError extends Error {
  constructor(
    message: string,
    readonly code: string,
    readonly status: number,
    readonly extra: Record<string, unknown> = {},
  ) {
    super(message);
    this.name = "WalletPinError";
  }
}

export type Authorization = {
  userId: string;
  challengeId: string;
  /** Devise → montant maximal confirmé. */
  limits: Map<string, number>;
  usedKey: string | null;
  consumed: boolean;
  /** Débits cumulés par transaction : une reprise repart de zéro. */
  spent: WeakMap<object, Map<string, number>>;
  failure?: WalletPinError;
};

type Context = { system: true } | ({ system?: false } & Authorization);

// Une seule instance, même si Next charge le module dans plusieurs paquets.
const holder = globalThis as unknown as { walletSpend?: AsyncLocalStorage<Context> };
const store = (holder.walletSpend ??= new AsyncLocalStorage<Context>());

export function runAuthorized<T>(authorization: Authorization, run: () => Promise<T>) {
  return store.run(authorization, run);
}

/** Débit décidé par l'équipe ou une tâche (remboursement de billets) : sans PIN. */
export function asSystemSpend<T>(run: () => Promise<T>) {
  return store.run({ system: true }, run);
}

/** Usage unique : un seul gagnant si deux demandes arrivent ensemble. */
export async function consumeChallenge(db: Prisma.TransactionClient, authorization: Authorization) {
  const used = await db.paymentChallenge.updateMany({
    where: { id: authorization.challengeId, userId: authorization.userId, usedAt: null },
    data: { usedAt: new Date(), usedKey: authorization.usedKey },
  });
  if (used.count !== 1) {
    authorization.failure = new WalletPinError(
      "Cette validation a déjà servi : recommencez",
      "CHALLENGE_USED",
      409,
    );
    throw authorization.failure;
  }
}

export function overLimit(authorization: Authorization, currency: string, amountCents: number) {
  if (amountCents <= (authorization.limits.get(currency) ?? 0)) return false;
  authorization.failure = new WalletPinError(
    "Le montant a changé : vérifiez-le et confirmez de nouveau",
    "AMOUNT_CHANGED",
    409,
  );
  return true;
}

export async function authorizeSpend(
  tx: Prisma.TransactionClient,
  userId: string,
  currency: string,
  amountCents: number,
) {
  const context = store.getStore();
  if (context?.system) return;
  if (context && context.userId === userId) {
    let spent = context.spent.get(tx);
    if (!spent) {
      await consumeChallenge(tx, context);
      context.consumed = true;
      context.spent.set(tx, (spent = new Map()));
    }
    const total = (spent.get(currency) ?? 0) + amountCents;
    if (overLimit(context, currency, total)) throw context.failure;
    spent.set(currency, total);
    return;
  }
  const pin = await tx.financialPin.findUnique({ where: { userId }, select: { userId: true } });
  if (!pin) return;
  const error = new WalletPinError("Confirmez avec votre code PIN", "PIN_REQUIRED", 403);
  if (context) context.failure = error;
  throw error;
}
