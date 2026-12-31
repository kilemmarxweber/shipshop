/**
 * Suivi des changements de numéro ou d'e-mail : les sorties d'argent reprennent
 * seules après le délai, ou plus tôt si un admin autorise. Un doute : l'admin
 * les bloque jusqu'à sa propre autorisation. L'historique est `security_event`.
 */
import { createAppNotice } from "@/lib/app-notice";
import { runInBackground } from "@/lib/background";
import { PLATFORM_ROLES } from "@/lib/org-access";
import { invalidatePlatformFeeSettingsCache } from "@/lib/platform-fees";
import { prisma, withDbRetry } from "@/lib/prisma";
import { SYSTEM_ORG_SLUG } from "@/lib/system-org";
import { walletSecurityNotice } from "@/lib/security/wallet-pin/notices";
import { holdWithdrawals } from "@/lib/security/wallet-pin/pin";
import { BLOCKED_UNTIL, HOLD_HOURS_DEFAULT, isBlocked } from "@/lib/security/wallet-pin/rules";
import { WalletPinError } from "@/lib/security/wallet-pin/spend";

const DAY_MS = 86_400_000;
const CHANGE = "contact_changed";
const RELEASED = "withdraw_hold_released";
const BLOCKED = "withdraw_hold_blocked";
/** Signes qu'un compte est visé, montrés à l'admin avant de décider. */
const ALERTS = ["contact_proof_failed", "pin_proof_failed", "wallet_pin_locked", "wallet_pin_disabled"];

export type Contact = { phone: string | null; email: string | null };
export type ProofKind = "password" | "code" | "email_code" | "admin" | "none";
type ChangeDetail = { before: Contact; after: Contact; proof: ProofKind; holdUntil: string };
type DecisionDetail = { actorId: string; actorName: string; reason: string };
export type Actor = { id: string; name: string };

export async function holdHours() {
  const row = await withDbRetry(() =>
    prisma.platformFeeSettings.findUnique({ where: { id: "default" }, select: { contactHoldHours: true } }),
  );
  return row?.contactHoldHours ?? HOLD_HOURS_DEFAULT;
}

/** À appeler une fois les nouvelles coordonnées enregistrées. */
export async function recordContactChange(input: {
  userId: string;
  name: string;
  before: Contact;
  after: Contact;
  proof: ProofKind;
}) {
  const { userId, name, before, after, proof } = input;
  const until = new Date(Date.now() + (await holdHours()) * 3_600_000);
  await holdWithdrawals(userId, until);
  const detail: ChangeDetail = {
    before: { phone: before.phone, email: before.email },
    after: { phone: after.phone, email: after.email },
    proof,
    holdUntil: until.toISOString(),
  };
  await prisma.securityEvent.create({ data: { type: CHANGE, severity: "moderate", userId, detail } });
  runInBackground("avis admin coordonnées", () => noticeAdmins(userId, name));
}

/** Seulement pour un compte qui a un code PIN : sans lui, rien n'est suspendu. */
async function noticeAdmins(userId: string, name: string) {
  const held = await prisma.financialPin.findUnique({ where: { userId }, select: { userId: true } });
  if (!held) return;
  const admins = await prisma.member.findMany({
    where: { organization: { slug: SYSTEM_ORG_SLUG }, role: { in: [...PLATFORM_ROLES] }, userId: { not: userId } },
    select: { userId: true },
  });
  for (const admin of admins) {
    await createAppNotice({
      userId: admin.userId,
      title: "Changement de contact à vérifier",
      body: `${name} a changé de numéro ou d'e-mail : ses retraits sont suspendus.`,
      href: "/shops/admin/security",
    });
  }
}

export async function listContactChanges(adminId: string) {
  const now = new Date();
  const since = new Date(now.getTime() - 30 * DAY_MS);
  const [recent, stillHeld] = await Promise.all([
    prisma.securityEvent.findMany({
      where: { type: CHANGE, createdAt: { gte: since } },
      orderBy: { createdAt: "desc" },
      take: 300,
      select: { userId: true },
    }),
    prisma.financialPin.findMany({ where: { withdrawHoldUntil: { gt: now } }, select: { userId: true } }),
  ]);
  const ids = [...new Set([...recent, ...stillHeld].map((row) => row.userId).filter((id): id is string => !!id))];
  const [users, pins, changes, decisions, alerts] = await Promise.all([
    prisma.user.findMany({
      where: { id: { in: ids } },
      select: { id: true, name: true, phone: true, email: true, createdAt: true },
    }),
    prisma.financialPin.findMany({
      where: { userId: { in: ids } },
      select: { userId: true, withdrawHoldUntil: true },
    }),
    prisma.securityEvent.findMany({
      where: { type: CHANGE, userId: { in: ids } },
      orderBy: { createdAt: "desc" },
      select: { userId: true, createdAt: true, detail: true },
    }),
    prisma.securityEvent.findMany({
      where: { type: { in: [RELEASED, BLOCKED] }, userId: { in: ids } },
      orderBy: { createdAt: "desc" },
      select: { userId: true, type: true, createdAt: true, detail: true },
    }),
    prisma.securityEvent.groupBy({
      by: ["userId"],
      where: { type: { in: ALERTS }, userId: { in: ids }, createdAt: { gte: new Date(now.getTime() - 7 * DAY_MS) } },
      _count: { _all: true },
    }),
  ]);

  const items = users.flatMap((user) => {
    const mine = changes.filter((row) => row.userId === user.id);
    const last = mine[0];
    if (!last) return [];
    const detail = last.detail as unknown as ChangeDetail;
    const pin = pins.find((row) => row.userId === user.id);
    const until = pin?.withdrawHoldUntil && pin.withdrawHoldUntil > now ? pin.withdrawHoldUntil : null;
    const status = !pin
      ? "no_pin"
      : until
        ? isBlocked(until) ? "blocked" : "held"
        : "released";
    // Un blocage tient malgré un nouveau changement : son auteur reste affiché.
    const decision = decisions.find(
      (row) =>
        row.userId === user.id &&
        (status === "blocked" ? row.type === BLOCKED : row.createdAt > last.createdAt),
    );
    return [
      {
        userId: user.id,
        name: user.name,
        accountCreatedAt: user.createdAt,
        current: { phone: user.phone, email: user.email },
        change: { at: last.createdAt, before: detail.before, after: detail.after, proof: detail.proof },
        changes30d: mine.filter((row) => row.createdAt >= since).length,
        alerts7d: alerts.find((row) => row.userId === user.id)?._count._all ?? 0,
        status: status === "released" && decision?.type === RELEASED ? "released_by_admin" : status,
        holdUntil: until && !isBlocked(until) ? until : null,
        decision: decision
          ? {
              at: decision.createdAt,
              blocked: decision.type === BLOCKED,
              actorName: (decision.detail as unknown as DecisionDetail).actorName,
              reason: (decision.detail as unknown as DecisionDetail).reason,
            }
          : null,
        self: user.id === adminId,
      },
    ];
  });
  // Ce qui attend une décision d'abord, puis le plus récent.
  const rank = (status: string) => (status === "blocked" ? 0 : status === "held" ? 1 : 2);
  return items.sort((a, b) => rank(a.status) - rank(b.status) || b.change.at.getTime() - a.change.at.getTime());
}

function refuseSelf(actor: Actor, userId: string) {
  if (actor.id === userId) {
    throw new WalletPinError("Un autre admin doit décider pour votre propre compte", "OWN_ACCOUNT", 403);
  }
}

async function logDecision(type: string, userId: string, actor: Actor, reason: string) {
  const detail: DecisionDetail = { actorId: actor.id, actorName: actor.name, reason };
  await prisma.securityEvent.create({ data: { type, severity: "moderate", userId, detail } });
}

/** L'admin reconnaît le titulaire : retraits et transferts reprennent tout de suite. */
export async function releaseHold(actor: Actor, userId: string, reason: string) {
  refuseSelf(actor, userId);
  const done = await prisma.financialPin.updateMany({
    where: { userId, withdrawHoldUntil: { gt: new Date() } },
    data: { withdrawHoldUntil: null },
  });
  if (!done.count) throw new WalletPinError("Aucune suspension en cours sur ce compte", "NO_HOLD", 409);
  await logDecision(RELEASED, userId, actor, reason);
  walletSecurityNotice({
    userId,
    event: RELEASED,
    log: false,
    title: "Retraits et transferts réactivés",
    body: "Après vérification par Kuetu Shop, tu peux de nouveau retirer et transférer.",
    message: true,
  });
}

/** L'admin doute : plus de libération automatique. */
export async function blockHold(actor: Actor, userId: string, reason: string) {
  refuseSelf(actor, userId);
  const done = await prisma.financialPin.updateMany({ where: { userId }, data: { withdrawHoldUntil: BLOCKED_UNTIL } });
  if (!done.count) throw new WalletPinError("Ce compte n'a pas encore de code PIN", "PIN_NOT_SET", 409);
  await logDecision(BLOCKED, userId, actor, reason);
  walletSecurityNotice({
    userId,
    event: BLOCKED,
    log: false,
    title: "Retraits et transferts suspendus",
    body: "Kuetu Shop vérifie le changement de tes coordonnées. Contacte le support.",
    message: true,
  });
}

/** Vaut pour les prochains changements : les échéances en cours ne bougent pas. */
export async function setHoldHours(actor: Actor, hours: number) {
  await prisma.platformFeeSettings.upsert({
    where: { id: "default" },
    create: { id: "default", contactHoldHours: hours },
    update: { contactHoldHours: hours },
  });
  invalidatePlatformFeeSettingsCache();
  await prisma.securityEvent.create({
    data: { type: "contact_hold_delay_changed", severity: "moderate", userId: actor.id, detail: { hours } },
  });
}
