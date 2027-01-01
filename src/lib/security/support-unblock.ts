/**
 * Déblocage à la demande du support après trop d'essais (code PIN ou
 * connexion). L'admin vérifie l'identité et note son motif ; tout est tracé et
 * le titulaire est prévenu.
 */
import { fingerprintSubject } from "@/lib/auth-login-security";
import { hasRealEmail } from "@/lib/email-claim";
import { normalizeAccountPhone, reachablePhone } from "@/lib/phone";
import { prisma, withDbRetry } from "@/lib/prisma";
import { walletSecurityNotice } from "@/lib/security/wallet-pin/notices";

export type UnblockAction = "pin" | "login" | "activate_pin";

export class UnblockError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

/** La connexion est comptée sous l'e-mail ou le numéro, hachés. */
const loginKeys = ({ email, phone }: { email: string; phone: string | null }) =>
  [email, phone].filter((value): value is string => Boolean(value)).map(fingerprintSubject);

async function describe(userIds: string[], adminId: string) {
  const now = new Date();
  const [users, pins] = await withDbRetry(() =>
    Promise.all([
      prisma.user.findMany({
        where: { id: { in: userIds } },
        select: { id: true, name: true, email: true, phone: true, createdAt: true },
      }),
      prisma.financialPin.findMany({ where: { userId: { in: userIds } } }),
    ]),
  );
  const logins = await withDbRetry(() =>
    prisma.loginSecurity.findMany({
      where: { kind: "ACCOUNT", subjectKey: { in: users.flatMap(loginKeys) }, lockUntil: { gt: now } },
      select: { subjectKey: true, lockUntil: true },
    }),
  );
  return users.map((user) => {
    const pin = pins.find((row) => row.userId === user.id);
    const keys = loginKeys(user);
    const lockedLogin = logins.filter((row) => keys.includes(row.subjectKey)).map((row) => row.lockUntil!);
    return {
      userId: user.id,
      name: user.name,
      phone: reachablePhone(user.phone),
      email: hasRealEmail(user.email) ? user.email : null,
      accountSince: user.createdAt,
      loginLockedUntil: lockedLogin.sort((a, b) => b.getTime() - a.getTime())[0] ?? null,
      pin: pin
        ? {
            disabled: Boolean(pin.disabledAt),
            lockedUntil: pin.lockedUntil && pin.lockedUntil > now ? pin.lockedUntil : null,
            frozen: Boolean(pin.frozenAt),
            newPinAt: pin.pendingAt && pin.pendingAt > now ? pin.pendingAt : null,
          }
        : null,
      self: user.id === adminId,
    };
  });
}

/** Codes PIN bloqués ou désactivés. Une connexion bloquée se retrouve par la recherche. */
export async function blockedPins(adminId: string) {
  const rows = await withDbRetry(() =>
    prisma.financialPin.findMany({
      where: { OR: [{ disabledAt: { not: null } }, { lockedUntil: { gt: new Date() } }] },
      orderBy: { updatedAt: "desc" },
      take: 100,
      select: { userId: true },
    }),
  );
  return describe(rows.map((row) => row.userId), adminId);
}

export async function findAccount(query: string, adminId: string) {
  const value = query.trim();
  const where = value.includes("@")
    ? { email: value.toLowerCase() }
    : { phone: normalizeAccountPhone(value) ?? value };
  const user = await withDbRetry(() => prisma.user.findFirst({ where, select: { id: true } }));
  return user ? (await describe([user.id], adminId))[0] : null;
}

const NOTICES: Record<UnblockAction, { title: string; body: string }> = {
  pin: {
    title: "Code PIN débloqué",
    body: "Le support Kuetu Shop a débloqué ton code PIN. Si tu n'as rien demandé, gèle ton portefeuille et contacte-nous.",
  },
  login: {
    title: "Connexion débloquée",
    body: "Le support Kuetu Shop a débloqué la connexion à ton compte. Si tu n'as rien demandé, change ton mot de passe.",
  },
  activate_pin: {
    title: "Nouveau code PIN actif",
    body: "Le support Kuetu Shop a activé ton nouveau code PIN sans attendre 24 heures. Si tu n'as rien demandé, gèle ton portefeuille et contacte-nous.",
  },
};

async function apply(userId: string, action: UnblockAction) {
  const now = new Date();
  if (action === "pin") {
    const done = await prisma.financialPin.updateMany({
      where: { userId, OR: [{ disabledAt: { not: null } }, { lockedUntil: { gt: now } }] },
      data: { failedAttempts: 0, lockedUntil: null, disabledAt: null },
    });
    if (!done.count) throw new UnblockError("Le code PIN de ce compte n'est pas bloqué", 409);
    return;
  }
  if (action === "activate_pin") {
    // Échéance passée : le nouveau code sert dès la prochaine lecture.
    const done = await prisma.financialPin.updateMany({
      where: { userId, pendingAt: { gt: now } },
      data: { pendingAt: now },
    });
    if (!done.count) throw new UnblockError("Aucun nouveau code n'attend sur ce compte", 409);
    return;
  }
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { email: true, phone: true } });
  const done = user
    ? await prisma.loginSecurity.updateMany({
        where: { kind: "ACCOUNT", subjectKey: { in: loginKeys(user) }, lockUntil: { gt: now } },
        data: { failCount: 0, lockLevel: 0, lockUntil: null, episodeId: null },
      })
    : { count: 0 };
  if (!done.count) throw new UnblockError("La connexion de ce compte n'est pas bloquée", 409);
}

export async function unblock(
  actor: { id: string; name: string },
  userId: string,
  action: UnblockAction,
  reason: string,
) {
  if (actor.id === userId) throw new UnblockError("Un autre admin doit débloquer ton propre compte", 403);
  await apply(userId, action);
  await prisma.securityEvent.create({
    data: {
      type: "support_unblock",
      severity: "moderate",
      userId,
      detail: { action, actorId: actor.id, actorName: actor.name, reason },
    },
  });
  walletSecurityNotice({ userId, event: "support_unblock_notice", ...NOTICES[action], message: true });
}
