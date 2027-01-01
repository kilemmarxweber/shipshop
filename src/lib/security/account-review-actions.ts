/** Demandes retenues 48 h (voir account-review) : envoi à l'équipe et décision d'un admin. */
import { createAppNotice, createAppNoticesMany } from "@/lib/app-notice";
import { runInBackground } from "@/lib/background";
import { ensureSystemOrganization } from "@/lib/system-org";
import { PLATFORM_ROLES } from "@/lib/org-access";
import { prisma } from "@/lib/prisma";
import {
  openReview,
  reviewById,
  type ContactReview,
  type OpenReview,
  type ReviewKind,
} from "@/lib/security/account-review";
import { noticeContactChange } from "@/lib/security/contact-proof";
import { recordContactChange } from "@/lib/security/contact-review";
import { logSecurityEvent } from "@/lib/security/security-events";
import { walletSecurityNotice } from "@/lib/security/wallet-pin/notices";
import { pinToReview } from "@/lib/security/wallet-pin/pin";
import { createCancelLink, endCancelLink } from "@/lib/security/wallet-pin/reset-link";

export class ReviewError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

export const CONTACT_REVIEW_MESSAGE =
  "Demande envoyée : l'équipe Kuetu Shop doit la valider, car ton code PIN a changé il y a moins de 48 heures";

async function platformAdmins() {
  const org = await ensureSystemOrganization();
  const rows = await prisma.member.findMany({
    where: { organizationId: org.id, role: { in: [...PLATFORM_ROLES] } },
    select: { userId: true },
  });
  return rows.map((row) => row.userId);
}

function tellAdmins(userId: string, kind: ReviewKind) {
  runInBackground("demande à valider", async () => {
    const [admins, user] = await Promise.all([
      platformAdmins(),
      prisma.user.findUnique({ where: { id: userId }, select: { name: true } }),
    ]);
    await createAppNoticesMany(admins, {
      title: "Demande à valider",
      body: `${user?.name ?? "Un compte"} change son code PIN et ses coordonnées en moins de 48 heures.`,
      href: "/shops/admin/security",
      dedupePrefix: `account-review:${kind}:${userId}:${Date.now()}`,
    });
  });
}

/** Nouveau PIN à valider : l'ancien sert toujours. */
export async function sendPinToReview(userId: string, pin: string, activeAt: Date) {
  const expiresAt = await pinToReview(userId, pin, activeAt);
  walletSecurityNotice({
    userId,
    event: "wallet_pin_review_requested",
    severity: "high",
    title: "Nouveau code PIN à valider",
    body: "Ton numéro ou ton e-mail a changé il y a moins de 48 heures : l'équipe Kuetu Shop doit valider ton nouveau code PIN. L'ancien reste valable en attendant. Si ce n'est pas toi, annule la demande dans ton portefeuille et change ton mot de passe.",
    message: true,
    link: await createCancelLink(userId, expiresAt),
  });
  tellAdmins(userId, "pin");
}

/** Nouvelles coordonnées à valider : l'alerte part aux anciennes, encore en place. */
export async function sendContactToReview(userId: string, value: ContactReview) {
  await openReview(userId, "contact", value);
  walletSecurityNotice({
    userId,
    event: "contact_review_requested",
    severity: "high",
    title: "Nouvelles coordonnées à valider",
    body: "Ton code PIN a changé il y a moins de 48 heures : l'équipe Kuetu Shop doit valider ton nouveau numéro ou e-mail. Les anciens restent valables en attendant. Si ce n'est pas toi, change ton mot de passe et contacte le support.",
    message: true,
  });
  tellAdmins(userId, "contact");
}

const gone = () => new ReviewError("Demande déjà traitée, remplacée ou annulée", 409);

type Tx = Parameters<Parameters<typeof prisma.$transaction>[0]>[0];

async function applyContact(tx: Tx, userId: string, { email, phone, emailVerified }: ContactReview) {
  const before = await tx.user.findUniqueOrThrow({
    where: { id: userId },
    select: { name: true, email: true, phone: true },
  });
  const taken = await tx.user.findFirst({
    where: { NOT: { id: userId }, OR: [...(email ? [{ email }] : []), ...(phone ? [{ phone }] : [])] },
    select: { id: true },
  });
  if (taken) throw new ReviewError("Ce numéro ou cet e-mail est maintenant utilisé par un autre compte", 409);
  await tx.user.update({
    where: { id: userId },
    data: {
      ...(email !== undefined ? { email, emailVerified: emailVerified ?? false } : {}),
      ...(phone !== undefined ? { phone } : {}),
    },
  });
  return before;
}

/** Une seule décision par demande : la première la retire, dans la même transaction. */
export async function decideReview(id: string, approve: boolean, adminId: string) {
  const review = await reviewById(id);
  if (!review) throw gone();
  if (review.userId === adminId && (await platformAdmins()).some((admin) => admin !== adminId)) {
    throw new ReviewError("Un autre admin doit valider ta propre demande", 403);
  }
  const { userId } = review;
  /** Le code validé sert tout de suite, ou à la fin du délai d'un PIN oublié. */
  const pinAt =
    review.kind === "pin" ? new Date(Math.max(Date.now(), Date.parse(review.value.activeAt))) : new Date();

  const before = await prisma.$transaction(async (tx) => {
    if (!(await tx.verification.deleteMany({ where: { id } })).count) throw gone();
    if (!approve) return null;
    if (review.kind === "contact") return applyContact(tx, userId, review.value);
    await tx.financialPin.update({
      where: { userId },
      data: { pendingHash: review.value.hash, pendingAt: pinAt },
    });
    return null;
  });

  if (review.kind === "pin") await endCancelLink(userId, approve ? pinAt : new Date());
  if (before && review.kind === "contact") {
    const { email = before.email, phone = before.phone } = review.value;
    await recordContactChange({ userId, name: before.name, before, after: { email, phone }, proof: "admin" });
    runInBackground("avis coordonnées", () => noticeContactChange(before));
  }
  logSecurityEvent({
    type: approve ? "account_review_approved" : "account_review_rejected",
    severity: "moderate",
    userId: adminId,
    detail: { kind: review.kind, targetUserId: userId },
  });
  tellOwner(review, approve, pinAt);
}

function tellOwner({ userId, kind }: OpenReview, approved: boolean, pinAt: Date) {
  const what = kind === "pin" ? "nouveau code PIN" : "nouveau numéro ou e-mail";
  const later = kind === "pin" && pinAt.getTime() > Date.now() + 60_000;
  runInBackground("décision", () =>
    createAppNotice({
      userId,
      href: "/wallet",
      title: approved ? "Demande validée" : "Demande refusée",
      body: approved
        ? `L'équipe Kuetu Shop a validé ton ${what}${later ? ". Il sera actif 24 heures après ta demande." : "."}`
        : `L'équipe Kuetu Shop a refusé ton ${what} : rien n'a changé. Pour en parler, contacte le support.`,
    }),
  );
}
