/**
 * PIN financier : haché avec un secret serveur (10 000 combinaisons seulement,
 * le hachage seul ne protégerait rien si la base fuyait), essais comptés avant
 * vérification, et jamais journalisé.
 */
import { createHmac } from "node:crypto";
import { hashPassword, verifyPassword } from "better-auth/crypto";
import { prisma, withDbRetry } from "@/lib/prisma";
import { closeReview, findReview, openReview, previousContacts } from "@/lib/security/account-review";
import { walletSecurityNotice } from "@/lib/security/wallet-pin/notices";
import {
  attemptsLeft,
  isBlocked,
  lockFor,
  PIN_RE,
  RESET_DELAY_MS,
} from "@/lib/security/wallet-pin/rules";
import { WalletPinError } from "@/lib/security/wallet-pin/spend";

function peppered(userId: string, pin: string) {
  const pepper = process.env.WALLET_PIN_PEPPER?.trim() ?? "";
  if (pepper.length < 32) {
    console.error("[wallet-pin] WALLET_PIN_PEPPER manquant ou trop court (32 caractères au moins)");
    throw new WalletPinError("Code PIN momentanément indisponible", "PIN_UNAVAILABLE", 503);
  }
  return createHmac("sha256", pepper).update(`${userId}:${pin}`).digest("base64");
}

const hashPin = (userId: string, pin: string) => hashPassword(peppered(userId, pin));

type PinRow = {
  lockedUntil: Date | null;
  disabledAt: Date | null;
  frozenAt: Date | null;
};

const disabledError = () =>
  new WalletPinError("Code PIN désactivé après trop d'essais : réinitialisez-le", "PIN_DISABLED", 423);
const lockedError = (until: Date) =>
  new WalletPinError("Trop d'essais : paiements bloqués pour le moment", "PIN_LOCKED", 423, {
    lockedUntil: until.toISOString(),
  });

/** Pourquoi le portefeuille refuse toute validation ; null s'il l'accepte. */
export function blockedReason(row: PinRow) {
  if (row.frozenAt) {
    return new WalletPinError("Portefeuille gelé : dégelez-le avec votre code PIN", "WALLET_FROZEN", 423);
  }
  if (row.disabledAt) return disabledError();
  if (row.lockedUntil && row.lockedUntil > new Date()) return lockedError(row.lockedUntil);
  return null;
}

/** Le nouveau PIN d'un oubli prend la place de l'ancien une fois le délai passé. */
async function activatePendingPin(userId: string) {
  const row = await withDbRetry(() => prisma.financialPin.findUnique({ where: { userId } }));
  if (!row?.pendingHash || !row.pendingAt || row.pendingAt > new Date()) return row;
  const done = await prisma.financialPin.updateMany({
    where: { userId, pendingAt: row.pendingAt },
    data: {
      hash: row.pendingHash,
      pendingHash: null,
      pendingAt: null,
      failedAttempts: 0,
      lockedUntil: null,
      disabledAt: null,
    },
  });
  if (done.count) {
    walletSecurityNotice({
      userId,
      event: "wallet_pin_reset_applied",
      severity: "moderate",
      title: "Nouveau code PIN actif",
      body: "Le nouveau code PIN de ton portefeuille est actif.",
    });
  }
  return prisma.financialPin.findUnique({ where: { userId } });
}

export const findPin = activatePendingPin;

export async function pinStatus(userId: string) {
  const [row, review] = await Promise.all([findPin(userId), findReview(userId, "pin")]);
  if (!row) return { hasPin: false as const };
  const locked = row.lockedUntil && row.lockedUntil > new Date() ? row.lockedUntil : null;
  const held =
    row.withdrawHoldUntil && row.withdrawHoldUntil > new Date() ? row.withdrawHoldUntil : null;
  return {
    hasPin: true as const,
    disabled: Boolean(row.disabledAt),
    frozen: Boolean(row.frozenAt),
    lockedUntil: locked?.toISOString() ?? null,
    attemptsLeft: attemptsLeft(row.failedAttempts),
    pendingResetAt: row.pendingAt?.toISOString() ?? null,
    /** Un nouveau PIN attend la validation d'un admin. */
    reviewPending: Boolean(review),
    withdrawHoldUntil: held?.toISOString() ?? null,
    withdrawBlocked: held ? isBlocked(held) : false,
  };
}

/**
 * Lève une erreur si le PIN est faux ou bloqué. L'essai est compté dans sa
 * propre transaction AVANT la vérification : des essais parallèles se suivent,
 * et l'annulation d'un paiement ne l'efface pas.
 */
export async function verifyPin(userId: string, pin: string) {
  await activatePendingPin(userId);
  if (!PIN_RE.test(pin)) throw new WalletPinError("Code PIN incorrect", "PIN_INVALID", 403);

  const claim = await prisma.$transaction(async (tx) => {
    // L'écriture verrouille la ligne jusqu'à la fin.
    const found = await tx.financialPin.updateMany({ where: { userId }, data: { updatedAt: new Date() } });
    if (!found.count) return null;
    const row = await tx.financialPin.findUniqueOrThrow({ where: { userId } });
    if (row.disabledAt) throw disabledError();
    if (row.lockedUntil && row.lockedUntil > new Date()) throw lockedError(row.lockedUntil);
    const attempt = row.failedAttempts + 1;
    const next = lockFor(attempt, new Date());
    await tx.financialPin.update({
      where: { userId },
      data: {
        failedAttempts: attempt,
        lockedUntil: next.lockedUntil,
        disabledAt: next.disabled ? new Date() : null,
      },
    });
    return { hash: row.hash, attempt, ...next };
  });
  if (!claim) throw new WalletPinError("Créez d'abord votre code PIN", "PIN_NOT_SET", 409);

  if (await verifyPassword({ hash: claim.hash, password: peppered(userId, pin) })) {
    await prisma.financialPin.updateMany({
      where: { userId, hash: claim.hash },
      data: { failedAttempts: 0, lockedUntil: null, disabledAt: null },
    });
    return;
  }
  if (claim.disabled || claim.lockedUntil) {
    walletSecurityNotice({
      userId,
      event: claim.disabled ? "wallet_pin_disabled" : "wallet_pin_locked",
      severity: claim.disabled ? "high" : "moderate",
      title: claim.disabled ? "Code PIN désactivé" : "Code PIN bloqué",
      body: "Plusieurs codes PIN faux ont été essayés sur ton portefeuille. Si ce n'est pas toi, gèle-le et contacte le support.",
      message: true,
    });
    if (claim.disabled) throw disabledError();
    throw lockedError(claim.lockedUntil!);
  }
  throw new WalletPinError("Code PIN incorrect", "PIN_INVALID", 403, {
    attemptsLeft: attemptsLeft(claim.attempt),
  });
}

export async function createPin(userId: string, pin: string) {
  const hash = await hashPin(userId, pin);
  const done = await prisma.financialPin.createMany({ data: [{ userId, hash }], skipDuplicates: true });
  if (!done.count) throw new WalletPinError("Vous avez déjà un code PIN", "PIN_EXISTS", 409);
  // Coordonnées changées juste avant : le délai vaut aussi pour ce nouveau code.
  const until = await recentContactHold(userId);
  if (until) await holdWithdrawals(userId, until);
}

export async function replacePin(userId: string, pin: string) {
  await prisma.financialPin.update({
    where: { userId },
    data: { hash: await hashPin(userId, pin), pendingHash: null, pendingAt: null },
  });
  await closeReview(userId, "pin");
}

/** Nouveau PIN à faire valider : il ne sert pas avant la décision. */
export async function pinToReview(userId: string, pin: string, activeAt: Date) {
  return openReview(userId, "pin", {
    hash: await hashPin(userId, pin),
    activeAt: activeAt.toISOString(),
    previous: await previousContacts(userId),
  });
}

export const resetTime = () => new Date(Date.now() + RESET_DELAY_MS);

export async function scheduleReset(userId: string, pin: string) {
  const pendingAt = resetTime();
  await prisma.financialPin.update({
    where: { userId },
    data: { pendingHash: await hashPin(userId, pin), pendingAt },
  });
  await closeReview(userId, "pin");
  return pendingAt;
}

/** L'ancien PIN reste. Sans demande en cours, ne fait rien. */
export async function cancelReset(userId: string) {
  const done = await prisma.financialPin.updateMany({
    where: { userId, pendingAt: { gt: new Date() } },
    data: { pendingHash: null, pendingAt: null },
  });
  const reviewed = await closeReview(userId, "pin");
  if (!done.count && !reviewed) return;
  walletSecurityNotice({
    userId,
    event: "wallet_pin_reset_cancelled",
    title: "Réinitialisation annulée",
    body: "La demande de nouveau code PIN est annulée. Ton code actuel reste valable.",
  });
}

export async function setFrozen(userId: string, frozen: boolean) {
  const done = await prisma.financialPin.updateMany({
    where: { userId },
    data: { frozenAt: frozen ? new Date() : null },
  });
  if (!done.count) throw new WalletPinError("Créez d'abord votre code PIN", "PIN_NOT_SET", 409);
}

/** Après un changement de numéro ou d'e-mail : ne raccourcit jamais une suspension en cours. */
export async function holdWithdrawals(userId: string, until: Date) {
  await prisma.financialPin.updateMany({
    where: { userId, OR: [{ withdrawHoldUntil: null }, { withdrawHoldUntil: { lt: until } }] },
    data: { withdrawHoldUntil: until },
  });
}

async function recentContactHold(userId: string) {
  const row = await prisma.securityEvent.findFirst({
    where: { userId, type: "contact_changed" },
    orderBy: { createdAt: "desc" },
    select: { detail: true },
  });
  const until = new Date(String((row?.detail as { holdUntil?: string } | null)?.holdUntil));
  return until > new Date() ? until : null;
}
