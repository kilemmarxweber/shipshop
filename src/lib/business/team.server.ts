/**
 * Équipe d'une boutique : invitation par téléphone ou e-mail d'un compte
 * Kuetu Shop existant, acceptation par l'invité (aucun droit avant), rôle
 * changé ou retiré par le propriétaire ou un administrateur. Chaque geste est
 * écrit dans shop_member_event.
 */
import { createAppNotice } from "@/lib/app-notice";
import {
  canAssignRole,
  permissionsOf,
  ROLE_LABELS,
  roleCan,
  TEAM_INVITES_PER_DAY,
  TEAM_MAX_MEMBERS,
  TEAM_MAX_PENDING,
  type ShopActorRole,
  type ShopRole,
} from "@/lib/business/roles";
import { assertChipShopOwner } from "@/lib/kyc";
import { prisma, withDbRetry } from "@/lib/prisma";

export class TeamError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code: string,
  ) {
    super(message);
  }
}

/** Écrans de l'app : invitations reçues, équipe d'une boutique, liste des boutiques. */
export const INVITATIONS_HREF = "/shops/invitations";
const teamHref = (shopId: string) => `/shops/team?shopId=${shopId}`;

/** Les routes d'équipe acceptent le slug ou l'identifiant (liens des notifications). */
export async function teamShopId(slugOrId: string) {
  const shop = await withDbRetry(() =>
    prisma.shop.findFirst({ where: { OR: [{ slug: slugOrId }, { id: slugOrId }] }, select: { id: true } }),
  );
  return shop?.id ?? null;
}

/** « +243 •••• 12 », « k•••@gmail.com » : de quoi reconnaître, sans tout montrer. */
export function contactHint(user: { phone?: string | null; email?: string | null }) {
  const phone = user.phone?.replace(/\s+/g, "") ?? "";
  if (phone.length > 6 && !phone.startsWith("+999")) return `${phone.slice(0, 4)} •••• ${phone.slice(-2)}`;
  const email = user.email ?? "";
  const at = email.indexOf("@");
  if (at > 0 && !email.endsWith("@phone.local")) return `${email[0]}•••${email.slice(at)}`;
  return null;
}

/** Téléphone E.164 (« +243 81… » accepté) ou e-mail ; null si ni l'un ni l'autre. */
export function readContact(raw: string) {
  const text = raw.trim();
  if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(text)) return { email: text.toLowerCase() };
  const phone = text.replace(/[\s.\-()]/g, "");
  if (/^\+\d{8,15}$/.test(phone)) return { phone };
  return null;
}

async function roleIn(userId: string, shop: { id: string; ownerUserId: string | null }): Promise<ShopActorRole | null> {
  if (shop.ownerUserId === userId) return "OWNER";
  const member = await prisma.shopMember.findFirst({
    where: { shopId: shop.id, userId, status: "ACTIVE" },
    select: { role: true },
  });
  if (member) return member.role;
  const { isOwner } = await assertChipShopOwner(userId);
  return isOwner ? "PLATFORM" : null;
}

async function shopFor(actorId: string, shopId: string, needTeam = true) {
  const shop = await withDbRetry(() =>
    prisma.shop.findUnique({
      where: { id: shopId },
      select: { id: true, name: true, slug: true, ownerUserId: true, logoUrl: true },
    }),
  );
  if (!shop) throw new TeamError("Boutique introuvable", 404, "NOT_FOUND");
  const role = await roleIn(actorId, shop);
  if (needTeam && !roleCan(role, "team.manage")) {
    throw new TeamError("Seuls le propriétaire et un administrateur gèrent l'équipe", 403, "FORBIDDEN");
  }
  return { shop, role };
}

function notify(userId: string, title: string, body: string, href: string, dedupeKey?: string) {
  void createAppNotice({ userId, title, body, href, eventType: "SHOP_TEAM", dedupeKey }).catch(() => undefined);
}

/** Équipe visible par le propriétaire et les administrateurs. */
export async function listTeam(actorId: string, shopId: string) {
  const { shop, role } = await shopFor(actorId, shopId);
  const [owner, rows, events] = await Promise.all([
    shop.ownerUserId
      ? prisma.user.findUnique({ where: { id: shop.ownerUserId }, select: { id: true, name: true } })
      : null,
    prisma.shopMember.findMany({
      where: { shopId },
      orderBy: [{ status: "asc" }, { invitedAt: "asc" }],
      include: { user: { select: { id: true, name: true, phone: true, email: true, image: true } } },
    }),
    prisma.shopMemberEvent.findMany({ where: { shopId }, orderBy: { createdAt: "desc" }, take: 30 }),
  ]);
  const names = new Map<string, string>();
  const ids = [...new Set(events.flatMap((e) => [e.actorUserId, e.targetUserId]).filter(Boolean) as string[])];
  if (ids.length) {
    for (const user of await prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } })) {
      names.set(user.id, user.name);
    }
  }
  return {
    shop: { id: shop.id, name: shop.name, slug: shop.slug },
    myRole: role,
    owner,
    members: rows.map((row) => ({
      id: row.id,
      userId: row.userId,
      name: row.user.name,
      image: row.user.image,
      contact: contactHint(row.user),
      role: row.role,
      status: row.status,
      invitedAt: row.invitedAt,
      acceptedAt: row.acceptedAt,
      isMe: row.userId === actorId,
      /** Ce que le compte qui regarde peut faire sur cette ligne. */
      canEdit: row.userId !== actorId && canAssignRole(role, row.role),
    })),
    events: events.map((event) => ({
      id: event.id,
      action: event.action,
      role: event.role,
      previousRole: event.previousRole,
      actor: event.actorUserId ? (names.get(event.actorUserId) ?? null) : null,
      target: names.get(event.targetUserId) ?? null,
      createdAt: event.createdAt,
    })),
  };
}

export async function inviteMember(actorId: string, shopId: string, input: { contact: string; role: ShopRole }) {
  const { shop, role } = await shopFor(actorId, shopId);
  if (!canAssignRole(role, input.role)) {
    throw new TeamError("Seul le propriétaire nomme un administrateur", 403, "ROLE_FORBIDDEN");
  }
  const contact = readContact(input.contact);
  if (!contact) {
    throw new TeamError("Indique un numéro avec l'indicatif (+243…) ou un e-mail", 400, "CONTACT_INVALID");
  }
  const since = new Date(Date.now() - 86_400_000);
  const [count, pending, today] = await Promise.all([
    prisma.shopMember.count({ where: { shopId } }),
    prisma.shopMember.count({ where: { shopId, status: "INVITED" } }),
    prisma.shopMemberEvent.count({ where: { actorUserId: actorId, action: "INVITED", createdAt: { gte: since } } }),
  ]);
  if (count >= TEAM_MAX_MEMBERS) throw new TeamError(`Équipe complète (${TEAM_MAX_MEMBERS} personnes)`, 409, "TEAM_FULL");
  if (pending >= TEAM_MAX_PENDING) {
    throw new TeamError(`${TEAM_MAX_PENDING} invitations attendent déjà une réponse`, 409, "TOO_MANY_PENDING");
  }
  if (today >= TEAM_INVITES_PER_DAY) {
    throw new TeamError("Trop d'invitations aujourd'hui : réessaie demain", 429, "RATE_LIMITED");
  }
  const target = await prisma.user.findFirst({
    where: contact.email ? { email: { equals: contact.email, mode: "insensitive" } } : { phone: contact.phone },
    select: { id: true, name: true, disabledAt: true },
  });
  if (!target || target.disabledAt) {
    throw new TeamError("Aucun compte Kuetu Shop avec ce numéro ou cet e-mail", 404, "USER_NOT_FOUND");
  }
  if (target.id === actorId) throw new TeamError("Tu fais déjà partie de cette boutique", 400, "SELF");
  if (target.id === shop.ownerUserId) throw new TeamError("C'est le propriétaire de la boutique", 409, "IS_OWNER");
  const existing = await prisma.shopMember.findUnique({
    where: { shopId_userId: { shopId, userId: target.id } },
    select: { status: true },
  });
  if (existing) {
    throw new TeamError(
      existing.status === "ACTIVE" ? "Cette personne fait déjà partie de l'équipe" : "Cette personne est déjà invitée",
      409,
      existing.status === "ACTIVE" ? "ALREADY_MEMBER" : "ALREADY_INVITED",
    );
  }
  let created;
  try {
    created = await prisma.$transaction(async (tx) => {
      const row = await tx.shopMember.create({
        data: { shopId, userId: target.id, role: input.role, invitedById: actorId },
      });
      await tx.shopMemberEvent.create({
        data: { shopId, actorUserId: actorId, targetUserId: target.id, action: "INVITED", role: input.role },
      });
      return row;
    });
  } catch (error) {
    if ((error as { code?: string }).code === "P2002") {
      throw new TeamError("Cette personne est déjà invitée", 409, "ALREADY_INVITED");
    }
    throw error;
  }
  notify(
    target.id,
    `Invitation : équipe de ${shop.name}`,
    `On te propose le rôle « ${ROLE_LABELS[input.role]} ». Accepte ou refuse depuis tes invitations.`,
    INVITATIONS_HREF,
    `team-invite:${created.id}`,
  );
  return { id: created.id, name: target.name, role: created.role, status: created.status };
}

/** Invitations en attente du compte connecté. */
export async function myInvitations(userId: string) {
  const rows = await prisma.shopMember.findMany({
    where: { userId, status: "INVITED" },
    orderBy: { invitedAt: "desc" },
    include: { shop: { select: { id: true, name: true, slug: true, logoUrl: true } } },
  });
  const inviters = new Map<string, string>();
  const ids = [...new Set(rows.map((row) => row.invitedById).filter(Boolean) as string[])];
  if (ids.length) {
    for (const user of await prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } })) {
      inviters.set(user.id, user.name);
    }
  }
  return rows.map((row) => ({
    id: row.id,
    shop: row.shop,
    role: row.role,
    roleLabel: ROLE_LABELS[row.role],
    permissions: permissionsOf(row.role),
    invitedBy: row.invitedById ? (inviters.get(row.invitedById) ?? null) : null,
    invitedAt: row.invitedAt,
  }));
}

/** L'invité accepte (droits actifs) ou refuse (invitation supprimée). */
export async function answerInvitation(userId: string, memberId: string, accept: boolean) {
  const row = await prisma.shopMember.findUnique({
    where: { id: memberId },
    include: { shop: { select: { name: true, ownerUserId: true } } },
  });
  // Même réponse pour une invitation d'un autre compte : rien à apprendre.
  if (!row || row.userId !== userId) throw new TeamError("Invitation introuvable", 404, "NOT_FOUND");
  if (row.status !== "INVITED") throw new TeamError("Invitation déjà acceptée", 409, "ALREADY_ACTIVE");
  await prisma.$transaction(async (tx) => {
    if (accept) {
      const done = await tx.shopMember.updateMany({
        where: { id: row.id, status: "INVITED" },
        data: { status: "ACTIVE", acceptedAt: new Date() },
      });
      if (done.count !== 1) throw new TeamError("Invitation déjà traitée", 409, "ALREADY_ACTIVE");
    } else {
      await tx.shopMember.deleteMany({ where: { id: row.id, status: "INVITED" } });
    }
    await tx.shopMemberEvent.create({
      data: {
        shopId: row.shopId,
        actorUserId: userId,
        targetUserId: userId,
        action: accept ? "ACCEPTED" : "DECLINED",
        role: row.role,
      },
    });
  });
  const tellId = row.invitedById ?? row.shop.ownerUserId;
  if (tellId) {
    const who = await prisma.user.findUnique({ where: { id: userId }, select: { name: true } });
    notify(
      tellId,
      accept ? `${who?.name ?? "Un invité"} a rejoint ${row.shop.name}` : `Invitation refusée`,
      accept
        ? `Rôle : ${ROLE_LABELS[row.role]}.`
        : `${who?.name ?? "L'invité"} a refusé de rejoindre ${row.shop.name}.`,
      teamHref(row.shopId),
    );
  }
  return { id: row.id, shopId: row.shopId, accepted: accept };
}

async function memberOf(shopId: string, memberId: string) {
  const row = await prisma.shopMember.findUnique({ where: { id: memberId } });
  if (!row || row.shopId !== shopId) throw new TeamError("Équipier introuvable", 404, "NOT_FOUND");
  return row;
}

export async function changeRole(actorId: string, shopId: string, memberId: string, nextRole: ShopRole) {
  const { shop, role } = await shopFor(actorId, shopId);
  const row = await memberOf(shopId, memberId);
  if (row.userId === actorId) throw new TeamError("Tu ne peux pas changer ton propre rôle", 403, "SELF");
  if (!canAssignRole(role, row.role) || !canAssignRole(role, nextRole)) {
    throw new TeamError("Seul le propriétaire nomme ou change un administrateur", 403, "ROLE_FORBIDDEN");
  }
  if (row.role === nextRole) return { id: row.id, role: row.role, status: row.status };
  const updated = await prisma.$transaction(async (tx) => {
    const next = await tx.shopMember.update({ where: { id: row.id }, data: { role: nextRole } });
    await tx.shopMemberEvent.create({
      data: {
        shopId,
        actorUserId: actorId,
        targetUserId: row.userId,
        action: "ROLE_CHANGED",
        role: nextRole,
        previousRole: row.role,
      },
    });
    return next;
  });
  if (row.status === "ACTIVE") {
    notify(row.userId, `Nouveau rôle chez ${shop.name}`, `Ton rôle est maintenant « ${ROLE_LABELS[nextRole]} ».`, "/shops");
  }
  return { id: updated.id, role: updated.role, status: updated.status };
}

/** Retrait par le propriétaire ou un admin, annulation d'invitation, ou départ de l'équipier lui-même. */
export async function removeMember(actorId: string, shopId: string, memberId: string) {
  // « me » : l'équipier quitte sans connaître l'identifiant de sa ligne.
  const self =
    memberId === "me"
      ? await prisma.shopMember.findUnique({ where: { shopId_userId: { shopId, userId: actorId } } })
      : await prisma.shopMember.findUnique({ where: { id: memberId } });
  if (memberId === "me" && !self) throw new TeamError("Tu ne fais pas partie de cette équipe", 404, "NOT_MEMBER");
  const leaving = self?.userId === actorId && self.shopId === shopId;
  const { shop, role } = await shopFor(actorId, shopId, !leaving);
  const row = await memberOf(shopId, self && leaving ? self.id : memberId);
  if (!leaving && !canAssignRole(role, row.role)) {
    throw new TeamError("Seul le propriétaire retire un administrateur", 403, "ROLE_FORBIDDEN");
  }
  const action = leaving ? "LEFT" : row.status === "INVITED" ? "CANCELLED" : "REMOVED";
  await prisma.$transaction(async (tx) => {
    await tx.shopMember.delete({ where: { id: row.id } });
    await tx.shopMemberEvent.create({
      data: { shopId, actorUserId: actorId, targetUserId: row.userId, action, role: row.role },
    });
  });
  if (action === "REMOVED") {
    notify(row.userId, `Tu ne fais plus partie de ${shop.name}`, "Le propriétaire ou un administrateur t'a retiré de l'équipe.", "/shops");
  }
  if (action === "LEFT" && shop.ownerUserId) {
    const who = await prisma.user.findUnique({ where: { id: actorId }, select: { name: true } });
    notify(shop.ownerUserId, `${who?.name ?? "Un équipier"} a quitté ${shop.name}`, `Rôle : ${ROLE_LABELS[row.role]}.`, teamHref(row.shopId));
  }
  return { id: row.id, action };
}

export function teamErrorBody(error: TeamError) {
  return { error: error.message, code: error.code };
}

